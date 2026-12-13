/**
 * verify-singapore-playoffs — the Singapore bracket end to end (PHA-5275).
 *
 * Every playoff path was hardcoded to Cologne's 108/109/110, so on Singapore's
 * 114/115/116 /picks showed three plain tabs, SF/GF picks were rejected, the
 * Steam bracket upload was a silent no-picks, the bracket sealed as three
 * units and Major Wrapped never launched (or would have shown Cologne). This
 * runs the committed Singapore layout with seeded QFs through the same pure
 * cores the pages and API routes use:
 *   1. the bracket picker mounts (rounds QF/SF/GF, seeded tree, field of 8),
 *   2. ONE ordered bracket upload covers all seven picks,
 *   3. the bracket seals as ONE unit,
 *   4. Major Wrapped builds with Singapore content and nothing from Cologne.
 *
 * Run: node --experimental-strip-types --import ./register-ts-resolve.mjs scripts/verify-singapore-playoffs.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Layout, Section } from "../src/lib/layout.ts";
import {
  buildPlayoffBracket,
  buildPlayoffPickTree,
  isPlayoffSection,
  playoffFieldTeams,
  playoffRoundsFor,
  resolveBracketPicks,
} from "../src/lib/playoff-bracket-core.ts";
import { isPlayoffSection as writeIsPlayoff, orderPicks, playoffSectionIdsForEvent, type UploadPick } from "../src/lib/write-core.ts";
import { playoffSealUnitFor, sealUnitFor, sectionsInUnit } from "../src/lib/pick-lock-core.ts";
import { derivePlayoffStorylines, isPlayoffWrapped } from "../src/lib/playoff-wrapped-derive.ts";
import { buildPlayoffWrappedDeck, COLOGNE_EDITION, playoffWrappedEditionFor, SINGAPORE_PLAYOFF_MOMENTS, SINGAPORE_PLAYOFF_TEAMS } from "../src/lib/playoff-wrapped-core.ts";
import { spotlightForPickid, authoredSpotlightPickids } from "../src/lib/playoff-spotlights.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const layout: Layout = (JSON.parse(readFileSync(join(ROOT, "src/fixtures/pgl-singapore-2026-layout.json"), "utf8")) as { result: Layout }).result;

let pass = 0, fail = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.error("  FAIL  " + name + (detail ? `  (${detail})` : "")); }
};

// Seed the QFs with the Stage III field (the eight Valve seeds in on the day).
const sections: Section[] = JSON.parse(JSON.stringify(layout.sections.filter((s) => isPlayoffSection(s.sectionid)))) as Section[];
const QF: Array<[number, number]> = [[106, 89], [85, 134], [81, 152], [139, 126]];
const qf = sections.find((s) => s.sectionid === 114)!;
QF.forEach(([a, b], i) => { qf.groups[i].teams = [{ pickid: a }, { pickid: b }] as Section["groups"][number]["teams"]; });

console.log("\n[1] bracket picker mounts on 114/115/116");
check("layout is Singapore's (event 27)", layout.event === 27);
check("the three playoff sections are 114/115/116", sections.map((s) => s.sectionid).join(",") === "114,115,116");
check("rounds derive QF114 → SF115 → GF116", playoffRoundsFor(27).map((r) => `${r.key}${r.sectionId}`).join(",") === "QF114,SF115,GF116");
check("write-core agrees on playoff sections", [114, 115, 116].every(writeIsPlayoff) && !writeIsPlayoff(113));
const tree = buildPlayoffPickTree(sections);
check("pick tree is 4 → 2 → 1", tree.rounds.map((r) => r.matches.length).join(",") === "4,2,1");
check("QF sides carry the seeded teams", tree.rounds[0].matches[0].top.seed === 106 && tree.rounds[0].matches[3].bottom.seed === 126);
check("Grand Final group is 290", tree.finalGroupId === 290);
const field = playoffFieldTeams(sections);
check("field is the eight seeded QF teams (SF/GF eligibility)", field.size === 8 && QF.flat().every((p) => field.has(p)));
// The viewer advances 106, 85, 81, 139 and so on to a champion.
const raw = { 284: 106, 285: 85, 286: 81, 287: 139, 288: 106, 289: 81, 290: 106 };
const resolved = resolveBracketPicks(tree, raw);
check("a full bracket of advanced picks resolves (no SF/GF rejected)", Object.keys(resolved.picks).length === 7 && resolved.championPickid === 106);
check("SF/GF picks are field teams the API accepts", [106, 81].every((p) => field.has(p)));

console.log("\n[2] one ordered bracket upload");
check("upload set is the event's three sections", JSON.stringify(playoffSectionIdsForEvent(27)) === "[114,115,116]");
const groupSection = new Map(sections.flatMap((s) => s.groups.map((g) => [g.groupid, s.sectionid] as const)));
const picks: UploadPick[] = Object.entries(raw)
  .map(([g, p]) => ({ sectionId: groupSection.get(Number(g))!, groupId: Number(g), slotIndex: 0, pickId: p, itemId: "1" }))
  .filter((p) => playoffSectionIdsForEvent(27).includes(p.sectionId))
  .reverse();
const ordered = orderPicks(picks);
check("all seven picks ride the one bracket call", ordered.length === 7);
check("ordered QF → SF → GF", ordered.map((p) => `${p.sectionId}/${p.groupId}`).join(" ") === "114/284 114/285 114/286 114/287 115/288 115/289 116/290");

console.log("\n[3] the bracket seals as one unit");
check("seal unit is the QF (114)", playoffSealUnitFor(27) === 114);
check("QF/SF/GF all collapse onto 114", [114, 115, 116].every((s) => sealUnitFor(s) === 114));
check("the unit covers the whole bracket", sectionsInUnit(114).join(",") === "114,115,116");
check("Stage III is still its own unit", sealUnitFor(113) === 113);

console.log("\n[4] Major Wrapped launches with Singapore content");
const winnerByGroup = new Map(Object.entries(raw).map(([g, p]) => [Number(g), p]));
// Downstream slots fill as the bracket plays out.
const sf = sections.find((s) => s.sectionid === 115)!;
sf.groups[0].teams = [{ pickid: 106 }, { pickid: 85 }] as Section["groups"][number]["teams"];
sf.groups[1].teams = [{ pickid: 81 }, { pickid: 139 }] as Section["groups"][number]["teams"];
const gf = sections.find((s) => s.sectionid === 116)!;
gf.groups[0].teams = [{ pickid: 106 }, { pickid: 81 }] as Section["groups"][number]["teams"];
const bracket = buildPlayoffBracket({ sections, winnerByGroup });
check("the bracket crowns a champion on 116", isPlayoffWrapped(bracket) && bracket.championPickid === 106);
const edition = playoffWrappedEditionFor(27);
check("Singapore has its own Wrapped edition", edition?.city === "SINGAPORE" && edition !== COLOGNE_EDITION);
const facts = derivePlayoffStorylines(bracket, { nameOf: (id) => `Team ${id}`, edition: edition! });
facts.fieldPickIds = [...field];
// Mirror the launcher (stage-wrapped-launch.ts): authored moments lead the deck.
if (edition!.moments.length > 0) facts.moments = edition!.moments;
const deck = buildPlayoffWrappedDeck(facts, null, { resolveTeamLogo: (id) => ({ tiers: [], name: `Team ${id}` }), majorLogoSrc: "/x.png" }, edition!);
// The year-end thank-you names Cologne on purpose (PHA-5862: "two Majors,
// Cologne to Singapore"); every other slide must still be free of Cologne's deck.
const text = JSON.stringify(deck.filter((s) => s.id !== "po-thanks"));
check("the deck builds", deck.length > 0 && deck.some((s) => s.id === "po-champion"));
check("champion slide is Singapore's", deck.find((s) => s.id === "po-champion")?.eyebrow === "CHAMPION OF SINGAPORE");
// Singapore's own stories name Cologne where it is true (Falcons won it, FalleN's
// 2016 title), so the leak check looks for Cologne's DECK: venue, photos, labels.
const leak = /Cathedral|LANXESS|\/wrapped\/major-|\/wrapped\/magixx|CHAMPION OF COLOGNE|COLOGNE MAJOR|"po-m-/;
check("no Cologne deck copy, venue or photos", !leak.test(text), text.match(leak)?.[0]);
check("no Cologne moments", !deck.some((s) => /^po-m-/.test(s.id)));
// PHA-5862: the eight are authored now (the real quarterfinalists, not this
// fixture's simulated field), each with a tag and a sourced tribute.
check("the real eight are authored, each with a card and a tribute", SINGAPORE_PLAYOFF_TEAMS.length === 8 && SINGAPORE_PLAYOFF_TEAMS.every((t) => deck.some((s) => s.id === `po-team-${t.pickId}` && !!s.body && s.eyebrow === t.tag)));
check("the authored eight are the eight with playoff storylines", JSON.stringify([...SINGAPORE_PLAYOFF_TEAMS.map((t) => t.pickId)].sort((a, b) => a - b)) === JSON.stringify([...authoredSpotlightPickids(27)].sort((a, b) => a - b)));
check("an edition with no authored teams still gets one card per seeded team", (() => {
  const plain = buildPlayoffWrappedDeck(facts, null, {}, { ...edition!, teams: [] });
  return QF.flat().every((p) => plain.some((s) => s.id === `po-team-${p}`));
})());
const momentIds = deck.filter((s) => s.id.startsWith("sg-m-")).map((s) => s.id);
check("moments span the whole Major (9 beats after Brandon's cut to 30 slides)", momentIds.length === 9 && momentIds.length === SINGAPORE_PLAYOFF_MOMENTS.length);
check("Grand Final beats come after the crowning, the rest before", (() => {
  const at = (id: string) => deck.findIndex((s) => s.id === id), champ = at("po-champion");
  return SINGAPORE_PLAYOFF_MOMENTS.every((m) => (m.afterChampion ? at(m.id) > champ : at(m.id) < champ));
})());
check("a historic-play slide carries a looping clip that ships", (() => {
  const v = deck.find((s) => s.video)?.video;
  return !!v && /\.mp4$/.test(v.src) && existsSync(join(ROOT, "public", v.src));
})());
check("no em dashes in Singapore's authored copy", !/—/.test(JSON.stringify([SINGAPORE_PLAYOFF_MOMENTS, SINGAPORE_PLAYOFF_TEAMS, edition!.stingerBody, edition!.nationsBody])));
check("stinger names the confirmed next Major", /Buenos Aires/.test(deck.find((s) => s.id === "po-stinger")?.body ?? "") && /May 31, 2027/.test(deck.find((s) => s.id === "po-stinger")?.body ?? ""));
check("finished deck is a big one (25+ slides)", deck.length >= 25, String(deck.length));
check("Cologne's deck is unchanged", JSON.stringify(buildPlayoffWrappedDeck(facts, null, {})).includes("CHAMPION OF COLOGNE"));

console.log("\n[4b] the year-end close: thanks, 2027, install + notifications (PHA-5862)");
const ids = deck.map((s) => s.id);
const mine = buildPlayoffWrappedDeck(facts, { bracketHits: 4, bracketResolved: 7, championPickId: 106 }, { resolveTeamLogo: (id) => ({ tiers: [], name: `Team ${id}` }) }, edition!);
const thanks = deck.find((s) => s.id === "po-thanks"), myThanks = mine.find((s) => s.id === "po-thanks");
check("thank-you covers the year and the Major", /year/i.test(thanks?.headline ?? "") && /Major/.test(thanks?.body ?? "") && /2026/.test(thanks?.body ?? ""));
check("thank-you is signed -phaTT", /phaTT/.test(thanks?.eyebrow ?? "") && /phaTT/.test(thanks?.body ?? ""));
check("signed-out thank-you nudges sign-in, signed-in does not", /sign in/i.test(thanks?.body ?? "") && !/sign in/i.test(myThanks?.body ?? ""));
const next = deck.find((s) => s.id === "po-next-year");
check("2027 slide is there and says 2027", next?.figure === "2027" && /next year/i.test(next?.headline ?? "") && /Hotline/.test(next?.figureCaption ?? ""));
check("2027 slide names no host city or date (nothing unconfirmed)", !/Buenos Aires|May|June|Jun /i.test(JSON.stringify(next)));
const install = deck.find((s) => s.id === "po-install");
check("install slide links the install guide", install?.cta?.href === "/pwa");
check("install slide links the alerts settings", install?.secondaryCta?.href === "/settings#alerts" && /notification/i.test(install?.secondaryCta?.label ?? ""));
check("install slide body asks for notifications", /notifications/i.test(install?.body ?? ""));
check("install QR file ships and encodes a real page", (() => {
  const src = install?.qr?.src ?? "";
  return /^\/wrapped\/.+\.svg$/.test(src) && existsSync(join(ROOT, "public", src)) && /hotline\.phatt\.vip\/pwa/.test(install?.qr?.caption ?? "");
})());
check("install and 2027 slides wait for the viewer", !next?.autoAdvanceMs && !install?.autoAdvanceMs);
check("order: thanks → 2027 → install → stinger → coin", (() => {
  const i = (id: string) => ids.indexOf(id);
  return i("po-thanks") >= 0 && i("po-thanks") < i("po-next-year") && i("po-next-year") < i("po-install") && i("po-install") < i("po-stinger") && i("po-stinger") < i("po-coin") && i("po-coin") === ids.length - 1;
})());
check("the product is Hotline everywhere, never phatt-picks", !/phatt[- ]picks/i.test(JSON.stringify(deck)));
const cologne = buildPlayoffWrappedDeck(facts, null, {});
check("Cologne's deck gains none of these slides", !cologne.some((s) => s.id === "po-next-year" || s.id === "po-install") && cologne.find((s) => s.id === "po-thanks")?.headline === "Thank you for being here.");

console.log("\n[5] spotlights are Singapore's, not Cologne's");
// PHA-5782: Singapore's eight are authored; FURIA (85) exists at both Majors,
// so the two stories must be different objects with different seed lines.
const sgFuria = spotlightForPickid(27, 85), cgFuria = spotlightForPickid(26, 85);
check("Singapore's FURIA (85) is its own story, not Cologne's", !!sgFuria && !!cgFuria && sgFuria !== cgFuria && sgFuria.narrative.seedLine !== cgFuria.narrative.seedLine);
check("no Singapore story mentions Cologne as the current event", authoredSpotlightPickids(27).every((p) => !/Advanced .* from Stage 3 · B8/.test(spotlightForPickid(27, p)!.narrative.seedLine)));

console.log(`\nverify-singapore-playoffs: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
