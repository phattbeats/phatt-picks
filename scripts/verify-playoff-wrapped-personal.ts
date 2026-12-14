/**
 * verify-playoff-wrapped-personal — the viewer's own beats in the Major Wrapped
 * (PHA-5862: "your best call", overall placement, fantasy recap).
 *
 * Offline: pins the pure helpers (best call across the whole Major, the fantasy
 * recap) and the slides the deck builder draws from them.
 *
 * Run: npx tsx scripts/verify-playoff-wrapped-personal.ts
 */
import type { Section } from "../src/lib/layout.ts";
import { buildBucketConsensus } from "../src/lib/consensus-core.ts";
import { fantasyRecap, majorBestCall, resolvedSlotCount, swissBucketTag } from "../src/lib/playoff-wrapped-personal-core.ts";
import {
  buildPlayoffWrappedDeck,
  SINGAPORE_EDITION,
  type PlayoffWrappedAssets,
  type PlayoffWrappedFacts,
  type PlayoffWrappedPersonal,
} from "../src/lib/playoff-wrapped-core.ts";

let pass = 0, fail = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.error("  FAIL  " + name + (detail ? `  (${detail})` : "")); }
};

// ---- A tiny Major: one Swiss stage (111, 10 slots) and one bracket match (116). ----
const slots = (n: number) => Array.from({ length: n }, (_, index) => ({ index }));
const sections = [
  { sectionid: 111, name: "Stage I | 1", groups: [{ groupid: 1, name: "Stage I", points_per_pick: 1, picks: slots(10), teams: [] }] },
  { sectionid: 116, name: "Grand Final | 6", groups: [{ groupid: 9, name: "Final", points_per_pick: 8, picks: slots(1), teams: [] }] },
] as unknown as Section[];
// Outcomes: 3:0 = teams 1,2 · advancing = 3..8 · 0:3 = 9,10 · champion = 85.
const outcomes = {
  111: { 1: { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10 } },
  116: { 9: { 0: 85 } },
};
type Row = { playerId: string; sectionId: number; groupId: number; slotIndex: number; pickId: number };
const row = (playerId: string, sectionId: number, groupId: number, slotIndex: number, pickId: number): Row => ({ playerId, sectionId, groupId, slotIndex, pickId });
// me: team 2 as a 3:0 (placed in the OTHER 3:0 slot: bucket grain must still count it),
// team 3 advancing, and the champion. Four others: everyone has team 3 advancing,
// two have the champion, nobody else has team 2 at 3:0.
const field: Row[] = [
  row("me", 111, 1, 0, 2), row("me", 111, 1, 2, 3), row("me", 111, 1, 8, 44), row("me", 116, 9, 0, 85),
  ...["a", "b", "c", "d"].flatMap((p, i) => [
    row(p, 111, 1, 0, 50 + i), row(p, 111, 1, 4, 3), row(p, 116, 9, 0, i < 2 ? 85 : 12),
  ]),
];
const pickMapOf = (id: string) => {
  const m: Record<number, Record<number, Record<number, number>>> = {};
  for (const r of field) if (r.playerId === id) ((m[r.sectionId] ??= {})[r.groupId] ??= {})[r.slotIndex] = r.pickId;
  return m;
};
const NAMES: Record<number, string> = { 2: "FlyQuest", 3: "G2", 85: "FURIA", 12: "NAVI" };
const consensus = buildBucketConsensus(field);
const bestOf = (id: string) => majorBestCall({
  sections, picks: pickMapOf(id), outcomes, consensus,
  teamName: (p) => NAMES[p] ?? null,
  stageLabel: (s) => (s.sectionid === 116 ? "the Grand Final" : s.name.split(" | ")[0]),
});

console.log("\npersonal - best call across the whole Major");
const best = bestOf("me");
check("best call is the lone 3:0 read, not the popular ones", best?.pickId === 2, JSON.stringify(best));
check("best call counts by bucket (1 of 5), not by exact slot", best?.count === 1 && best?.total === 5 && best?.pct === 20);
check("best call carries its Swiss tag and stage", best?.tag === "3:0" && best?.stageLabel === "Stage I");
check("a wrong pick is never a best call", bestOf("me")?.pickId !== 44);
const bracketOnly = bestOf("a");
check("a bracket call can be the best call, with no Swiss tag", bracketOnly?.pickId === 85 && bracketOnly?.tag === null && bracketOnly?.stageLabel === "the Grand Final", JSON.stringify(bracketOnly));
check("no correct calls → no best call", bestOf("c")?.pickId === 3 && majorBestCall({ sections, picks: {}, outcomes, consensus, teamName: () => null, stageLabel: () => "" }) === null);
check("resolved slot count covers Swiss + bracket", resolvedSlotCount(sections, outcomes) === 11);
check("Swiss tag is null for a bracket slot", swissBucketTag(116, 1, 0) === null && swissBucketTag(111, 10, 9) === "0:3");

console.log("\npersonal - fantasy recap");
const stages = [{ id: 111, name: "Stage I" }, { id: 112, name: "Stage II" }, { id: 114, name: "Playoffs" }];
const overall = [
  { managerId: "a", total: 900, rank: 1, byStage: { 111: 400, 112: 300, 114: 200 } },
  { managerId: "me", total: 700, rank: 2, byStage: { 111: 250, 114: 450 } },
  { managerId: "b", total: 100, rank: 3, byStage: { 111: 100 } },
];
const recap = fantasyRecap({
  selfId: "me", overall, stages,
  byStage: new Map([[111, [{ managerId: "a", total: 400, rank: 1 }, { managerId: "me", total: 250, rank: 2 }]], [114, [{ managerId: "me", total: 450, rank: 1 }, { managerId: "a", total: 200, rank: 2 }]]]),
  scored: new Map([
    ["me:111", { score: { players: [{ playerId: 7, total: 120, captain: true }, { playerId: 8, total: 60, captain: false }] } }],
    ["me:114", { score: { players: [{ playerId: 9, total: 310, captain: false }, { playerId: 7, total: 90, captain: true }] } }],
  ]),
  playerInfo: (_s, id) => ({ 7: { name: "jks", teamPickId: 132 }, 8: { name: "b1t", teamPickId: 12 }, 9: { name: "molodoy", teamPickId: 85 } } as Record<number, { name: string; teamPickId: number }>)[id] ?? null,
  teamName: "Clutch or Kick",
});
check("recap carries overall rank, points and field", recap?.rank === 2 && recap?.points === 700 && recap?.managers === 3);
check("recap counts stages entered of total", recap?.stagesEntered === 2 && recap?.stagesTotal === 3);
check("best stage is the highest-scoring one, with its stage rank", recap?.bestStage?.name === "Playoffs" && recap?.bestStage?.points === 450 && recap?.bestStage?.rank === 1);
check("top scorer is the best single-stage player", recap?.star?.name === "molodoy" && recap?.star?.points === 310 && recap?.star?.captain === false && recap?.star?.stageName === "Playoffs");
check("a player who never set a lineup gets no recap", fantasyRecap({ selfId: "zz", overall, stages, byStage: new Map(), scored: new Map(), playerInfo: () => null }) === null);

console.log("\npersonal - the slides");
const assets: PlayoffWrappedAssets = { resolveTeamLogo: (id) => ({ tiers: [], name: NAMES[id] ?? `Team ${id}` }) };
const facts: PlayoffWrappedFacts = { championPickId: 85, championName: "FURIA", runnerUpPickId: 12, finalScore: "3-1", totalMatches: 7, decidedMatches: 7, moments: SINGAPORE_EDITION.moments };
const personal: PlayoffWrappedPersonal = {
  displayName: "Casey", avatar: { src: null, label: "Casey" },
  hasPicks: true,
  major: { points: 61, correct: 22, resolved: 37 },
  bracketHits: 5, bracketResolved: 7,
  championPickId: 85, rankAfter: 3, fieldSize: 41,
  bestCall: best, fantasy: recap,
};
const deck = buildPlayoffWrappedDeck(facts, personal, assets, SINGAPORE_EDITION);
const ids = deck.map((s) => s.id);
const slide = (id: string) => deck.find((s) => s.id === id);
check("personal block order: Major, best call, champion, placement, fantasy",
  ["po-your-major", "po-best-call", "po-your-champion", "po-rank", "po-fantasy"].every((id, i, a) => ids.includes(id) && (i === 0 || ids.indexOf(a[i - 1]) < ids.indexOf(id))), ids.join(","));
check("personal block sits after the team slides and before the thank-you",
  ids.indexOf("po-your-major") > ids.indexOf(`po-team-${SINGAPORE_EDITION.teams[7].pickId}`) && ids.indexOf("po-fantasy") < ids.indexOf("po-thanks"));
check("Major slide shows points and calls landed", slide("po-your-major")?.figure === "61" && /22 of 37/.test(slide("po-your-major")?.body ?? ""));
check("Major slide folds in the bracket ratio (no separate bracket slide)", /5 of 7/.test(slide("po-your-major")?.body ?? "") && !ids.includes("po-your-bracket"));
check("best-call slide names the team, tag and share", slide("po-best-call")?.headline === "FlyQuest (3:0)" && slide("po-best-call")?.figure === "20%");
check("best-call slide says nobody else made it", /Nobody else out of 5 players/.test(slide("po-best-call")?.body ?? ""), slide("po-best-call")?.body);
check("placement slide reads #3 of 41", slide("po-rank")?.figure === "#3" && /of 41 players/.test(slide("po-rank")?.figureCaption ?? ""));
check("fantasy slide shows rank, team name and top scorer", slide("po-fantasy")?.figure === "#2" && slide("po-fantasy")?.headline === "Clutch or Kick" && /molodoy, 310 points/.test(slide("po-fantasy")?.body ?? ""));
check("signed-in thank-you does not say 'sign in'", !/sign in/i.test(slide("po-thanks")?.body ?? ""));
check("deck still ends thank-you → 2027 → install → stinger → coin",
  ids.slice(-5).join(",") === "po-thanks,po-next-year,po-install,po-stinger,po-coin", ids.slice(-5).join(","));

const noPicks = buildPlayoffWrappedDeck(facts, { displayName: "Sam", bracketHits: 0, bracketResolved: 0, championPickId: null, hasPicks: false, fantasy: recap }, assets, SINGAPORE_EDITION);
const npIds = noPicks.map((s) => s.id);
check("signed in with no picks: no score, best-call or placement slides", !npIds.some((id) => ["po-your-major", "po-your-bracket", "po-best-call", "po-your-champion", "po-rank"].includes(id)));
check("signed in with no picks still gets their fantasy recap", npIds.includes("po-fantasy"));
check("signed in with no picks is not told to sign in", !/sign in/i.test(noPicks.find((s) => s.id === "po-thanks")?.body ?? ""));
const noFantasy = buildPlayoffWrappedDeck(facts, { ...personal, fantasy: null, bestCall: null }, assets, SINGAPORE_EDITION).map((s) => s.id);
check("no lineup → no fantasy slide; no right call → no best-call slide", !noFantasy.includes("po-fantasy") && !noFantasy.includes("po-best-call"));
check("signed-out deck has no personal slides", !buildPlayoffWrappedDeck(facts, null, assets, SINGAPORE_EDITION).some((s) => /^po-(your|best|rank|fantasy)/.test(s.id)));

console.log(`\nverify-playoff-wrapped-personal: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
