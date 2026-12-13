/**
 * verify-wrapped-readiness — the empty-Wrapped guard (PHA-5863).
 *
 * Singapore 2026 reached its Grand Final with an empty Major Wrapped edition
 * and no Stage Wrapped decks. These fixtures prove the guard is red exactly
 * when that happens and green otherwise: a finished Swiss stage with no
 * authored deck, a Major in the playoffs with an empty (or missing) edition,
 * and quiet before either is due. Plus Cologne's real committed content at its
 * Grand Final is green.
 *
 * Run: node scripts/verify-wrapped-readiness.ts
 */
import {
  reachedPlayoffs,
  sectionsFromSchedule,
  wrappedReadinessGaps,
  type EditionCounts,
  type ReadinessSection,
} from "../src/lib/wrapped-readiness-core.ts";
import { getEventConfig, sectionsInPlayOrder } from "../src/lib/events-core.ts";
import { authoredStageMomentCount } from "../src/lib/stage-wrapped-content.ts";
import { playoffWrappedEditionFor } from "../src/lib/playoff-wrapped-core.ts";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass++;
    console.log("  PASS  " + name);
  } else {
    fail++;
    console.error("  FAIL  " + name);
  }
}

type Stage = "before" | "s1-over" | "s3-over" | "qf-live";
/** A Singapore-shaped Major (111-113 Swiss, 114-116 playoffs) at a point in its run. */
function major(at: Stage, authored: Partial<Record<number, number>> = {}): ReadinessSection[] {
  const order = ["before", "s1-over", "s3-over", "qf-live"];
  const k = order.indexOf(at);
  const sw = (id: number, name: string, overAt: number): ReadinessSection => ({
    sectionId: id,
    name,
    kind: "swiss",
    underway: k >= overAt,
    over: k >= overAt,
    authoredMoments: authored[id] ?? 0,
  });
  const po = (id: number, name: string): ReadinessSection => ({
    sectionId: id,
    name,
    kind: "playoff",
    underway: id === 114 && k >= 3,
    over: false,
    authoredMoments: 0,
  });
  return [sw(111, "Stage I", 1), sw(112, "Stage II", 2), sw(113, "Stage III", 2), po(114, "Quarterfinals"), po(115, "Semifinals"), po(116, "Grand Final")];
}
const FULL: EditionCounts = { photos: 5, moments: 6, teams: 8 };
const EMPTY: EditionCounts = { photos: 0, moments: 0, teams: 0 };
const gaps = (sections: ReadinessSection[], edition: EditionCounts | null) =>
  wrappedReadinessGaps({ eventName: "Test Major", sections, edition });
const codes = (g: ReturnType<typeof gaps>) => g.map((x) => `${x.code}:${x.sectionId}`).join(",");

console.log("\n— before anything is due: green");
check("nothing over, empty edition → no gaps", gaps(major("before"), EMPTY).length === 0);
check("no edition at all, before the playoffs → no gaps", gaps(major("before"), null).length === 0);

console.log("\n— a Swiss stage ends with no authored deck: red for that stage only");
check("Stage I over, unauthored → wrapped-stage-unauthored:111", codes(gaps(major("s1-over"), EMPTY)) === "wrapped-stage-unauthored:111");
check("Stage I over, authored → green", gaps(major("s1-over", { 111: 5 }), EMPTY).length === 0);
check("the edition is not due mid-Swiss", !gaps(major("s1-over"), EMPTY).some((g) => g.code === "wrapped-edition-empty"));

console.log("\n— the Major reaches the playoffs: the edition is due");
check("reachedPlayoffs false mid-Swiss", !reachedPlayoffs(major("s1-over")));
check("reachedPlayoffs true once Stage III is over", reachedPlayoffs(major("s3-over")));
const sgLike = gaps(major("s3-over"), EMPTY);
check(
  "Singapore's real state (no decks, empty edition) → three stage gaps + edition gap",
  codes(sgLike) === "wrapped-stage-unauthored:111,wrapped-stage-unauthored:112,wrapped-stage-unauthored:113,wrapped-edition-empty:114",
);
const editionGap = sgLike.find((g) => g.code === "wrapped-edition-empty");
check("names every empty part", editionGap?.missing?.join(",") === "photos,moments,teams");
check("no edition registered → missing 'edition'", gaps(major("s3-over", { 111: 1, 112: 1, 113: 1 }), null)[0]?.missing?.join(",") === "edition");
check(
  "photos only missing → names photos only",
  gaps(major("s3-over", { 111: 1, 112: 1, 113: 1 }), { ...FULL, photos: 0 })[0]?.missing?.join(",") === "photos",
);
check("all authored + full edition → green", gaps(major("s3-over", { 111: 4, 112: 4, 113: 4 }), FULL).length === 0);

console.log("\n— a playoff round underway is enough on its own");
const noSwissOver = major("qf-live", { 111: 1, 112: 1, 113: 1 }).map((s) => (s.kind === "swiss" ? { ...s, over: false } : s));
check("QF underway, Swiss flags stale → still reached the playoffs", reachedPlayoffs(noSwissOver));
check("… and an empty edition is red", gaps(noSwissOver, EMPTY).some((g) => g.code === "wrapped-edition-empty"));

console.log("\n— offline section state from the committed schedule");
const ordered = [
  { sectionId: 1, name: "Stage I", kind: "swiss" as const },
  { sectionId: 2, name: "Stage II", kind: "swiss" as const },
  { sectionId: 3, name: "Stage III", kind: "swiss" as const },
  { sectionId: 4, name: "Quarterfinals", kind: "playoff" as const },
];
const locks: Record<number, string> = { 1: "2027-06-01T10:00:00Z", 2: "2027-06-05T10:00:00Z", 4: "2027-06-15T10:00:00Z" };
const ends: Record<number, string> = { 1: "2027-06-04T23:59:59Z" };
const at = (iso: string) =>
  sectionsFromSchedule(ordered, (id) => locks[id] ?? null, (id) => ends[id] ?? null, () => 0, Date.parse(iso));
check("before the first lock nothing is underway", at("2027-05-31T00:00:00Z").every((s) => !s.underway && !s.over));
check("Stage I is over once its window ends", at("2027-06-05T00:00:00Z")[0].over);
check("an undated Stage III is over once the playoffs lock", at("2027-06-15T11:00:00Z")[2].over);
check("… and not before", !at("2027-06-14T00:00:00Z")[2].over);

console.log("\n— Cologne's committed content at its Grand Final is green");
const cologne = getEventConfig(26)!;
const cologneAt = Date.parse("2026-06-21T23:00:00Z");
const cologneSections = sectionsFromSchedule(
  sectionsInPlayOrder(cologne),
  (id) => cologne.lockSchedule[id] ?? null,
  (id) => cologne.matchWindows[id]?.end ?? null,
  (id) => authoredStageMomentCount(26, id),
  cologneAt,
);
const ce = playoffWrappedEditionFor(26)!;
const cologneGaps = wrappedReadinessGaps({
  eventName: cologne.name,
  sections: cologneSections,
  edition: { photos: Object.keys(ce.photos).length, moments: ce.moments.length, teams: ce.teams.length },
});
check("Cologne has reached its playoffs by then", reachedPlayoffs(cologneSections));
check(`Cologne is ready (gaps: ${codes(cologneGaps) || "none"})`, cologneGaps.length === 0);

console.log(`\nwrapped-readiness: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
