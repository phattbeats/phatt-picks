/**
 * Hotline (Major) Wrapped — app-wide auto-launch resolver (#1274).
 *
 * Computes, server-side, the single-elim finale recap deck for the active
 * event. The client launcher (`StageWrappedGate`, mounted app-wide in the
 * layout) auto-opens it once the Grand Final has crowned a champion, and any
 * surface can replay it by key.
 *
 * Cost discipline: this runs in the app layout on every page, so it bails out
 * after a single playoff-scoped `stageOutcome` query when the GF hasn't
 * resolved yet.
 *
 * (The earlier per-stage auto-launcher, #1051, was retired by #1274 which
 * collapsed the reveal into one finale deck; its section-picker still lives in
 * `stage-wrapped-launch-core.ts` for the recap push/feed.)
 */

import { prisma } from "@/lib/db";
import { buildTeamMap } from "@/lib/layout";
import { scoringLayoutFor } from "@/lib/layout-state";
import { resolveLogoTiers } from "@/lib/logos";
import { getEventConfig } from "@/lib/events-core";
import { eventLogoSrc } from "@/lib/event-brand";
import type { WrappedSlide } from "@/lib/stage-wrapped-core";
import type { StageWrappedAssets } from "@/lib/stage-wrapped-content";
import { buildPlayoffBracket, playoffFieldTeams, playoffRoundsFor } from "@/lib/playoff-bracket-core";
import { isPlayoffWrapped, derivePlayoffStorylines } from "@/lib/playoff-wrapped-derive";
import { buildPlayoffWrappedDeck, playoffWrappedEditionFor } from "@/lib/playoff-wrapped-core";
import { loadMajorWrappedPersonal } from "@/lib/playoff-wrapped-personal";

export interface StageWrappedAutoDeck {
  /** Stable per-deck id (event:major-wrapped), drives the localStorage seen-key. */
  stageKey: string;
  eventId: number;
  sectionId: number;
  /** The edition's content version (PHA-5862); above 1 re-opens the finished deck once. */
  contentVersion?: number;
  /** Deck label, e.g. "Cologne Major". */
  title: string;
  slides: WrappedSlide[];
}

/** Slides only a signed-in viewer with their own numbers gets. */
const PERSONAL_SLIDE_IDS: ReadonlySet<string> = new Set([
  "po-your-major",
  "po-your-bracket",
  "po-best-call",
  "po-your-champion",
  "po-rank",
  "po-fantasy",
]);

/** Visual assets for the deck — same logo cascade the reveal grid uses, plus this Major's mark. */
function buildWrappedAssets(teamMap: ReturnType<typeof buildTeamMap>, eventId: number): StageWrappedAssets {
  return {
    resolveTeamLogo: (pid: number) => {
      const t = teamMap.get(pid);
      return t ? { tiers: resolveLogoTiers(t), name: t.name } : null;
    },
    majorLogoSrc: eventLogoSrc(getEventConfig(eventId)?.slug),
    gameLogoSrc: "/watch/counter-strike.png",
  };
}

/**
 * Shared playoff-bracket resolve. Builds the live bracket the exact way the
 * picks page does (committed playoff sections + resolved StageOutcome winners),
 * HARD-GATES on `isPlayoffWrapped`, and returns the derived finale storylines +
 * team map — or null until the Grand Final crowns a champion. Backs both the
 * Major Wrapped deck and the home "Major complete" champion hero. Cheap: one
 * playoff-scoped query, bails immediately when the GF hasn't resolved.
 */
async function resolveWrappedFacts(eventId: number): Promise<{
  layout: Awaited<ReturnType<typeof scoringLayoutFor>>;
  teamMap: ReturnType<typeof buildTeamMap>;
  facts: ReturnType<typeof derivePlayoffStorylines>;
  edition: NonNullable<ReturnType<typeof playoffWrappedEditionFor>>;
} | null> {
  const playoffSectionIds = playoffRoundsFor(eventId).map((r) => r.sectionId);
  if (playoffSectionIds.length === 0) return null;

  // Cheap gate: one query scoped to the playoff sections, before any layout read.
  const outcomes = await prisma.stageOutcome.findMany({
    where: { eventId, sectionId: { in: playoffSectionIds } },
  });
  if (outcomes.length === 0) return null;

  // The event's own seeded layout (PHA-5275): Cologne's committed fixture
  // carries its final seeding, Singapore's seeds live from Valve.
  const layout = await scoringLayoutFor(eventId);
  const playoffSections = layout.sections.filter((s) => playoffSectionIds.includes(s.sectionid));
  if (playoffSections.length === 0) return null;

  const winnerByGroup = new Map<number, number>();
  for (const o of outcomes) if (o.slotIndex === 0) winnerByGroup.set(o.groupId, o.winnerPickId);

  const bracket = buildPlayoffBracket({ sections: playoffSections, winnerByGroup });
  const edition = playoffWrappedEditionFor(eventId);
  if (!edition) return null;
  // THE GATE: nothing until the Grand Final has a champion.
  if (!isPlayoffWrapped(bracket)) return null;

  const teamMap = buildTeamMap(layout);
  const facts = derivePlayoffStorylines(bracket, {
    nameOf: (pid: number) => teamMap.get(pid)?.name ?? null,
    edition,
  });
  facts.fieldPickIds = [...playoffFieldTeams(playoffSections)];
  return { layout, teamMap, facts, edition };
}

/**
 * The Hotline (Major) Wrapped auto-deck (#1274). Once the finale has wrapped,
 * it derives the storylines, folds in the curated historic-moment photos, and
 * builds the deck.
 *
 * A signed-in viewer also gets their own beats (PHA-5862): their Major score,
 * best call, title pick, final placement and fantasy recap. A viewer with no
 * session, or whose numbers fail to load, gets the field deck.
 */
export async function prepareMajorWrappedAutoDeck(
  eventId: number,
  playerId: string | null,
): Promise<StageWrappedAutoDeck | null> {
  const resolved = await resolveWrappedFacts(eventId);
  if (!resolved) return null;
  const { layout, teamMap, facts, edition } = resolved;
  const personal = playerId
    ? await loadMajorWrappedPersonal(eventId, playerId, layout, (pid) => teamMap.get(pid)?.name ?? null)
    : null;

  const assets = buildWrappedAssets(teamMap, eventId);
  // Lead with the edition's curated historic-moment photo beats (Cologne: the
  // cathedral, donk, woxic, the Cinderellas, magixx) rather than the
  // seed-derived stub; the champion / road / runner-up stay computed from the
  // bracket. An edition with none keeps the derived beats.
  if (edition.moments.length > 0) facts.moments = edition.moments;

  const slides = buildPlayoffWrappedDeck(facts, personal, assets, edition);
  if (slides.length === 0) return null;

  const gfSectionId = playoffRoundsFor(eventId).find((r) => r.key === "GF")?.sectionId;
  if (gfSectionId == null) return null;
  return {
    stageKey: majorWrappedStageKey(eventId),
    eventId,
    sectionId: gfSectionId,
    // The personal slides arrived after the deck first opened (PHA-5862), so a
    // deck that carries them gets its own version: a device that already saw the
    // field deck gets this one once. Field-only decks keep the edition's version.
    contentVersion: slides.some((s) => PERSONAL_SLIDE_IDS.has(s.id))
      ? (edition.contentVersion ?? 1) * 10 + 1
      : edition.contentVersion,
    title: `${edition.city.charAt(0)}${edition.city.slice(1).toLowerCase()} Major`,
    slides,
  };
}

/**
 * The stable `stageKey` of the Major Wrapped deck for an event — the handle the
 * replay bus uses to re-open it. The auto-launcher (`StageWrappedGate`, mounted
 * app-wide in the layout) registers under this key, so any surface can replay
 * the recap with `replayStageWrapped(majorWrappedStageKey(eventId))` instead of
 * deep-linking to a per-section reveal (which only carries that stage's own,
 * often-empty, wrap). #1274.
 */
export function majorWrappedStageKey(eventId: number): string {
  return `${eventId}:major-wrapped`;
}

export interface MajorChampion {
  pickId: number;
  name: string;
  /** First logo tier for the crest (or null when none resolves). */
  logoSrc: string | null;
}

/**
 * WHO won the Major — the crowned champion, or null until the Grand Final
 * resolves. Reuses the same bracket pipeline the Wrapped deck does
 * (`resolveWrappedFacts`) so the home send-off names the exact team the recap
 * crowns. Drives the dashboard's "Major complete" hero (#1274).
 */
export async function majorChampion(eventId: number): Promise<MajorChampion | null> {
  const resolved = await resolveWrappedFacts(eventId);
  if (!resolved) return null;
  const { teamMap, facts } = resolved;
  if (facts.championPickId == null) return null;

  const team = teamMap.get(facts.championPickId);
  let logoSrc: string | null = null;
  if (team) {
    for (const tier of resolveLogoTiers(team)) {
      if (tier.kind === "image") { logoSrc = tier.src; break; }
    }
  }
  return {
    pickId: facts.championPickId,
    name: facts.championName ?? team?.name ?? "the champions",
    logoSrc,
  };
}
