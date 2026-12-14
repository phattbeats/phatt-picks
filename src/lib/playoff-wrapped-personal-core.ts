/**
 * Major Wrapped — the viewer's own beats, pure (PHA-5862).
 *
 * Brandon, 2026-12-14: "We also forgot the player stuff like 'your best call'
 * and overall placement and fantasy recap." The deck builder already knew how
 * to draw personal slides; nothing ever fed it. This module turns data the app
 * already has (picks, outcomes, field consensus, the scored fantasy board)
 * into the `PlayoffWrappedPersonal` parts, with no database access, so
 * `scripts/verify-playoff-wrapped-personal.ts` can pin it offline.
 *
 * Every number is the one another surface already shows: best call uses the
 * reveal page's bucket-grain consensus (PHA-5642), fantasy reuses the fantasy
 * board's own standings rows.
 */

import type { Section } from "./layout";
import type { OutcomeMap, PlayerPickMap } from "./scoring";
import { bucketCallShare, type BucketConsensus } from "./consensus-core";
import { bucketSwissSlots, isSwissSection, resolveBucketWinners } from "./swiss-bucket-core";
import type { PlayoffWrappedBestCall, PlayoffWrappedFantasy } from "./playoff-wrapped-core";

/** Short pick-type tag for a Swiss slot ("3:0" / "3:1 / 3:2" / "0:3"); null otherwise. */
export function swissBucketTag(sectionId: number, slotCount: number, slotIndex: number): string | null {
  if (!isSwissSection(sectionId)) return null;
  const hit = bucketSwissSlots(slotCount).find((b) => b.slotIndexes.includes(slotIndex));
  if (!hit || hit.label === "PICKS") return null;
  return hit.label.replace(" ADVANCED", "").replace(" ELIMINATED", "");
}

/** How many slots of these sections have a resolved outcome. */
export function resolvedSlotCount(sections: readonly Section[], outcomes: OutcomeMap): number {
  let n = 0;
  for (const sec of sections) {
    for (const g of sec.groups) {
      const gOut = outcomes[sec.sectionid]?.[g.groupid] ?? {};
      for (const slot of g.picks) {
        const w = gOut[slot.index];
        if (w !== undefined && w !== 0) n++;
      }
    }
  }
  return n;
}

/**
 * The viewer's boldest RIGHT call over the given sections: among their correct
 * picks, the one the smallest share of the field also made. Same correctness
 * and consensus grain as the stage reveal, so the two never disagree. A tie
 * goes to the later call (the bracket outranks Stage I for the same share).
 */
export function majorBestCall(opts: {
  sections: readonly Section[];
  picks: PlayerPickMap[string] | undefined;
  outcomes: OutcomeMap;
  consensus: ReadonlyMap<string, BucketConsensus>;
  teamName: (pickId: number) => string | null | undefined;
  stageLabel: (section: Section) => string;
}): PlayoffWrappedBestCall | null {
  let best: PlayoffWrappedBestCall | null = null;
  for (const sec of opts.sections) {
    for (const group of sec.groups) {
      const gOut = opts.outcomes[sec.sectionid]?.[group.groupid] ?? {};
      const buckets = isSwissSection(sec.sectionid) ? bucketSwissSlots(group.picks.length) : null;
      for (const slot of group.picks) {
        const pickId = opts.picks?.[sec.sectionid]?.[group.groupid]?.[slot.index];
        if (pickId == null || pickId === 0) continue;
        const bucket = buckets?.find((b) => b.slotIndexes.includes(slot.index)) ?? null;
        const correct = bucket
          ? resolveBucketWinners(bucket.slotIndexes, gOut).winners.has(pickId)
          : gOut[slot.index] !== undefined && pickId === gOut[slot.index];
        if (!correct) continue;
        const share = bucketCallShare(opts.consensus, sec.sectionid, group.groupid, slot.index, pickId);
        if (!share) continue;
        if (best === null || share.pct <= best.pct) {
          best = {
            pickId,
            teamName: opts.teamName(pickId) ?? `#${pickId}`,
            stageLabel: opts.stageLabel(sec),
            tag: swissBucketTag(sec.sectionid, group.picks.length, slot.index),
            pct: share.pct,
            count: share.count,
            total: share.total,
          };
        }
      }
    }
  }
  return best;
}

/** The slice of the fantasy board the recap needs (structural, so it tests offline). */
export interface FantasyRecapInput {
  selfId: string;
  /** Overall standings rows, as the fantasy board ranks them. */
  overall: readonly { managerId: string; total: number; rank: number; byStage: Readonly<Record<number, number>> }[];
  /** Every fantasy stage of the event, in play order. */
  stages: readonly { id: number; name: string }[];
  /** stage id -> that stage's standings. */
  byStage: ReadonlyMap<number, readonly { managerId: string; total: number; rank: number }[]>;
  /** `${managerId}:${stageId}` -> the scored five. */
  scored: ReadonlyMap<string, { score: { players: readonly { playerId: number; total: number; captain: boolean }[] } }>;
  /** Name + team for an HLTV player id in a stage's pool. */
  playerInfo: (stageId: number, playerId: number) => { name: string; teamPickId: number | null } | null;
  teamName?: string | null;
}

/** The viewer's fantasy season, or null when they never set a lineup. */
export function fantasyRecap(input: FantasyRecapInput): PlayoffWrappedFantasy | null {
  const me = input.overall.find((r) => r.managerId === input.selfId);
  if (!me) return null;
  const entered = input.stages.filter((s) => s.id in me.byStage);
  if (entered.length === 0) return null;

  let bestStage: PlayoffWrappedFantasy["bestStage"] = null;
  let star: PlayoffWrappedFantasy["star"] = null;
  for (const s of entered) {
    const pts = me.byStage[s.id] ?? 0;
    if (bestStage == null || pts > bestStage.points) {
      const row = input.byStage.get(s.id)?.find((r) => r.managerId === input.selfId);
      bestStage = { name: s.name, points: pts, rank: row?.rank ?? null };
    }
    for (const p of input.scored.get(`${input.selfId}:${s.id}`)?.score.players ?? []) {
      if (star != null && p.total <= star.points) continue;
      const info = input.playerInfo(s.id, p.playerId);
      if (!info) continue;
      star = { name: info.name, teamPickId: info.teamPickId, points: p.total, stageName: s.name, captain: p.captain };
    }
  }
  return {
    teamName: input.teamName ?? null,
    points: me.total,
    rank: me.rank,
    managers: input.overall.length,
    stagesEntered: entered.length,
    stagesTotal: input.stages.length,
    bestStage,
    star,
  };
}
