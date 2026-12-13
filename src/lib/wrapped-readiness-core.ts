/**
 * Wrapped readiness — is a Major's Wrapped content keeping pace with the Major? (PHA-5863)
 *
 * Singapore 2026 reached its Grand Final with an empty Major Wrapped edition
 * (no photos, moments or tributes) and no authored Stage Wrapped deck for any
 * of its three Swiss stages, so the whole Wrapped was written on GF day. This
 * module names that gap while it is still cheap to close:
 *
 *  - `wrapped-stage-unauthored`: a Swiss stage is over and its Stage Wrapped
 *    deck has no authored moments. Due the day the stage ends, while the
 *    galleries and clips are fresh. The derived storylines for the stage
 *    (swiss-storylines-core.ts, `scripts/story-file.ts`) are the starting draft.
 *  - `wrapped-edition-empty`: the Major has reached the playoffs (the last Swiss
 *    stage is over, or a playoff round has locked) and its Major Wrapped edition
 *    still has no photos, moments or team tributes (any of the three), or there
 *    is no edition at all.
 *
 * Pure: no prisma, no fetch, no `@/` alias. `scripts/check-wrapped-readiness.ts`
 * feeds it offline from the committed registry and the clock (exit 1 when not
 * ready). autopilot.ts feeds it from the live section phases, as `info`
 * findings at GET /api/autopilot (WRAPPED_FINDING_LEVEL).
 * `scripts/verify-wrapped-readiness.ts` pins the rules on fixtures.
 */

export interface ReadinessSection {
  sectionId: number;
  name: string;
  kind: "swiss" | "playoff";
  /** The stage has started (locked by our clock or Valve's). */
  underway: boolean;
  /** The stage is finished (every slot resolved, or its window / a later stage has begun). */
  over: boolean;
  /** Authored Stage Wrapped moments for this section (Swiss only; 0 = plain deck). */
  authoredMoments: number;
}

/** What the event's Major Wrapped edition holds; null when no edition exists. */
export interface EditionCounts {
  photos: number;
  moments: number;
  teams: number;
}

export type WrappedGapCode = "wrapped-stage-unauthored" | "wrapped-edition-empty";

export interface WrappedGap {
  code: WrappedGapCode;
  sectionId: number;
  message: string;
  /** For `wrapped-edition-empty`: which parts are empty. */
  missing?: ("edition" | "photos" | "moments" | "teams")[];
}

/** Has the Major reached the playoffs? The last Swiss stage is over, or any playoff round has started. */
export function reachedPlayoffs(sections: readonly ReadinessSection[]): boolean {
  const swiss = sections.filter((s) => s.kind === "swiss");
  const lastSwiss = swiss[swiss.length - 1];
  if (lastSwiss?.over) return true;
  return sections.some((s) => s.kind === "playoff" && s.underway);
}

/**
 * The Wrapped gaps for one event, in play order. `sections` must be in play
 * order (Stage I … Grand Final). Empty = ready for where the Major is now.
 */
export function wrappedReadinessGaps(input: {
  eventName: string;
  sections: readonly ReadinessSection[];
  edition: EditionCounts | null;
}): WrappedGap[] {
  const out: WrappedGap[] = [];
  for (const s of input.sections) {
    if (s.kind !== "swiss" || !s.over || s.authoredMoments > 0) continue;
    out.push({
      code: "wrapped-stage-unauthored",
      sectionId: s.sectionId,
      message:
        `${s.name} is over and its Stage Wrapped has no authored moments. ` +
        `Run scripts/story-file.ts for the derived storylines, then author AUTHORED[event][${s.sectionId}] in stage-wrapped-content.ts and pick its photos while the galleries are fresh.`,
    });
  }

  if (reachedPlayoffs(input.sections)) {
    const e = input.edition;
    const missing: NonNullable<WrappedGap["missing"]> = e
      ? (["photos", "moments", "teams"] as const).filter((k) => e[k] <= 0)
      : ["edition"];
    if (missing.length > 0) {
      const firstPlayoff = input.sections.find((s) => s.kind === "playoff");
      out.push({
        code: "wrapped-edition-empty",
        sectionId: firstPlayoff?.sectionId ?? 0,
        missing,
        message:
          `${input.eventName} has reached the playoffs and its Major Wrapped edition has no ${missing.join(", ")}. ` +
          `Author the edition in playoff-wrapped-core.ts (photos, moments, team tributes) before the Grand Final.`,
      });
    }
  }
  return out;
}

/**
 * Offline section state from committed times only (no DB): a section is
 * underway once its lock has passed, and over once its match window has ended
 * or any later section is underway. Lets the CLI judge a past or present Major
 * without the live answer key.
 */
export function sectionsFromSchedule(
  ordered: readonly { sectionId: number; name: string; kind: "swiss" | "playoff" }[],
  lockAt: (sectionId: number) => string | null,
  windowEnd: (sectionId: number) => string | null,
  authoredMoments: (sectionId: number) => number,
  nowMs: number,
): ReadinessSection[] {
  const t = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const underway = ordered.map((s) => nowMs >= t(lockAt(s.sectionId)));
  return ordered.map((s, i) => ({
    ...s,
    underway: underway[i],
    over: nowMs > t(windowEnd(s.sectionId)) || underway.slice(i + 1).some(Boolean),
    authoredMoments: authoredMoments(s.sectionId),
  }));
}
