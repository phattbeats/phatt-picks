/**
 * verify-shadowban — offline proof for PHA-5779.
 *
 * The rule: the population = everyone not shadowbanned, plus the viewer.
 *   1. No viewer (background jobs, signed-out) → clean population only.
 *   2. A normal viewer never sees a shadowbanned player.
 *   3. A shadowbanned viewer sees everyone AND themselves.
 *   4. Reaction filter hides banned senders except the viewer's own stamps,
 *      and is a no-op (empty object) when nobody is banned.
 *   5. The Prisma where-fragments have the exact shape the queries rely on.
 *
 * Run: node scripts/verify-shadowban.ts
 */

import {
  canSee,
  filterVisible,
  visiblePlayers,
  byVisiblePlayer,
  visibleSenders,
} from "../src/lib/shadowban-core.ts";

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const at = new Date("2026-12-07T00:00:00Z");
const field = [
  { id: "a", shadowbannedAt: null },
  { id: "b", shadowbannedAt: null },
  { id: "k", shadowbannedAt: at },
];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join(",");

check("1. no viewer → clean population", ids(filterVisible(field)) === "a,b", ids(filterVisible(field)));
check("1. signed-out (null) → clean population", ids(filterVisible(field, null)) === "a,b");
check("2. normal viewer never sees the banned player", ids(filterVisible(field, "a")) === "a,b");
check("2. canSee(banned, other) is false", canSee(field[2], "a") === false);
check("3. banned viewer sees everyone and themselves", ids(filterVisible(field, "k")) === "a,b,k");
check("3. canSee(banned, self) is true", canSee(field[2], "k") === true);

check("4. banned sender hidden from others", eq(visibleSenders(["k"], "a"), { senderId: { notIn: ["k"] } }));
check("4. banned sender sees their own stamps", eq(visibleSenders(["k"], "k"), {}));
check("4. nobody banned → no filter", eq(visibleSenders([], "a"), {}));

check("5. visiblePlayers() shape", eq(visiblePlayers(), { shadowbannedAt: null }));
check(
  "5. visiblePlayers(viewer) shape",
  eq(visiblePlayers("k"), { OR: [{ shadowbannedAt: null }, { id: "k" }] }),
);
check("5. byVisiblePlayer wraps the relation", eq(byVisiblePlayer(), { player: { shadowbannedAt: null } }));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nverify-shadowban: all checks passed");
