/**
 * Swiss stage storylines, derived from results (PHA-5863).
 *
 * The Swiss-stage sibling of playoff-wrapped-derive.ts. Given one finished
 * stage's HLTV standings (W-L record + the seed HLTV prints beside each team)
 * and its bracket (every played match with a winner), it names the beats a
 * Stage Wrapped deck is built from:
 *
 *   - upset:        the played match with the biggest seed gap won by the lower seed;
 *   - undefeated:   every team that advanced without dropping a series (3-0);
 *   - winless:      every team that went out without winning one (0-3);
 *   - favourite-out: the stage's top-quarter seeds that were eliminated;
 *   - cinderella:   the worst-seeded team to advance, when it came from the bottom half.
 *
 * These are DRAFTS for a person to turn into authored moments (the deck's copy,
 * photos and "YOU CALLED IT" claims stay hand-picked); nothing here is shown to
 * players. Pure + total: a missing seed or score drops that beat, it is never
 * guessed. `scripts/verify-swiss-storylines.ts` pins the rules.
 */

import type { RawStandingRow } from "./swiss-results-core";
import type { RawSwissRound } from "./swiss-bracket-core";

export type SwissStorylineKind = "upset" | "undefeated" | "winless" | "favourite-out" | "cinderella";

export interface SwissStoryline {
  kind: SwissStorylineKind;
  /** One-line, factual draft ("#48 FlyQuest beat #21 Liquid 2-0"). */
  headline: string;
  /** Teams involved, by HLTV name (the author maps them to pickids for logos/claims). */
  teams: string[];
  /** Seed gap for an upset (positive = lower seed won). */
  seedGap?: number;
  /** Series score for an upset, when published. */
  score?: string | null;
}

/** Thresholds for the standard 16-team, 3-win Swiss stage. */
export interface SwissStorylineOptions {
  advanceAt?: number;
  eliminateAt?: number;
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Derive the storylines of one Swiss stage. Empty when the stage has no usable rows. */
export function deriveSwissStorylines(
  rows: readonly RawStandingRow[],
  bracket: readonly RawSwissRound[] = [],
  opts: SwissStorylineOptions = {},
): SwissStoryline[] {
  const advanceAt = opts.advanceAt ?? 3;
  const eliminateAt = opts.eliminateAt ?? 3;
  const out: SwissStoryline[] = [];
  const seedByName = new Map<string, number>();
  for (const r of rows) if (r.seed != null) seedByName.set(key(r.name), r.seed);
  const seedOf = (name: string | null | undefined) => (name ? seedByName.get(key(name)) ?? null : null);
  const tag = (name: string) => {
    const s = seedOf(name);
    return s != null ? `#${s} ${name}` : name;
  };

  // Biggest upset across every played match.
  let best: { gap: number; winner: string; loser: string; score: string | null } | null = null;
  for (const round of bracket) {
    for (const m of round.matches) {
      if (!m.played) continue;
      const w = m.team1.winner ? m.team1 : m.team2.winner ? m.team2 : null;
      if (!w || !w.name) continue;
      const l = w === m.team1 ? m.team2 : m.team1;
      if (!l.name) continue;
      const ws = seedOf(w.name);
      const ls = seedOf(l.name);
      if (ws == null || ls == null) continue;
      const gap = ws - ls;
      if (gap > 0 && (best === null || gap > best.gap)) {
        best = { gap, winner: w.name, loser: l.name, score: w.score != null && l.score != null ? `${w.score}-${l.score}` : null };
      }
    }
  }
  if (best) {
    out.push({
      kind: "upset",
      headline: `${tag(best.winner)} beat ${tag(best.loser)}${best.score ? ` ${best.score}` : ""}, a ${best.gap}-place seed gap.`,
      teams: [best.winner, best.loser],
      seedGap: best.gap,
      score: best.score,
    });
  }

  const advanced = rows.filter((r) => r.wins >= advanceAt);
  const eliminated = rows.filter((r) => r.losses >= eliminateAt);

  for (const r of advanced.filter((r) => r.losses === 0)) {
    out.push({ kind: "undefeated", headline: `${tag(r.name)} went ${r.wins}-0.`, teams: [r.name] });
  }
  for (const r of eliminated.filter((r) => r.wins === 0)) {
    out.push({ kind: "winless", headline: `${tag(r.name)} went out 0-${r.losses}.`, teams: [r.name] });
  }

  // Favourites and the Cinderella are judged against this stage's own seed order.
  const seeded = rows.filter((r) => r.seed != null).sort((a, b) => a.seed! - b.seed!);
  if (seeded.length >= 4) {
    const quarter = Math.max(1, Math.floor(seeded.length / 4));
    const favourites = new Set(seeded.slice(0, quarter).map((r) => key(r.name)));
    for (const r of eliminated.filter((r) => favourites.has(key(r.name))).sort((a, b) => a.seed! - b.seed!)) {
      out.push({
        kind: "favourite-out",
        headline: `${tag(r.name)}, a top-${quarter} seed of the stage, was eliminated ${r.wins}-${r.losses}.`,
        teams: [r.name],
      });
    }
    const bottomHalf = new Set(seeded.slice(Math.ceil(seeded.length / 2)).map((r) => key(r.name)));
    const cinderella = advanced
      .filter((r) => r.seed != null && bottomHalf.has(key(r.name)))
      .sort((a, b) => b.seed! - a.seed!)[0];
    if (cinderella) {
      out.push({
        kind: "cinderella",
        headline: `${tag(cinderella.name)}, from the bottom half of the seeds, advanced ${cinderella.wins}-${cinderella.losses}.`,
        teams: [cinderella.name],
      });
    }
  }
  return out;
}

/** True once every team in the standings has a terminal record (the stage is over). */
export function swissStageComplete(rows: readonly RawStandingRow[], opts: SwissStorylineOptions = {}): boolean {
  const advanceAt = opts.advanceAt ?? 3;
  const eliminateAt = opts.eliminateAt ?? 3;
  return rows.length > 0 && rows.every((r) => r.wins >= advanceAt || r.losses >= eliminateAt);
}
