/**
 * PHA-5647 — swap-safe stage writes + mirror keeps unsynced local picks.
 * Offline: a fake Steam that, like Valve, answers HTTP 500 when a write would
 * put a team that is already in another slot of the same group.
 *
 * Run: node --experimental-strip-types scripts/verify-swap-conflict.ts
 */
import {
  buildSteamStateMap,
  orderPicks,
  partitionBySteamState,
  planStageWrites,
  runWritePlan,
  type SpareTeam,
  type UploadPick,
} from "../src/lib/write-core.ts";
import { holdBackUnsynced, slotKey } from "../src/lib/pick-lock-core.ts";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
}

const SECTION = 103, GROUP = 9; // a Swiss stage: one group, 10 slots, 16 teams
const TEAMS = Array.from({ length: 16 }, (_, i) => 100 + i);
const SPARES: Map<number, SpareTeam[]> = new Map([[GROUP, TEAMS.map((t) => ({ pickId: t, itemId: String(9000 + t) }))]]);

class FakeSteam {
  slots = new Map<number, number>();
  calls = 0;
  constructor(initial: number[]) { initial.forEach((t, i) => this.slots.set(i, t)); }
  raw() { return [...this.slots].map(([index, pick]) => ({ index, groupid: GROUP, pick })); }
  async upload(p: UploadPick) {
    this.calls++;
    for (const [s, t] of this.slots) if (t === p.pickId && s !== p.slotIndex) return { ok: false, status: 500 };
    this.slots.set(p.slotIndex, p.pickId);
    return { ok: true, status: 200 };
  }
}

const pick = (slot: number, team: number): UploadPick =>
  ({ sectionId: SECTION, groupId: GROUP, slotIndex: slot, pickId: team, itemId: String(9000 + team) });

/** What the old code did: changed picks, in slot order, each sent blindly. */
async function oldWrite(steam: FakeSteam, target: number[]) {
  const state = buildSteamStateMap(steam.raw());
  const { toUpload } = partitionBySteamState(orderPicks(target.map((t, i) => pick(i, t))), state);
  for (const p of toUpload) await steam.upload(p);
}
async function newWrite(steam: FakeSteam, target: number[]) {
  const state = buildSteamStateMap(steam.raw());
  const { toUpload } = partitionBySteamState(orderPicks(target.map((t, i) => pick(i, t))), state);
  const steps = planStageWrites(toUpload, state, SPARES);
  const outcomes = await runWritePlan(steps, state, (p) => steam.upload(p));
  return { steps, outcomes };
}
const same = (steam: FakeSteam, target: number[]) => target.every((t, i) => steam.slots.get(i) === t);

const initial = TEAMS.slice(0, 10); // 0 = 3:0, 1 = 3:0, 2..7 = 3:1/3:2, 8..9 = 0:3

for (const [name, target] of [
  ["2-way swap 3:0 ⇄ 3:1/3:2 (the 03:24 case)", (() => { const t = [...initial]; [t[0], t[2]] = [t[2], t[0]]; return t; })()],
  ["3-way rotation", (() => { const t = [...initial]; [t[0], t[2], t[8]] = [t[2], t[8], t[0]]; return t; })()],
  ["two disjoint swaps + a fresh team", (() => { const t = [...initial]; [t[0], t[1]] = [t[1], t[0]]; [t[3], t[4]] = [t[4], t[3]]; t[9] = 115; return t; })()],
  ["chain: new team in, old one shifts slots", (() => { const t = [...initial]; t[0] = t[1]; t[1] = 114; return t; })()],
] as [string, number[]][]) {
  const oldSteam = new FakeSteam(initial);
  await oldWrite(oldSteam, target);
  check(`${name}: old code fails on fake Steam`, !same(oldSteam, target));

  const steam = new FakeSteam(initial);
  const { steps, outcomes } = await newWrite(steam, target);
  const allOk = outcomes.every((o) => o.sent && o.result.ok);
  check(`${name}: new plan lands every pick`, same(steam, target) && allOk,
    `${steps.length} calls, ${steps.filter((s) => s.park).length} park`);
  const usedTeams = new Set(steam.slots.values());
  check(`${name}: no spare left behind`, usedTeams.size === 10 && [...usedTeams].every((t) => target.includes(t)));
}

// Non-conflicting writes go before any park.
{
  const target = [...initial]; [target[0], target[2]] = [target[2], target[0]]; target[9] = 115;
  const state = buildSteamStateMap(new FakeSteam(initial).raw());
  const { toUpload } = partitionBySteamState(target.map((t, i) => pick(i, t)), state);
  const steps = planStageWrites(toUpload, state, SPARES);
  check("independent write is sent before the swap's park", steps[0].pick.slotIndex === 9 && !steps[0].park);
}

// A failed park: the dependent writes are NOT sent, reported as conflicts.
{
  const target = [...initial]; [target[0], target[2]] = [target[2], target[0]];
  const steam = new FakeSteam(initial);
  const state = buildSteamStateMap(steam.raw());
  const { toUpload } = partitionBySteamState(target.map((t, i) => pick(i, t)), state);
  const steps = planStageWrites(toUpload, state, SPARES);
  let n = 0;
  const outcomes = await runWritePlan(steps, state, async (p) => (n++ === 0 ? { ok: false, status: 503 } : steam.upload(p)));
  const unsent = outcomes.filter((o) => !o.sent).length;
  check("failed park → dependent write not sent, flagged conflict", n === 1 && unsent === 2, `sent ${n}, conflicts ${unsent}`);
}

// No spare available → never send a known-colliding write.
{
  const target = [...initial]; [target[0], target[2]] = [target[2], target[0]];
  const steam = new FakeSteam(initial);
  const state = buildSteamStateMap(steam.raw());
  const { toUpload } = partitionBySteamState(target.map((t, i) => pick(i, t)), state);
  const outcomes = await runWritePlan(planStageWrites(toUpload, state, new Map()), state, (p) => steam.upload(p));
  check("no spare → 0 calls, 2 conflicts (no 500 retry storm)", steam.calls === 0 && outcomes.every((o) => !o.sent));
}

// Page load while a swap is unsynced: mirror must keep the local picks.
{
  const steamPreds = initial.map((t, i) => ({ sectionId: SECTION, groupId: GROUP, slotIndex: i, pickId: t }));
  const unsynced = new Map([[slotKey(SECTION, GROUP, 0), initial[2]], [slotKey(SECTION, GROUP, 2), initial[0]]]);
  const { mirror, heldBack } = holdBackUnsynced(steamPreds, unsynced);
  check("mirror holds back Steam picks over unsynced local ones", heldBack.length === 2 &&
    !mirror.some((p) => p.slotIndex === 0 || p.slotIndex === 2) && mirror.length === 8);
  const agree = holdBackUnsynced(steamPreds, new Map([[slotKey(SECTION, GROUP, 0), initial[0]]]));
  check("mirror still applies a Steam pick that matches the local one", agree.heldBack.length === 0);
}

// Playoff groups: same team in different groups is not a conflict.
{
  const qf = { ...pick(0, 101), sectionId: 108, groupId: 274 };
  const sf = { ...pick(0, 101), sectionId: 109, groupId: 278 };
  const steps = planStageWrites([qf, sf], new Map(), new Map());
  check("playoff: a favorite across QF/SF groups plans straight through", steps.length === 2 && steps.every((s) => !s.park));
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nverify-swap-conflict: all checks passed");
