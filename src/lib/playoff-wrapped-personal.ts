/**
 * Major Wrapped — load the viewer's own beats (PHA-5862).
 *
 * The server half of `playoff-wrapped-personal-core.ts`: reads the viewer's
 * picks, the field and the fantasy board, and returns the
 * `PlayoffWrappedPersonal` the deck builder draws. Placement is the same
 * ordering the leaderboard and the challenge coin use (entrants only, score
 * desc, then display name), so the slide, the board and the coin agree.
 *
 * The Major Wrapped gate sits in the app layout, so this runs on every page.
 * The Major is over when it runs and the numbers no longer move, so the result
 * is cached per viewer for a few minutes. Any failure returns null: the deck
 * then falls back to the field-only version instead of breaking the page.
 */

import { prisma } from "@/lib/db";
import { byVisiblePlayer } from "@/lib/shadowban-core";
import type { Layout, Section } from "@/lib/layout";
import type { OutcomeMap, PlayerPickMap } from "@/lib/scoring";
import { buildLeaderboard } from "@/lib/leaderboard";
import { buildBucketConsensus } from "@/lib/consensus-core";
import { playoffRoundForSection, playoffRoundsFor } from "@/lib/playoff-bracket-core";
import { buildFantasyBoard, hasFantasy } from "@/lib/fantasy";
import type { PlayoffWrappedFantasy, PlayoffWrappedPersonal } from "@/lib/playoff-wrapped-core";
import { fantasyRecap, majorBestCall, resolvedSlotCount } from "@/lib/playoff-wrapped-personal-core";

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { at: number; value: PlayoffWrappedPersonal | null }>();

/** "Stage I" for a Swiss section, "the Quarterfinals" for a bracket round. */
function stageLabelFor(section: Section): string {
  const round = playoffRoundForSection(section.sectionid);
  if (round) return round.key === "GF" ? "the Grand Final" : round.key === "SF" ? "the Semifinals" : "the Quarterfinals";
  return section.name.split(" | ")[0];
}

async function loadFantasy(eventId: number, playerId: string): Promise<PlayoffWrappedFantasy | null> {
  if (!hasFantasy(eventId)) return null;
  const board = await buildFantasyBoard(eventId, playerId);
  if (!board) return null;
  const pools = new Map(board.ctx.stages.map((v) => [v.stage.id, new Map(v.pool.map((p) => [p.id, p]))]));
  return fantasyRecap({
    selfId: playerId,
    overall: board.overall,
    stages: board.ctx.stages.map((v) => ({ id: v.stage.id, name: v.stage.name })),
    byStage: board.byStage,
    scored: board.scored,
    playerInfo: (stageId, id) => {
      const p = pools.get(stageId)?.get(id);
      return p ? { name: p.name, teamPickId: p.teamPickid || null } : null;
    },
    teamName: board.teamNames.get(playerId) ?? null,
  });
}

async function load(eventId: number, playerId: string, layout: Layout, teamName: (pickId: number) => string | null): Promise<PlayoffWrappedPersonal | null> {
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    select: { displayName: true, avatarUrl: true },
  });
  if (!player) return null;

  const [board, fieldPicks, outcomes, fantasy] = await Promise.all([
    buildLeaderboard({ eventId, layout, sessionPlayerId: playerId, entrantsOnly: true }),
    prisma.pick.findMany({
      where: { eventId, ...byVisiblePlayer(playerId) },
      select: { playerId: true, sectionId: true, groupId: true, slotIndex: true, pickId: true },
    }),
    prisma.stageOutcome.findMany({ where: { eventId } }),
    // The fantasy recap is a bonus beat: its failure must not cost the rest.
    loadFantasy(eventId, playerId).catch((e) => {
      console.error("[major-wrapped] fantasy recap failed (skipping the slide):", e);
      return null;
    }),
  ]);

  const base: PlayoffWrappedPersonal = {
    displayName: player.displayName,
    avatar: { src: player.avatarUrl ?? null, label: player.displayName },
    bracketHits: 0,
    bracketResolved: 0,
    championPickId: null,
    fantasy,
  };

  const myPicks: PlayerPickMap[string] = {};
  let realPicks = 0;
  for (const p of fieldPicks) {
    if (p.playerId !== playerId) continue;
    myPicks[p.sectionId] ??= {};
    myPicks[p.sectionId][p.groupId] ??= {};
    myPicks[p.sectionId][p.groupId][p.slotIndex] = p.pickId;
    if (p.pickId !== 0) realPicks++;
  }
  const rankIndex = board.rows.findIndex((r) => r.playerId === playerId);
  if (realPicks === 0 || rankIndex < 0) return { ...base, hasPicks: false };
  const me = board.rows[rankIndex];

  const outcomeMap: OutcomeMap = {};
  for (const o of outcomes) {
    outcomeMap[o.sectionId] ??= {};
    outcomeMap[o.sectionId][o.groupId] ??= {};
    outcomeMap[o.sectionId][o.groupId][o.slotIndex] = o.winnerPickId;
  }

  const rounds = playoffRoundsFor(eventId);
  const playoffIds = new Set(rounds.map((r) => r.sectionId));
  const playoffSections = layout.sections.filter((s) => playoffIds.has(s.sectionid));
  const gfId = rounds.find((r) => r.key === "GF")?.sectionId;
  const gf = layout.sections.find((s) => s.sectionid === gfId);
  const gfGroup = gf?.groups[0];
  const championPickId = (gf && gfGroup ? myPicks[gf.sectionid]?.[gfGroup.groupid]?.[gfGroup.picks[0]?.index ?? 0] : null) || null;

  return {
    ...base,
    hasPicks: true,
    major: {
      points: me.score,
      correct: me.bySection.reduce((n, b) => n + b.correct, 0),
      resolved: resolvedSlotCount(layout.sections, outcomeMap),
    },
    bracketHits: me.bySection.filter((b) => playoffIds.has(b.sectionId)).reduce((n, b) => n + b.correct, 0),
    // Only the bracket matches the viewer picked: someone who skipped the
    // bracket is not told they "called 0 of 7".
    bracketResolved: playoffSections.reduce(
      (n, sec) =>
        n +
        sec.groups.reduce(
          (m, g) =>
            m +
            g.picks.filter(
              (slot) =>
                !!myPicks[sec.sectionid]?.[g.groupid]?.[slot.index] &&
                !!outcomeMap[sec.sectionid]?.[g.groupid]?.[slot.index],
            ).length,
          0,
        ),
      0,
    ),
    championPickId,
    championName: championPickId ? teamName(championPickId) : null,
    rankAfter: rankIndex + 1,
    fieldSize: board.rows.length,
    bestCall: majorBestCall({
      sections: layout.sections,
      picks: myPicks,
      outcomes: outcomeMap,
      consensus: buildBucketConsensus(fieldPicks),
      teamName,
      stageLabel: stageLabelFor,
    }),
  };
}

/**
 * The viewer's Major, for the Wrapped deck — or null for an unknown player or
 * on any read failure (the caller then builds the field-only deck).
 */
export async function loadMajorWrappedPersonal(
  eventId: number,
  playerId: string,
  layout: Layout,
  teamName: (pickId: number) => string | null,
): Promise<PlayoffWrappedPersonal | null> {
  const key = `${eventId}:${playerId}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  let value: PlayoffWrappedPersonal | null = null;
  try {
    value = await load(eventId, playerId, layout, teamName);
  } catch (e) {
    console.error("[major-wrapped] personal slides failed (field-only deck):", e);
    return null; // not cached: the next page load tries again
  }
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { at: now, value });
  return value;
}
