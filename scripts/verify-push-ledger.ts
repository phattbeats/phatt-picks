/**
 * verify-push-ledger — offline proof for the durable push ledger (PHA-5858).
 *
 * Singapore's "Stage III is done" went out on each of three Hotline restarts
 * because the scheduled push senders remembered "already sent" in process RAM.
 * This proves:
 *   1. the claim keys are distinct per kind / event / stage / id;
 *   2. the first-sight recency rule: fresh moments push, old or unplaced ones don't;
 *   3. no scheduled push sender keeps an in-process "fired" set any more, and each
 *      claims through the shared ledger before it fans out.
 *
 * The restart test against a copy of the production DB lives outside the repo
 * (it needs real data); see the PHA-5858 report.
 *
 * Run: node scripts/verify-push-ledger.ts
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PUSH_RECENCY_MS,
  announcementPushKey,
  autopilotAlertKey,
  coinPushKey,
  litUpPushKey,
  freshEnoughToPush,
  prelockPushKey,
  recapPushKey,
  stageEndPushKey,
} from "../src/lib/push-ledger-core.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let pass = 0, fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.error("  FAIL  " + name); }
}

console.log("\npush-ledger - PHA-5858\n");

const keys = [
  stageEndPushKey(27, 113), stageEndPushKey(27, 112), stageEndPushKey(26, 113),
  recapPushKey(27, 113), announcementPushKey("teams-locked-singapore"), coinPushKey(27),
  prelockPushKey(27, 114, 1), prelockPushKey(27, 114, 2),
  autopilotAlertKey(27, "results-stale:114"), autopilotAlertKey(27, "results-stale:115"), litUpPushKey(27, 113),
];
check("keys are distinct across kind, event, stage and id", new Set(keys).size === keys.length);
check("stage-end key shape", stageEndPushKey(27, 113) === "stage-end-push:27:113");
check("keys never collide with fantasy's prefix", keys.every((k) => !k.startsWith("fantasy-push:")));

const NOW = Date.parse("2026-12-13T18:00:00Z");
check("a moment that just happened pushes", freshEnoughToPush(NOW - 5 * 60_000, NOW));
check("Stage III (finished Dec 6) on a Dec 13 first claim does not push",
  !freshEnoughToPush(Date.parse("2026-12-06T15:17:01Z"), NOW));
check("unknown time never pushes", !freshEnoughToPush(null, NOW) && !freshEnoughToPush(Number.NaN, NOW));
check("the window edge is inclusive", freshEnoughToPush(NOW - PUSH_RECENCY_MS, NOW) && !freshEnoughToPush(NOW - PUSH_RECENCY_MS - 1, NOW));
check("a custom window (coin's 7 days) is honoured",
  freshEnoughToPush(NOW - 6 * 86_400_000, NOW, 7 * 86_400_000) && !freshEnoughToPush(NOW - 8 * 86_400_000, NOW, 7 * 86_400_000));

const senders: Array<[string, RegExp]> = [
  ["src/lib/stage-end-pushes.ts", /claimOnce\(stageEndPushKey\(/],
  ["src/lib/recap-pushes.ts", /claimOnce\(recapPushKey\(/],
  ["src/lib/announcement-pushes.ts", /claimOnce\(announcementPushKey\(/],
  ["src/lib/coin-earned-pushes.ts", /claimOnce\(coinPushKey\(/],
  ["src/lib/prelock-reminders.ts", /claimOnce\(prelockPushKey\(/],
  ["src/lib/fantasy-pushes.ts", /claimOnce\(fantasyPushKey\(/],
];
for (const [file, claim] of senders) {
  const src = read(file);
  check(`${file}: claims through the shared ledger`, claim.test(src) && /from "@\/lib\/push-ledger"/.test(src));
  check(`${file}: no in-process "already sent" set`, !/const fired\b/.test(src) && !/new Set<(number|string)>\(\)/.test(src.replace(/\/\/.*$/gm, "")));
}
{
  // PHA-5863: the autopilot's owner alerts and lit-up notices go through the same ledger.
  const src = read("src/lib/autopilot.ts");
  check("autopilot: alerts claim a durable 12h slot before pushing", /claimEvery\(autopilotAlertKey\(/.test(src));
  check("autopilot: lit-up notices claim once", /claimOnce\(litUpPushKey\(/.test(src));
}
const ledger = read("src/lib/push-ledger.ts");
check("the claim is a single INSERT OR IGNORE (first caller wins, errors mean don't send)",
  /INSERT OR IGNORE INTO "SourceState"/.test(ledger) && /return inserted > 0/.test(ledger) && /catch \{\s*return false;/.test(ledger));

check("claimEvery bumps only a row older than the cutoff, else loses on the unique create",
  /updateMany\(\{\s*where: \{ source: key, lastCallAt: \{ lte:/.test(ledger) && /sourceState\.create/.test(ledger));

console.log(`\nverify-push-ledger: ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
