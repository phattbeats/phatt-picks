/**
 * PHA-5798 — Valve 412 on dependent playoff picks is a bracket conflict, not an
 * outage. Offline replay of the live Singapore case (event 27): Steam already
 * held 145 winning QF 285 AND advancing in SF 288; the player switched to
 * FURIA (12) for both. Five picks match Steam, the two FURIA picks 412.
 *
 * Run: node --experimental-strip-types scripts/verify-bracket-conflict.ts
 */
import {
  buildSteamStateMap,
  countBracketConflicts,
  orderPicks,
  partitionBySteamState,
  planStageWrites,
  runWritePlan,
  RETRYABLE_UPLOAD_STATUSES,
  type UploadPick,
} from "../src/lib/write-core.ts";
import { describeWriteResult } from "../src/lib/lockin-status-core.ts";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}

// Bracket: QF 284,285 → SF 288; QF 286,287 → SF 289; SF 288,289 → GF 290.
const SECTION: Record<number, number> = { 284: 114, 285: 114, 286: 114, 287: 114, 288: 115, 289: 115, 290: 116 };
const FEEDS: Record<number, [number, number]> = { 288: [284, 285], 289: [286, 287], 290: [288, 289] };
const DOWNSTREAM: Record<number, number> = { 284: 288, 285: 288, 286: 289, 287: 289, 288: 290, 289: 290 };

/** Fake Valve that enforces bracket preconditions with 412, like the live API. */
class FakeValveBracket {
  picks = new Map<number, number>();
  calls: UploadPick[] = [];
  constructor(initial: Record<number, number>) {
    for (const [g, t] of Object.entries(initial)) this.picks.set(Number(g), t);
  }
  raw() { return [...this.picks].map(([groupid, pick]) => ({ groupid, index: 0, pick })); }
  async upload(p: UploadPick) {
    this.calls.push(p);
    const feeds = FEEDS[p.groupId];
    // Upstream: the team must win one of this match's feeder matches on Steam.
    if (feeds && !feeds.some((f) => this.picks.get(f) === p.pickId)) return { ok: false, status: 412 };
    // Downstream: the old winner can't be replaced while a later round still advances it.
    const old = this.picks.get(p.groupId);
    const down = DOWNSTREAM[p.groupId];
    if (old !== undefined && old !== p.pickId && down !== undefined && this.picks.get(down) === old) {
      return { ok: false, status: 412 };
    }
    this.picks.set(p.groupId, p.pickId);
    return { ok: true, status: 200 };
  }
}

const pick = (groupId: number, team: number): UploadPick =>
  ({ sectionId: SECTION[groupId], groupId, slotIndex: 0, pickId: team, itemId: String(9000 + team) });

const STEAM = { 284: 59, 285: 145, 286: 89, 287: 85, 288: 145, 289: 85, 290: 85 };
const LOCAL = { 284: 59, 285: 12, 286: 89, 287: 85, 288: 12, 289: 85, 290: 85 };

const valve = new FakeValveBracket(STEAM);
const local = orderPicks(Object.entries(LOCAL).map(([g, t]) => pick(Number(g), t)));
const before = { ...Object.fromEntries(valve.picks) };
const state = buildSteamStateMap(valve.raw());
const { toUpload, alreadySynced } = partitionBySteamState(local, state);
check("five picks already match Steam", alreadySynced.length === 5, `${alreadySynced.length}`);
check("two FURIA picks need upload", toUpload.length === 2, toUpload.map((p) => `${p.groupId}:${p.pickId}`).join(","));

const outcomes = await runWritePlan(planStageWrites(toUpload, state, new Map()), state, (p) => valve.upload(p));
const rejected = countBracketConflicts(outcomes);
check("both FURIA picks rejected with 412", rejected === 2, `${rejected}`);
check("each rejected pick sent exactly once (no auto-repeat)", valve.calls.length === 2, `${valve.calls.length} calls`);
check("412 is not an in-call retryable status", !RETRYABLE_UPLOAD_STATUSES.has(412));
check("a rejected write leaves Steam unchanged",
  [...valve.picks].every(([g, t]) => before[g] === t));

// The result picks-write returns for this case, and the pill it produces.
const ui = describeWriteResult(
  { ok: false, synced: alreadySynced.length, degraded: true, bracketConflict: true, rejected, status: 412 },
  false, false,
);
check("pill keeps the synced count", ui.pill.startsWith("5 synced · "), ui.pill);
check("pill names the bracket conflict", /bracket conflict/i.test(ui.pill), ui.pill);
check("pill says local picks are saved", /saved here/i.test(ui.pill), ui.pill);
check("pill does not say Steam is unavailable", !/unavailable/i.test(ui.pill), ui.pill);
check("pill does not invite a blind retry", !/retry/i.test(ui.pill), ui.pill);

// A genuine outage still reads as unavailable.
const outage = describeWriteResult({ ok: false, synced: 0, degraded: true, status: 503 }, false, false);
check("503 still reads Steam unavailable", /Steam unavailable/.test(outage.pill), outage.pill);

// The documented manual path (docs/GOTCHAS.md): downstream park → QF → SF.
const fix = new FakeValveBracket(STEAM);
const steps = [pick(288, 59), pick(285, 12), pick(288, 12)];
const res = [];
for (const s of steps) res.push(await fix.upload(s));
check("park-downstream order lands every write", res.every((r) => r.ok), res.map((r) => r.status).join(","));
check("Steam then matches local", Object.entries(LOCAL).every(([g, t]) => fix.picks.get(Number(g)) === t));

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
