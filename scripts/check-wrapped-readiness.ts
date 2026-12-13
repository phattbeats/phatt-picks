/**
 * check-wrapped-readiness — is this Major's Wrapped content keeping pace? (PHA-5863)
 *
 * Judges the COMMITTED content (stage-wrapped-content.ts AUTHORED decks and the
 * playoff-wrapped-core.ts edition) against the committed schedule at a given
 * instant. Exit 1 when a finished Swiss stage has no authored Stage Wrapped, or
 * the Major has reached the playoffs with an empty Major Wrapped edition.
 *
 *   node --experimental-strip-types --import ./scripts/register-ts-resolve.mjs --no-warnings \
 *     scripts/check-wrapped-readiness.ts [--event 27] [--at 2026-12-10T10:00:00Z]
 *
 * Defaults: the registry's current event, now. Offline: it cannot see stage
 * discovery's overlay, so an undated stage counts as over once a later stage
 * has locked. Not part of verify-all (its answer depends on the clock);
 * run it at each stage end and before any deploy during a Major.
 */
import { currentEventId, getEventConfig, sectionsInPlayOrder } from "../src/lib/events-core.ts";
import { authoredStageMomentCount } from "../src/lib/stage-wrapped-content.ts";
import { playoffWrappedEditionFor } from "../src/lib/playoff-wrapped-core.ts";
import { sectionsFromSchedule, wrappedReadinessGaps } from "../src/lib/wrapped-readiness-core.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const nowMs = arg("at") ? Date.parse(arg("at")!) : Date.now();
if (!Number.isFinite(nowMs)) {
  console.error("--at must be an ISO instant");
  process.exit(2);
}
const eventId = arg("event") ? Number(arg("event")) : currentEventId(nowMs);
const event = getEventConfig(eventId);
if (!event) {
  console.error(`event ${eventId} is not in the registry`);
  process.exit(2);
}

const sections = sectionsFromSchedule(
  sectionsInPlayOrder(event),
  (id) => event.lockSchedule[id] ?? null,
  (id) => event.matchWindows[id]?.end ?? null,
  (id) => authoredStageMomentCount(eventId, id),
  nowMs,
);
const e = playoffWrappedEditionFor(eventId);
const gaps = wrappedReadinessGaps({
  eventName: event.name,
  sections,
  edition: e ? { photos: Object.keys(e.photos).length, moments: e.moments.length, teams: e.teams.length } : null,
});

console.log(`${event.name} (event ${eventId}) at ${new Date(nowMs).toISOString()}`);
for (const s of sections) {
  const state = s.over ? "over" : s.underway ? "underway" : "not started";
  const deck = s.kind === "swiss" ? `, ${s.authoredMoments} authored moments` : "";
  console.log(`  ${s.sectionId} ${s.name}: ${state}${deck}`);
}
console.log(
  `  Major Wrapped edition: ${e ? `${Object.keys(e.photos).length} photos, ${e.moments.length} moments, ${e.teams.length} team tributes` : "none"}`,
);
if (gaps.length === 0) {
  console.log("READY: nothing due yet.");
  process.exit(0);
}
for (const g of gaps) console.log(`NOT READY  ${g.code} section ${g.sectionId}: ${g.message}`);
process.exit(1);
