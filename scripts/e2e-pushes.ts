/**
 * e2e-pushes — run every scheduled push sender for real against a COPY of the
 * Hotline database, with the Web Push transport captured (PHA-5858).
 *
 *   cp /srv/games/data/hotline/phatt-picks.db* /tmp/e2e/      # a copy, never the live file
 *   DATABASE_URL=file:/tmp/e2e/phatt-picks.db \
 *     node --experimental-transform-types --import ./scripts/register-ts-resolve.mjs --no-warnings \
 *     scripts/e2e-pushes.ts [--prepare] [--rewind <iso>] [--now <iso>] [--add-gf <iso>] ...
 *
 *   --prepare   scrub the copy: delete EVERY real push subscription, then give five
 *               test players a fake subscription and a known preference set:
 *                 on      all pushes on            default  stored prefs cleared
 *                 off     all pushes off           nosub    all on, no subscription
 *                 banned  all on, shadowbanned
 *   --rewind T  make the copy look like it did at T: drop stage outcomes resolved
 *               after T and push-ledger claims made after T (fantasy match data is NOT
 *               rewound, so fantasy "final" pushes for later stages show up as artifacts)
 *   --add-gf T  resolve the Grand Final at T (mints the coin)
 *   --unpick S  remove the subscribed test players' picks for section S (pre-lock reminder recipients)
 *   --now T     the scheduler clock (default: real now)
 *   --autopilot also run the autopilot self-check (owner = OWNER_STEAM_ID, or the "on" test player)
 *
 * Not a verify-*.ts: it needs a real DB copy, so verify-all does not run it.
 * One run = one process = one scheduler tick of all six senders. Running it twice
 * is a restart. Prints one line per captured push and a JSON summary.
 *
 * Safety: refuses to run on a path under /data or /srv, and the captured transport
 * throws on any endpoint that is not a test one, so nothing can reach a device.
 */

import webpush from "web-push";

const DB = process.env.DATABASE_URL ?? "";
if (!DB.startsWith("file:") || /^file:\/(data|srv)\//.test(DB)) {
  console.error("e2e-pushes: DATABASE_URL must be a file: COPY outside /data and /srv");
  process.exit(2);
}
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const NOW = arg("--now") ? Date.parse(arg("--now")!) : Date.now();
const TEST_ENDPOINT = "https://e2e.invalid/push/";

// Captured transport: real payload building and fan-out, no network.
const captured: Array<{ to: string; payload: { title: string; body: string; url?: string; tag?: string } }> = [];
(webpush as unknown as { sendNotification: unknown }).sendNotification = async (sub: { endpoint: string }, body: string) => {
  if (!sub.endpoint.startsWith(TEST_ENDPOINT)) throw new Error(`e2e-pushes: refusing real endpoint ${sub.endpoint.slice(0, 30)}…`);
  captured.push({ to: sub.endpoint.slice(TEST_ENDPOINT.length), payload: JSON.parse(body) });
  return { statusCode: 201, body: "", headers: {} };
};
const vapid = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
process.env.VAPID_SUBJECT = "mailto:e2e@example.invalid";
process.env.CRAWL4AI_URL = "http://127.0.0.1:9"; // no crawling from a test run

const { prisma } = await import("@/lib/db");
const { currentEventId } = await import("@/lib/events-core");

const ALL_ON = JSON.stringify(Object.fromEntries(
  ["reactions", "stage", "recap", "announce", "coin", "achievement", "fantasy", "stageEnd"].map((k) => [k, { inApp: true, push: true }]),
));
const ALL_OFF = ALL_ON.replaceAll('"push":true', '"push":false');

if (process.argv.includes("--prepare")) {
  await prisma.pushSubscription.deleteMany({});
  const eventId = currentEventId(NOW);
  const owner = process.env.HOTLINE_OWNER_PLAYER_ID ?? null;
  const pickers = await prisma.pick.findMany({ where: { eventId, pickId: { not: 0 } }, select: { playerId: true }, distinct: ["playerId"] });
  const pool = pickers.map((p) => p.playerId).filter((id) => id !== owner);
  const roles: Array<[string, string | null, boolean, boolean]> = [
    // role, prefs, subscribed, shadowbanned
    ["on", ALL_ON, true, false],
    ["default", null, true, false],
    ["off", ALL_OFF, true, false],
    ["nosub", ALL_ON, false, false],
    ["banned", ALL_ON, true, true],
  ];
  for (const [i, [role, prefs, sub, banned]] of roles.entries()) {
    const id = pool[i];
    await prisma.player.update({ where: { id }, data: { notifPrefs: prefs, shadowbannedAt: banned ? new Date(NOW) : null } });
    if (sub) {
      await prisma.pushSubscription.create({
        data: { playerId: id, endpoint: `${TEST_ENDPOINT}${role}`, keys: JSON.stringify({ p256dh: vapid.publicKey, auth: "e2e-auth-secret" }) },
      });
    }
    console.log(`[prepare] ${role.padEnd(8)} = player ${id}`);
  }
}

if (arg("--unpick")) {
  const sectionId = Number(arg("--unpick"));
  const testers = await prisma.pushSubscription.findMany({ where: { endpoint: { startsWith: TEST_ENDPOINT } }, select: { playerId: true } });
  const r = await prisma.pick.deleteMany({ where: { sectionId, playerId: { in: testers.map((t) => t.playerId) } } });
  console.log(`[unpick] section ${sectionId}: removed ${r.count} pick(s) of the subscribed test players`);
}

if (arg("--rewind")) {
  const t = new Date(Date.parse(arg("--rewind")!));
  const o = await prisma.stageOutcome.deleteMany({ where: { resolvedAt: { gt: t } } });
  const c = await prisma.sourceState.deleteMany({ where: { source: { contains: "-push:" }, lastCallAt: { gt: t } } });
  console.log(`[rewind] to ${t.toISOString()}: dropped ${o.count} outcome(s), ${c.count} claim(s)`);
}

if (arg("--add-gf")) {
  const t = new Date(Date.parse(arg("--add-gf")!));
  const eventId = currentEventId(t.getTime());
  const sf = await prisma.stageOutcome.findFirst({ where: { eventId, sectionId: 115 } });
  const { scoringLayoutFor } = await import("@/lib/layout-state");
  const layout = await scoringLayoutFor(eventId);
  const gf = layout.sections.find((s) => s.sectionid === 116);
  const group = gf?.groups[0];
  if (!sf || !group) throw new Error("no semi-final outcome / GF group to build on");
  await prisma.stageOutcome.upsert({
    where: { eventId_sectionId_groupId_slotIndex: { eventId, sectionId: 116, groupId: group.groupid, slotIndex: group.picks[0]?.index ?? 0 } },
    create: { eventId, sectionId: 116, groupId: group.groupid, slotIndex: group.picks[0]?.index ?? 0, winnerPickId: sf.winnerPickId, source: "e2e", resolvedAt: t },
    update: { resolvedAt: t },
  });
  console.log(`[add-gf] Grand Final resolved at ${t.toISOString()}`);
}

const runners: Array<[string, () => Promise<void>]> = [
  ["prelock", async () => (await import("@/lib/prelock-reminders")).runPreLockReminders(NOW)],
  ["recap", async () => (await import("@/lib/recap-pushes")).runRecapPushes(NOW)],
  ["stage-end", async () => (await import("@/lib/stage-end-pushes")).runStageEndPushes(NOW)],
  ["announce", async () => (await import("@/lib/announcement-pushes")).runAnnouncementPushes(NOW)],
  ["coin", async () => (await import("@/lib/coin-earned-pushes")).runCoinEarnedPushes(NOW)],
  ["fantasy", async () => (await import("@/lib/fantasy-pushes")).runFantasyPushes(currentEventId(NOW), NOW)],
];
if (process.argv.includes("--autopilot")) {
  if (!process.env.OWNER_STEAM_ID) {
    const on = await prisma.pushSubscription.findFirst({ where: { endpoint: `${TEST_ENDPOINT}on` }, select: { player: { select: { steamId: true } } } });
    if (on?.player.steamId) process.env.OWNER_STEAM_ID = on.player.steamId;
  }
  runners.push(["autopilot", async () => {
    const alerted = await (await import("@/lib/autopilot")).runAutopilotCheck(currentEventId(NOW), NOW);
    console.log(`[autopilot] ${alerted.length} finding(s) alerted`);
  }]);
}
console.log(`[tick] scheduler clock ${new Date(NOW).toISOString()}`);
for (const [name, run] of runners) {
  try {
    await run();
  } catch (err) {
    console.error(`[tick] ${name} threw: ${err instanceof Error ? err.message : String(err)}`);
  }
}
for (const c of captured) {
  console.log(`[push] -> ${c.to.padEnd(8)} "${c.payload.title}" / "${c.payload.body}" (url ${c.payload.url ?? "-"}, tag ${c.payload.tag ?? "-"})`);
}
const ledger = await prisma.sourceState.findMany({ where: { source: { contains: "-push:" } }, select: { source: true }, orderBy: { source: "asc" } });
console.log(JSON.stringify({ pushes: captured.length, ledger: ledger.map((r) => r.source).filter((s) => !s.startsWith("fantasy-push:")) }));
await prisma.$disconnect();
