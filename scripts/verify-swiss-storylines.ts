/**
 * verify-swiss-storylines — Swiss stage storyline derivation (PHA-5863).
 *
 * A hand-built 16-team stage with known results: the biggest seed-gap upset,
 * the 3-0s, the 0-3s, the eliminated favourites and the Cinderella come out
 * exactly as expected, and missing seeds or scores drop a beat rather than
 * inventing one.
 *
 * Run: node scripts/verify-swiss-storylines.ts
 */
import { deriveSwissStorylines, swissStageComplete } from "../src/lib/swiss-storylines-core.ts";
import type { RawStandingRow } from "../src/lib/swiss-results-core.ts";
import type { RawSwissRound, RawBracketMatch } from "../src/lib/swiss-bracket-core.ts";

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

const row = (name: string, seed: number | null, wins: number, losses: number): RawStandingRow => ({
  seed,
  name,
  matches: wins + losses,
  roundsWon: 0,
  roundsLost: 0,
  roundDiff: 0,
  wins,
  losses,
});
// Seeds 1..16 (world rank stand-ins). Advanced: A(1) 3-0, B(2) 3-1, C(5) 3-1, D(6) 3-2, E(7) 3-2, F(9) 3-2, G(13) 3-2, P(15) 3-0.
// Eliminated: H(3) 2-3, I(4) 0-3, J(8) 1-3, K(10) 2-3, L(11) 2-3, M(12) 1-3, N(14) 2-3, O(16) 0-3.
const ROWS: RawStandingRow[] = [
  row("Alpha", 1, 3, 0), row("Bravo", 2, 3, 1), row("Charlie", 5, 3, 1), row("Delta", 6, 3, 2),
  row("Echo", 7, 3, 2), row("Foxtrot", 9, 3, 2), row("Golf", 13, 3, 2), row("Papa", 15, 3, 0),
  row("Hotel", 3, 2, 3), row("India", 4, 0, 3), row("Juliett", 8, 1, 3), row("Kilo", 10, 2, 3),
  row("Lima", 11, 2, 3), row("Mike", 12, 1, 3), row("November", 14, 2, 3), row("Oscar", 16, 0, 3),
];
const match = (w: string, l: string, ws: number | null = 2, ls: number | null = 0, played = true): RawBracketMatch => ({
  matchId: null,
  team1: { name: w, hltvId: null, score: ws, winner: played },
  team2: { name: l, hltvId: null, score: ls, winner: false },
  bestOf: 3,
  played,
  startTimeMs: null,
});
const BRACKET: RawSwissRound[] = [
  { label: "0:0", kind: "contention", teams: [], matches: [match("Papa", "India", 1, 0), match("Golf", "Hotel", 1, 0), match("Alpha", "Oscar", 1, 0)] },
  // Gaps so far: Papa(15)>India(4) = 11, Golf(13)>Hotel(3) = 10. This one is the biggest:
  { label: "1:0", kind: "contention", teams: [], matches: [match("Papa", "Bravo", 2, 1)] }, // 15 over 2 = 13
  { label: "2:2", kind: "contention", teams: [], matches: [match("Nobody", "Alpha", 2, 0), match("Kilo", "Lima", 0, 0, false)] },
];

const s = deriveSwissStorylines(ROWS, BRACKET);
const of = (k: string) => s.filter((x) => x.kind === k);

console.log("\n— upset");
check("one upset, the biggest seed gap", of("upset").length === 1 && of("upset")[0].seedGap === 13);
check("Papa beat Bravo 2-1", of("upset")[0].teams.join(",") === "Papa,Bravo" && of("upset")[0].score === "2-1");
check("headline carries seeds and score", of("upset")[0].headline === "#15 Papa beat #2 Bravo 2-1, a 13-place seed gap.");
check("an unseeded team never makes an upset", !s.some((x) => x.teams.includes("Nobody")));

console.log("\n— records");
check("3-0s: Alpha and Papa", of("undefeated").map((x) => x.teams[0]).join(",") === "Alpha,Papa");
check("0-3s: India and Oscar", of("winless").map((x) => x.teams[0]).join(",") === "India,Oscar");

console.log("\n— favourites and the Cinderella");
check("favourites out: the top-4 seeds eliminated (Hotel #3, India #4)", of("favourite-out").map((x) => x.teams[0]).join(",") === "Hotel,India");
check("Cinderella: the worst-seeded advancer from the bottom half (Papa #15)", of("cinderella")[0]?.teams[0] === "Papa");

console.log("\n— degrades, never invents");
check("no rows → no storylines", deriveSwissStorylines([], BRACKET).length === 0);
const noSeeds = ROWS.map((r) => ({ ...r, seed: null }));
const ns = deriveSwissStorylines(noSeeds, BRACKET);
check("no seeds → no upset, favourite or Cinderella", !ns.some((x) => ["upset", "favourite-out", "cinderella"].includes(x.kind)));
check("no seeds → records still named", ns.filter((x) => x.kind === "undefeated").length === 2);
const noScore = deriveSwissStorylines(ROWS, [{ label: "0:0", kind: "contention", teams: [], matches: [match("Papa", "Bravo", null, null)] }]);
check("no published score → upset without a score", noScore.find((x) => x.kind === "upset")?.score === null);
check("no upset when every winner is the higher seed", deriveSwissStorylines(ROWS, [{ label: "0:0", kind: "contention", teams: [], matches: [match("Alpha", "Oscar")] }]).every((x) => x.kind !== "upset"));

console.log("\n— stage complete");
check("every team terminal → complete", swissStageComplete(ROWS));
check("a 2-2 team still playing → not complete", !swissStageComplete([...ROWS.slice(1), row("Alpha", 1, 2, 2)]));
check("no rows → not complete", !swissStageComplete([]));

console.log(`\nswiss-storylines: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
