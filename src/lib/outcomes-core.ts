/**
 * Outcome normalization (pure).
 *
 * Turns a raw resolved-results set (from the Valve oracle or the Liquipedia
 * MediaWiki API) into validated StageOutcome rows. Validation is done against
 * the layout so we never persist a result for a slot or team that doesn't
 * exist in the tournament structure — a typo in a Liquipedia bracket name
 * is dropped, not scored.
 *
 * Pure module (no `@/` alias, no prisma, no fetch) so the verify script can
 * import it directly under `node`.
 */

import type { Layout } from "./layout";

export type OutcomeSource = "valve" | "liquipedia" | "hltv";

/** Attribution required by Liquipedia's API terms (content is CC-BY-SA). */
export const LIQUIPEDIA_ATTRIBUTION =
  "Outcome data from Liquipedia, licensed CC-BY-SA 3.0 (https://liquipedia.net)";

/** A single resolved slot as reported by a source, pre-validation. */
export interface RawResolvedSlot {
  sectionId: number;
  groupId: number;
  slotIndex: number;
  winnerPickId: number;
}

/** Identity of a slot (no winner) — used to enumerate ingest candidates. */
export interface SlotRef {
  sectionId: number;
  groupId: number;
  slotIndex: number;
}

/**
 * Slots eligible for outcome ingestion: those whose pick window has CLOSED
 * (`picks_allowed === false`) and which do not yet have a resolved row.
 *
 * Why locked-only: results can only exist after picks lock. Filtering on
 * "unresolved" alone (the old behavior) treats every open stage as a candidate
 * pre-event, which makes the ingest tick call the source on every poll — the
 * Liquipedia bug that triggered #844. Locked-and-unresolved yields the empty
 * set against the all-open layout, so the caller can short-circuit before any
 * source request.
 *
 * Pure: takes the layout and an already-fetched set of resolved-slot keys
 * (`"sectionId:groupId:slotIndex"`), returns the filtered list. The caller is
 * responsible for DB I/O.
 */
export function pickLockedUnresolvedSlots(
  layout: Layout,
  resolvedKey: ReadonlySet<string>
): SlotRef[] {
  const out: SlotRef[] = [];
  for (const section of layout.sections) {
    for (const group of section.groups) {
      if (group.picks_allowed) continue; // stage still open — no results possible
      for (const p of group.picks) {
        const key = `${section.sectionid}:${group.groupid}:${p.index}`;
        if (resolvedKey.has(key)) continue; // terminal — already in StageOutcome
        out.push({
          sectionId: section.sectionid,
          groupId: group.groupid,
          slotIndex: p.index,
        });
      }
    }
  }
  return out;
}

/**
 * Results confirmed by hand when Valve's answer key is late (PHA-5862).
 *
 * Playoff outcomes normally come only from Valve's GetTournamentLayout, which
 * has posted a round up to a day after it was played. A row here resolves the
 * slot from the published result instead, so scoring, the Wrapped and the coins
 * do not wait. Add a row only for a finished match with independent sources
 * (HLTV and Liquipedia), and cite them. Rows are written as source "hltv" and
 * are terminal like any other outcome, so Valve's later answer is a no-op.
 */
export const CONFIRMED_OUTCOMES: Readonly<Record<number, readonly RawResolvedSlot[]>> = {
  // Singapore 2026 Grand Final: FURIA (85) beat Natus Vincere (12) 3-1 on
  // 2026-12-13. Sources in docs/SINGAPORE-WRAPPED-SOURCES.md.
  27: [{ sectionId: 116, groupId: 290, slotIndex: 0, winnerPickId: 85 }],
};

/**
 * A playoff match is "overdue" if it has not resolved within this long after its
 * scheduled start. A BO3 runs ~2.5h and a BO5 grand final ~4h+, so 6h clears the
 * longest real match plus Valve's answer-key posting lag without ever false-firing
 * on a game that is merely still in progress. Tunable; the live tick re-checks it
 * every cycle, so this is the *detection* deadline, not a retry interval. (#1273)
 */
export const PLAYOFF_RESOLVE_GRACE_MS = 6 * 60 * 60 * 1000;

/** A playoff round (section) carrying matches that should have finished by now but
 *  have no StageOutcome — the stuck-ingest watchdog signal (#1273). */
export interface StalePlayoffSection {
  sectionId: number;
  /** Games whose scheduled start + grace has elapsed (a winner is expected). */
  expectedDone: number;
  /** Distinct groups in this section that DO have a resolved StageOutcome. */
  resolved: number;
  /** expectedDone − resolved (always ≥ 1 for a returned entry). */
  missing: number;
  /** How far the earliest still-missing match is past its deadline, in ms. */
  overdueByMs: number;
}

/**
 * Watchdog: which playoff rounds have unresolved matches that are *overdue*
 * (#1273). `refreshLiveResultsTick` already re-pokes the Valve oracle every
 * cycle, so a transiently-stuck match self-heals on the next tick — the half that
 * was missing is NOTICING when a match stays unresolved long past when it should
 * have finished. Cologne QF1/QF2 sat un-green for ~2 days behind a normalizer
 * seed-swap bug while that blind retry silently masked it; this surfaces the whole
 * class within `graceMs` of a match's scheduled start.
 *
 * Count-based and **seed-order-independent by design**: per section we compare the
 * number of games whose (start + grace) has elapsed against the number of distinct
 * groups that actually resolved. We deliberately do NOT map a schedule slot to a
 * specific group — that mapping is exactly the stale per-group seed assumption that
 * broke QF1/QF2 — so a stuck match is caught no matter which group it turns out to
 * be; only the COUNT has to reconcile. Pure: the caller supplies the per-section
 * resolved-group counts and `nowMs`. A future major inherits this for free by
 * filling its own per-game playoff schedule.
 */
export function detectStalePlayoffOutcomes(
  schedule: Readonly<Record<number, readonly string[]>>,
  resolvedGroupsBySection: ReadonlyMap<number, number>,
  nowMs: number,
  graceMs: number = PLAYOFF_RESOLVE_GRACE_MS,
): StalePlayoffSection[] {
  const stale: StalePlayoffSection[] = [];
  for (const key of Object.keys(schedule)) {
    const sectionId = Number(key);
    const deadlines = (schedule[sectionId] ?? [])
      .map((iso) => Date.parse(iso))
      .filter((ms) => !Number.isNaN(ms))
      .map((startMs) => startMs + graceMs)
      .sort((a, b) => a - b);
    const expectedDone = deadlines.filter((d) => d <= nowMs).length;
    const resolved = resolvedGroupsBySection.get(sectionId) ?? 0;
    if (expectedDone > resolved) {
      // deadlines sorted asc — the `resolved`-th (0-based) is the earliest match
      // that should be done but isn't; report how far past its deadline we are.
      stale.push({
        sectionId,
        expectedDone,
        resolved,
        missing: expectedDone - resolved,
        overdueByMs: nowMs - deadlines[resolved],
      });
    }
  }
  return stale;
}

export interface LayoutOracleResult {
  /** Slots with a single, unambiguous correct team — ready to ingest. */
  resolved: RawResolvedSlot[];
  /** Locked slots whose `pickids` carry >1 team (bucket/set semantics) — left
   *  unresolved on purpose; the caller logs them for live confirmation. */
  ambiguous: SlotRef[];
}

/**
 * Resolve outcomes from a LIVE Valve layout's answer key (#869).
 *
 * Valve's GetTournamentLayout returns each pick slot with a `pickids` array.
 * Pre-event / pre-resolution it is empty (see cologne-layout.json — every slot
 * is `pickids: []`); once a stage's result is official, Valve fills in the
 * correct-answer team(s) per slot. Reading the answer key from the very layout
 * players picked into makes this slot-correct by construction — the slot
 * ordering is Valve's own, identical to the ordering stored predictions use,
 * which is the only ordering the strict-index scorer (scoring.ts) can score
 * against. (An external source like Liquipedia can't know Valve's slot order,
 * which is why it can't resolve the set-valued Swiss buckets — see #869.)
 *
 * Per-slot policy:
 *   - `pickids.length === 0` → unresolved, skipped.
 *   - `pickids.length === 1` → resolved, `winnerPickId = pickids[0]`.
 *   - `pickids.length  >  1` → ambiguous (e.g. a Swiss "advanced" bucket where
 *       several teams are interchangeable). We do NOT guess an index alignment —
 *       a wrong guess would mis-score — so the slot stays unresolved and is
 *       returned in `ambiguous` for the caller to log and confirm live.
 *
 * Only LOCKED groups (`picks_allowed === false`) are considered: results can't
 * exist while a stage is still open, and this guards against any seeding pass
 * that pre-populates pickids before lock. normalizeOutcomes still validates the
 * resolved slots against the committed layout, so a stale/odd live layout
 * degrades safely rather than corrupting scores.
 *
 * Pure: no fetch / prisma / fixture — the live layout is fetched by the caller.
 */
export function resolveOutcomesFromLayout(live: Layout): LayoutOracleResult {
  const resolved: RawResolvedSlot[] = [];
  const ambiguous: SlotRef[] = [];
  for (const section of live.sections) {
    for (const group of section.groups) {
      if (group.picks_allowed) continue; // stage still open — no results yet
      for (const p of group.picks) {
        const ids = p.pickids ?? [];
        if (ids.length === 0) continue; // unresolved
        const ref: SlotRef = {
          sectionId: section.sectionid,
          groupId: group.groupid,
          slotIndex: p.index,
        };
        if (ids.length > 1) {
          ambiguous.push(ref);
          continue;
        }
        resolved.push({ ...ref, winnerPickId: ids[0] });
      }
    }
  }
  return { resolved, ambiguous };
}

/** A validated outcome row ready to persist. */
export interface NormalizedOutcome extends RawResolvedSlot {
  source: OutcomeSource;
}

export interface NormalizeResult {
  outcomes: NormalizedOutcome[];
  rejected: { slot: RawResolvedSlot; reason: string }[];
}

/**
 * Validate raw resolved slots against the layout.
 * - The (section, group, slot) must exist in the layout.
 * - The winning pickid must be a team eligible for that group (or 0 = no-result, dropped).
 */
export function normalizeOutcomes(
  layout: Layout,
  raw: RawResolvedSlot[],
  source: OutcomeSource
): NormalizeResult {
  const outcomes: NormalizedOutcome[] = [];
  const rejected: NormalizeResult["rejected"] = [];

  // Index layout: sectionId -> groupId -> { slotIndexes:Set, teamPickIds:Set }
  const index = new Map<number, Map<number, { slots: Set<number>; teams: Set<number> }>>();
  for (const section of layout.sections) {
    const byGroup = new Map<number, { slots: Set<number>; teams: Set<number> }>();
    for (const group of section.groups) {
      byGroup.set(group.groupid, {
        slots: new Set(group.picks.map((p) => p.index)),
        teams: new Set(group.teams.map((t) => t.pickid).filter((id) => id !== 0)),
      });
    }
    index.set(section.sectionid, byGroup);
  }

  // Global team roster (every team in the event). Two live sources trust this
  // broader field instead of the committed per-group roster, because both read a
  // winner that the live tournament structure already proves is real:
  //
  //   • HLTV bridge (#1109): derives Swiss clinches from the LIVE field, which
  //     can be larger than a section's committed per-group roster — Cologne Stage
  //     III's pick'em group carries 8 teams but the live Swiss runs 16, so a real
  //     0:3 (B8) / 3:0 (Spirit) clinch would otherwise be rejected "not eligible
  //     for group" and never score.
  //   • Valve oracle (#1273): reads the winner straight from the LIVE layout
  //     group's pick slot (resolveOutcomesFromLayout), so it is by construction one
  //     of that live group's two teams. But the playoff bracket is DYNAMICALLY
  //     SEEDED — the committed fixture's per-group roster is a pre-seed guess that
  //     can drift from Valve's actual bracket. Cologne QF1/QF2: the fixture seeded
  //     groups 274/275 as Aurora–BetBoom / 9z–FURIA, but Valve's real bracket has
  //     them SWAPPED (274=9z–FURIA→85, 275=Aurora–BetBoom→134). The picks UI shows
  //     Valve's live teams (mergeLiveLayout overlays them by sectionid:groupid), so
  //     players actually picked into Valve's arrangement — yet the strict per-group
  //     check validated the winner against the stale committed roster and rejected
  //     85/134 as "not eligible", leaving QF1/QF2 forever unresolved on the bracket.
  //
  // For a Valve- or HLTV-sourced winner we therefore trust the live field and
  // validate against the global roster; the slot/section/group existence checks
  // still apply, and the winner is always a real team. Only LIQUIPEDIA keeps the
  // strict per-group check — its name-matched parse means an out-of-group team
  // really is a parse error, and it can't know Valve's live slot/seed order anyway.
  const globalTeams = new Set(layout.teams.map((t) => t.pickid).filter((id) => id !== 0));
  const trustsLiveField = source === "hltv" || source === "valve";

  for (const slot of raw) {
    const group = index.get(slot.sectionId)?.get(slot.groupId);
    if (!group) {
      rejected.push({ slot, reason: "unknown section/group" });
      continue;
    }
    if (!group.slots.has(slot.slotIndex)) {
      rejected.push({ slot, reason: "unknown slot index" });
      continue;
    }
    if (slot.winnerPickId === 0) {
      rejected.push({ slot, reason: "no winner (0/TBD) — not yet resolved" });
      continue;
    }
    const eligible =
      group.teams.has(slot.winnerPickId) ||
      (trustsLiveField && globalTeams.has(slot.winnerPickId));
    if (!eligible) {
      rejected.push({ slot, reason: `winner ${slot.winnerPickId} not eligible for group` });
      continue;
    }
    outcomes.push({ ...slot, source });
  }

  return { outcomes, rejected };
}
