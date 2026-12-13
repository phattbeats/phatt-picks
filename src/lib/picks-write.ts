/**
 * Write path — SERVER-SIDE ONLY (imports authcode.ts → crypto.ts, and prisma).
 *
 * Pushes a player's locally-stored picks up to Valve, stage-batched (handoff §8):
 * one indexed UploadTournamentPredictions call per Swiss stage, and one ordered
 * call for the whole playoff bracket (QF → SF → GF). The local Pick rows are the
 * source of truth — they were stored the moment the user set them — so the
 * leaderboard and comparison always compute off stored picks regardless of
 * whether the upload succeeds (rule #7). A misbehaving write never breaks the UI.
 *
 * Degrade contract (rule #7): WRITE_ENABLED off, a local player (no steamId/auth
 * code), or a documented Valve failure (403/404/410/412/429/503/504/timeout) all
 * leave the local picks untouched and return a structured reason — the stage stays
 * "saved locally," to be mirrored back via the read path once it's set in-client.
 *
 * Escalate contract (rule #8): an UNEXPECTED outcome — an unknown status, or a
 * 200 whose body we can't parse — is surfaced as `escalate:true` rather than
 * retried, so an operator can mark the work blocked with the real error.
 */

import { prisma } from "@/lib/db";
import { getDecryptedAuthCode } from "@/lib/authcode";
import {
  fetchTournamentItems,
  fetchTournamentPredictions,
  pacedPickUploader,
  ValveApiError,
} from "@/lib/valve";
import { buildItemIdMap } from "@/lib/items";
import { isPickemOpen, scoringLayoutFor } from "@/lib/layout-state";
import {
  resolveUploadPick,
  parseAssignedItemIds,
  classifyWriteFailure,
  orderPicks,
  buildSteamStateMap,
  partitionBySteamState,
  planStageWrites,
  runWritePlan,
  countBracketConflicts,
  playoffSectionIdsForEvent,
  type SpareTeam,
  WriteShapeError,
  type LocalPick,
  type UploadPick,
} from "@/lib/write-core";

/** The write path is only attempted when the owner has confirmed it viable. */
function isWriteEnabled(): boolean {
  return process.env.WRITE_ENABLED === "true";
}

export type WriteSkip =
  | "write-disabled"
  | "no-steam-id"
  | "no-auth-code"
  | "no-picks"
  | "pickem-not-open";

export interface WriteResult {
  ok: boolean;
  synced: number; // picks marked synced to Valve
  skipped?: WriteSkip; // graceful no-op; local picks kept
  degraded?: boolean; // attempted, documented failure → kept local (rule #7)
  escalate?: boolean; // unexpected failure → surface & block (rule #8)
  conflict?: boolean; // a write would put a team Steam still holds in another slot (PHA-5647)
  bracketConflict?: boolean; // Valve 412: an older Steam bracket blocks dependent picks (PHA-5798)
  rejected?: number; // picks Valve rejected with 412
  status?: number; // Valve HTTP status when a call failed
  error?: string;
}

/** Preconditions shared by stage + playoff writes. Returns auth, or a skip. */
async function loadWriteAuth(
  playerId: string,
  eventId: number,
): Promise<{ steamId: string; authCode: string } | { skip: WriteSkip }> {
  if (!isWriteEnabled()) return { skip: "write-disabled" };
  // Pre-open: Valve's Pick'Em for this event isn't open (no layout), so an
  // upload can only 404. Skip before touching the player's auth code.
  if (!(await isPickemOpen(eventId))) return { skip: "pickem-not-open" };

  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: { steamId: true },
  });
  // Local players have no steamId and never write to Valve (rule #6).
  if (!player?.steamId) return { skip: "no-steam-id" };

  // A code saved for another Major counts as none until Valve accepts it here.
  const authCode = await getDecryptedAuthCode(playerId, eventId);
  if (!authCode) return { skip: "no-auth-code" };

  return { steamId: player.steamId, authCode };
}

/**
 * Upload an already-resolved batch and reconcile the result back into the Pick
 * table. #853: Valve only accepts single-pick calls, so we issue N sequential
 * uploads and reconcile each pick independently. PHA-5647: the calls follow a
 * swap-safe plan (write-core planStageWrites) — a swap or rotation inside a
 * group parks one slot on a spare team first, because Valve 500s on a team
 * that is still in another slot. Spare-team "park" writes are never recorded
 * as picks. A step that would still collide is not sent and comes back as a
 * swap conflict. Never throws into the UI (rules #7/#8).
 */
async function uploadAndReconcile(
  playerId: string,
  eventId: number,
  steamId: string,
  authCode: string,
  picks: UploadPick[],
  steamState: Map<string, number>,
  steamKnown: boolean,
  sparesByGroup: Map<number, SpareTeam[]>,
): Promise<WriteResult> {
  const steps = planStageWrites(picks, steamState, sparesByGroup);
  const parks = steps.filter((s) => s.park).length;
  if (parks > 0) console.info(`[write] swap/rotation detected — ${parks} spare-team park write(s) planned`);
  let outcomes;
  try {
    outcomes = await runWritePlan(steps, steamState, pacedPickUploader(eventId, steamId, authCode), steamKnown);
  } catch (e) {
    // Something below the per-pick loop blew up (most likely a network/fetch
    // error). Degrade and keep all picks local (rule #7 — §5 "re-query later").
    return {
      ok: false,
      synced: 0,
      degraded: true,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  // Reconcile each real pick: 200s flip to isLocal:false (and adopt any
  // reassigned itemid); everything else stays local with the existing itemid.
  let synced = 0;
  let firstFailure: { status: number; error: string } | null = null;
  let conflict: string | null = null;
  let shapeError: string | null = null;

  for (const o of outcomes) {
    if (!o.sent) {
      conflict ??= `team ${o.step.pick.pickId} is still in slot ${o.heldAt + 1} on Steam`;
      continue;
    }
    const r = o.result;
    if (o.step.park) {
      if (!r.ok && firstFailure === null) firstFailure = { status: r.status, error: `HTTP ${r.status}` };
      continue;
    }
    if (r.ok && r.envelope) {
      let assigned: Map<string, string>;
      try {
        assigned = parseAssignedItemIds(r.envelope);
      } catch (e) {
        // 200 with an unparseable body — don't claim this pick is synced.
        shapeError = e instanceof WriteShapeError ? e.message : String(e);
        continue;
      }
      const adopted = assigned.get(
        `${r.pick.sectionId}:${r.pick.groupId}:${r.pick.slotIndex}`,
      );
      await prisma.pick.update({
        where: {
          playerId_eventId_sectionId_groupId_slotIndex: {
            playerId,
            eventId,
            sectionId: r.pick.sectionId,
            groupId: r.pick.groupId,
            slotIndex: r.pick.slotIndex,
          },
        },
        data: { itemId: adopted ?? r.pick.itemId, isLocal: false },
      });
      synced++;
    } else if (!r.ok && firstFailure === null) {
      const raw = r.errorBody?.trim() ?? "";
      // Valve emits bare-shell bodies (e.g. "{\n\n}", "{}") on some 5xx responses.
      const isEmptyShell = !raw || /^\{[\s]*\}$/.test(raw);
      firstFailure = {
        status: r.status,
        error: isEmptyShell ? `HTTP ${r.status}` : raw.slice(0, 200),
      };
    }
  }

  // All picks landed → flip the player.synced flag (rule #4 — gates the coin).
  if (synced === picks.length && !firstFailure && !shapeError && !conflict) {
    await prisma.player.update({ where: { id: playerId }, data: { synced: true } });
    return { ok: true, synced };
  }

  if (shapeError) {
    return { ok: false, synced, escalate: true, error: shapeError };
  }

  if (conflict) {
    // Known collision: kept local, not retried. The cause is upstream (a failed
    // park/move earlier in the plan, or no spare team), so report that status too.
    return {
      ok: false,
      synced,
      degraded: true,
      conflict: true,
      ...(firstFailure ? { status: firstFailure.status } : {}),
      error: `swap conflict: ${conflict}${firstFailure ? ` (earlier write failed: ${firstFailure.error})` : ""}`,
    };
  }

  // PHA-5798: 412 = the bracket on Steam contradicts these picks (e.g. Steam
  // still advances the old QF winner into the SF). Steam is reachable; report
  // the exact condition and never re-send — runbook: docs/GOTCHAS.md.
  const rejected = countBracketConflicts(outcomes);
  if (rejected > 0) {
    return {
      ok: false,
      synced,
      degraded: true,
      bracketConflict: true,
      rejected,
      status: 412,
      error: `bracket conflict: Valve rejected ${rejected} pick(s) with 412`,
    };
  }

  if (firstFailure) {
    const disposition = classifyWriteFailure(firstFailure.status);
    return {
      ok: false,
      synced,
      status: firstFailure.status,
      error: firstFailure.error,
      ...(disposition === "degrade" ? { degraded: true } : { escalate: true }),
    };
  }

  // Should be unreachable — guard so we never silently report ok:true for 0 picks.
  return { ok: false, synced: 0, escalate: true, error: "no picks attempted" };
}

/**
 * Sync one Swiss stage's picks to Valve in a single indexed batch. The whole
 * stage (all 10 slots a user has set) goes in one call (§0.1).
 */
export async function syncStageToValve(
  playerId: string,
  eventId: number,
  sectionId: number,
): Promise<WriteResult> {
  const auth = await loadWriteAuth(playerId, eventId);
  if ("skip" in auth) return { ok: false, synced: 0, skipped: auth.skip };

  const rows = await prisma.pick.findMany({
    where: { playerId, eventId, sectionId, pickId: { not: 0 } },
  });
  if (rows.length === 0) return { ok: false, synced: 0, skipped: "no-picks" };

  return resolveAndUpload(playerId, eventId, auth.steamId, auth.authCode, rows);
}

/**
 * Sync the entire playoff bracket in one ordered call: the event's Quarterfinals,
 * then Semifinals, then Grand Final — the bracket is its own single
 * ordered submission (§0.1), distinct from the per-stage Swiss batches.
 */
export async function syncPlayoffBracketToValve(
  playerId: string,
  eventId: number,
): Promise<WriteResult> {
  const auth = await loadWriteAuth(playerId, eventId);
  if ("skip" in auth) return { ok: false, synced: 0, skipped: auth.skip };

  const rows = await prisma.pick.findMany({
    where: {
      playerId,
      eventId,
      sectionId: { in: playoffSectionIdsForEvent(eventId) },
      pickId: { not: 0 },
    },
  });
  if (rows.length === 0) return { ok: false, synced: 0, skipped: "no-picks" };

  return resolveAndUpload(playerId, eventId, auth.steamId, auth.authCode, rows);
}

/**
 * Shared tail: fetch the live items map, resolve each stored pick's itemid from
 * it (rule #2), then upload + reconcile. A failure fetching items, or an
 * unresolvable itemid, is handled per rules #7/#8 — never throws into the UI.
 */
async function resolveAndUpload(
  playerId: string,
  eventId: number,
  steamId: string,
  authCode: string,
  rows: LocalPick[],
): Promise<WriteResult> {
  // Fetch the user's lockable items first (don't invent the itemid — §5).
  let itemIdByTeam: Map<number, string>;
  try {
    const items = await fetchTournamentItems(eventId, steamId, authCode);
    itemIdByTeam = buildItemIdMap(items);
    // Reflect pass ownership from Valve's own answer: a non-empty type:"team"
    // items map = the player owns this event's viewer pass (rule #4, spec §6).
    // hasValveCoin / coinTier stay untouched — their cutoffs are unverified.
    await prisma.player.update({
      where: { id: playerId },
      data: { hasViewerPass: itemIdByTeam.size > 0 },
    });
  } catch (e) {
    if (e instanceof ValveApiError) {
      const disposition = classifyWriteFailure(e.status);
      return {
        ok: false,
        synced: 0,
        status: e.status,
        error: `GetTournamentItems: ${e.message}`,
        ...(disposition === "degrade" ? { degraded: true } : { escalate: true }),
      };
    }
    return {
      ok: false,
      synced: 0,
      degraded: true,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  // Read current Steam picks — skip any that are already correctly set so we
  // only send changed picks. This avoids conflicts where re-uploading an
  // already-locked pick interferes with subsequent uploads (#875 root cause).
  //
  // #928: key by group+slot across ALL groups in the batch. The playoff
  // bracket is multi-group (each group has a single slot at index 0), so the
  // old slot-only key collapsed all picks onto one entry and dropped the rest —
  // a favorite advancing QF→SF→GF would never reach Valve past the QF.
  let steamState: Map<string, number> = new Map();
  let steamKnown = false;
  try {
    const pred = await fetchTournamentPredictions(eventId, steamId, authCode);
    steamState = buildSteamStateMap(pred?.result?.picks ?? []);
    steamKnown = true;
    console.info(`[write] Steam picks read: ${steamState.size} (keyed group:slot)`);
  } catch (e) {
    console.warn("[write] could not read current Steam state, uploading all picks:", e instanceof Error ? e.message : String(e));
  }

  // Resolve every pick's itemid; an unresolvable one is unexpected → escalate (#8).
  let resolved: UploadPick[];
  try {
    resolved = orderPicks(rows.map((r) => resolveUploadPick(r, itemIdByTeam)));
  } catch (e) {
    return { ok: false, synced: 0, escalate: true, error: e instanceof Error ? e.message : String(e) };
  }

  // Only upload picks that differ from what's currently on Steam (same team at
  // the same group+slot). Re-sending an unchanged pick can conflict with partial
  // sticker-lock state left by previous failed uploads (#875). Keying by
  // group+slot keeps each playoff group distinct (#928).
  const { toUpload, alreadySynced } = partitionBySteamState(resolved, steamState);
  const skipped = alreadySynced.length;
  if (skipped > 0) {
    console.info(`[write] skipping ${skipped} pick(s) already correctly set on Steam`);
  }
  console.info(`[write] uploading ${toUpload.length} pick(s)`);

  // Mark skipped picks as synced in the DB (they already match Steam state).
  for (const p of alreadySynced) {
    await prisma.pick.update({
      where: {
        playerId_eventId_sectionId_groupId_slotIndex: {
          playerId, eventId, sectionId: p.sectionId, groupId: p.groupId, slotIndex: p.slotIndex,
        },
      },
      data: { isLocal: false },
    });
  }

  if (toUpload.length === 0) {
    // All picks already match Steam — mark player synced and return ok.
    await prisma.player.update({ where: { id: playerId }, data: { synced: true } });
    return { ok: true, synced: skipped };
  }

  // Spare teams for swap-safe ordering: each group's teams the player can lock.
  const sparesByGroup = new Map<number, SpareTeam[]>();
  try {
    const layout = await scoringLayoutFor(eventId);
    for (const section of layout.sections) {
      for (const g of section.groups) {
        sparesByGroup.set(
          g.groupid,
          g.teams
            .filter((t) => t.pickid !== 0 && itemIdByTeam.has(t.pickid))
            .map((t) => ({ pickId: t.pickid, itemId: itemIdByTeam.get(t.pickid)! })),
        );
      }
    }
  } catch (e) {
    console.warn("[write] layout unavailable, no spare teams for swaps:", e instanceof Error ? e.message : String(e));
  }

  const result = await uploadAndReconcile(
    playerId, eventId, steamId, authCode, toUpload, steamState, steamKnown, sparesByGroup,
  );
  // Count skipped picks as already-synced in the reported total.
  return { ...result, synced: result.synced + skipped };
}
