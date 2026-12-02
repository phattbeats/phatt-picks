/**
 * Read/mirror pipeline — SERVER-SIDE ONLY (imports authcode.ts → crypto.ts).
 *
 * Pulls a player's live Valve predictions and mirrors them into the local Pick
 * table as non-local rows (isLocal=false), keyed by event_id (rule #9), with
 * itemids carried through as strings (rule #2). The picks screen and the
 * leaderboard both read from the Pick table, so a single mirror feeds the
 * whole UI without the rest of the app ever touching the Steam read path
 * (rule #6).
 *
 * Degrades gracefully (rules #7/#8): a missing steamId/auth code or any Valve
 * error leaves stored picks untouched and returns the reason — a failed read
 * never throws into the UI, and the failure is reported rather than retried.
 */

import { prisma } from "@/lib/db";
import { getDecryptedAuthCode } from "@/lib/authcode";
import { fetchTournamentPredictions, ValveApiError } from "@/lib/valve";
import { parsePredictions } from "@/lib/predictions";
import { buildSectionByGroup } from "@/lib/layout";
import { isEventFrozenById } from "@/lib/event-freeze";
import { isPickemOpen, scoringLayoutFor } from "@/lib/layout-state";
import { holdBackUnsynced, nextSteamState, partitionMirror, sealUnitFor, sectionsInUnit, slotKey } from "@/lib/pick-lock-core";

export type MirrorSkip = "no-steam-id" | "no-auth-code" | "event-archived" | "pickem-not-open";

export interface MirrorResult {
  ok: boolean;
  mirrored: number;
  skipped?: MirrorSkip;
  /** Valve picks not applied because the slot holds a newer unsynced local pick (PHA-5647). */
  keptLocal?: number;
  error?: string;
}

/**
 * Read a player's live predictions for `eventId` and mirror them into Pick rows.
 * Returns a structured result; only throws on a programming error, never on a
 * Valve/network failure (those come back as `{ ok: false, error }`).
 */
export async function mirrorPlayerPredictions(
  playerId: string,
  eventId: number,
): Promise<MirrorResult> {
  // #949/954: a frozen (effectively archived) Major never push/mirrors Steam
  // predictions for a finished event. Keyed on effective status (clock + real
  // GF), no human flip. No-op for the live event.
  if (await isEventFrozenById(eventId)) return { ok: false, mirrored: 0, skipped: "event-archived" };
  // Pre-open: Valve 404s every predictions read until its Pick'Em opens, so
  // there's nothing to mirror (and no Valve call to waste).
  if (!(await isPickemOpen(eventId))) return { ok: false, mirrored: 0, skipped: "pickem-not-open" };

  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: { steamId: true },
  });
  if (!player?.steamId) return { ok: false, mirrored: 0, skipped: "no-steam-id" };

  // A code saved for another Major counts as none until Valve accepts it here.
  const authCode = await getDecryptedAuthCode(playerId, eventId);
  if (!authCode) return { ok: false, mirrored: 0, skipped: "no-auth-code" };

  let mirrored;
  let keptLocal = 0;
  try {
    const envelope = await fetchTournamentPredictions(eventId, player.steamId, authCode);
    // Build groupid→sectionid map so parsePredictions can infer sectionId
    // when Valve's response omits the sectionid field (#875).
    const layoutSectionByGroup = buildSectionByGroup(await scoringLayoutFor(eventId));
    const sectionByGroup = new Map<number, number>(
      [...layoutSectionByGroup.entries()].map(([gid, s]) => [gid, s.sectionid]),
    );
    const allPreds = parsePredictions(envelope, sectionByGroup);

    // Self-sealed stages (pick-lock-core): the sealed snapshot on HOTLINE is
    // authoritative, so Valve's picks for a sealed unit are NEVER mirrored over
    // it. We only record whether Valve still matches the sealed set, so a change
    // made in the CS2 client after sealing is surfaced (not silently adopted).
    const seals = await prisma.pickLock.findMany({ where: { playerId, eventId } });
    let preds = allPreds;
    if (seals.length > 0) {
      const sealedUnits = new Set(seals.map((s) => s.sectionId));
      const sealedRows = await prisma.pick.findMany({
        where: { playerId, eventId },
        select: { sectionId: true, groupId: true, slotIndex: true, pickId: true },
      });
      const snapshot = new Map(
        sealedRows
          .filter((r) => sealedUnits.has(sealUnitFor(r.sectionId)))
          .map((r) => [slotKey(r.sectionId, r.groupId, r.slotIndex), r.pickId] as const),
      );
      const split = partitionMirror(allPreds, sealedUnits, snapshot);
      preds = split.mirror;
      const now = new Date();
      for (const seal of seals) {
        const matches = split.matchByUnit.get(seal.sectionId);
        if (matches === undefined) continue;
        const next = nextSteamState(seal, matches, now);
        if (matches) {
          // Valve holds exactly the sealed set → those rows are on Steam (#1214).
          await prisma.pick.updateMany({
            where: { playerId, eventId, sectionId: { in: sectionsInUnit(seal.sectionId) }, isLocal: true },
            data: { isLocal: false },
          });
        }
        if (
          next.steamMatchedAt?.getTime() !== seal.steamMatchedAt?.getTime() ||
          next.steamDivergedAt?.getTime() !== seal.steamDivergedAt?.getTime()
        ) {
          await prisma.pickLock.update({ where: { id: seal.id }, data: next });
        }
      }
    }

    // PHA-5647: never silently overwrite a local pick still waiting to sync
    // (e.g. a swap whose upload failed). The local pick stays, still marked
    // local, so the stage keeps showing "not yet on Steam" with its Lock In.
    const unsyncedRows = await prisma.pick.findMany({
      where: { playerId, eventId, isLocal: true, pickId: { not: 0 } },
      select: { sectionId: true, groupId: true, slotIndex: true, pickId: true },
    });
    const held = holdBackUnsynced(
      preds,
      new Map(unsyncedRows.map((r) => [slotKey(r.sectionId, r.groupId, r.slotIndex), r.pickId] as const)),
    );
    preds = held.mirror;
    keptLocal = held.heldBack.length;
    if (keptLocal > 0) console.info(`[mirror] kept ${keptLocal} unsynced local pick(s) over Steam`);

    // Mirror as non-local rows; itemId string straight through (rule #2).
    await prisma.$transaction(
      preds.map((p) =>
        prisma.pick.upsert({
          where: {
            playerId_eventId_sectionId_groupId_slotIndex: {
              playerId,
              eventId,
              sectionId: p.sectionId,
              groupId: p.groupId,
              slotIndex: p.slotIndex,
            },
          },
          update: { pickId: p.pickId, itemId: p.itemId ?? "", isLocal: false },
          create: {
            playerId,
            eventId,
            sectionId: p.sectionId,
            groupId: p.groupId,
            slotIndex: p.slotIndex,
            pickId: p.pickId,
            itemId: p.itemId ?? "",
            isLocal: false,
          },
        }),
      ),
    );
    mirrored = preds.length;
  } catch (e) {
    const error =
      e instanceof ValveApiError ? e.message : e instanceof Error ? e.message : String(e);
    return { ok: false, mirrored: 0, error };
  }

  // A successful read = this player's picks are synced from Valve. The synced
  // flag gates the coin (rule #4) and marks rows as Valve-sourced for scoring.
  // Known conflation: set on read-mirror, not just write. "We've seen their
  // Valve picks" stands in for "their picks are on Valve" — the coin gate leans
  // on that. Defensible because anything we mirrored is by definition already
  // on Valve at read time; just be aware if write semantics ever diverge.
  await prisma.player.update({ where: { id: playerId }, data: { synced: true } });

  return { ok: true, mirrored, ...(keptLocal > 0 ? { keptLocal } : {}) };
}

// In-process throttle so a server-rendered screen can refresh live picks on load
// without hammering the Pick'Em API (and without retry-storming a failing one —
// a failed read still occupies the window). Single-container app, so one Map
// across the process is the whole footprint.
const lastSyncAt = new Map<string, number>();
const SYNC_TTL_MS = 60_000;

/**
 * Mirror at most once per `SYNC_TTL_MS` per (player, event). Returns the normal
 * MirrorResult, or `{ ok: true, mirrored: 0, throttled: true }` when skipped.
 */
export async function mirrorPlayerPredictionsThrottled(
  playerId: string,
  eventId: number,
): Promise<MirrorResult & { throttled?: boolean }> {
  const key = `${playerId}:${eventId}`;
  const now = Date.now();
  if (now - (lastSyncAt.get(key) ?? 0) < SYNC_TTL_MS) {
    return { ok: true, mirrored: 0, throttled: true };
  }
  lastSyncAt.set(key, now);
  return mirrorPlayerPredictions(playerId, eventId);
}
