/**
 * announcement-pushes — one-shot push per new broadcast announcement (#1239).
 *
 * Each currently-active announcement claims `announce-push:<id>` in the push
 * ledger; only the first claim ever fans out, to players with `announce.push`
 * enabled. A restart or redeploy cannot re-send it (PHA-5858; the old in-process
 * Set re-pushed "Reactions are live" on every restart). An announcement first
 * claimed more than PUSH_RECENCY_MS after it was published is recorded, not
 * pushed.
 */

import { prisma } from "@/lib/db";
import { sendPushToPlayer } from "@/lib/notify";
import { buildAnnouncementPayload } from "@/lib/notify-core";
import { parseNotifPrefs } from "@/lib/notifications-core";
import { activeAnnouncements } from "@/lib/announcements-core";
import { claimOnce } from "@/lib/push-ledger";
import { announcementPushKey, freshEnoughToPush } from "@/lib/push-ledger-core";

export async function runAnnouncementPushes(now: number = Date.now()): Promise<void> {
  const pending = [];
  for (const a of activeAnnouncements(now)) {
    if (!(await claimOnce(announcementPushKey(a.id)))) continue;
    if (!freshEnoughToPush(Date.parse(a.publishedAt), now)) {
      console.log(`[announce-push] "${a.id}": published too long ago, recorded without a push`);
      continue;
    }
    pending.push(a);
  }
  if (pending.length === 0) return;

  const subbed = await prisma.pushSubscription.findMany({
    select: { playerId: true },
    distinct: ["playerId"],
  });
  if (subbed.length === 0) return;

  const playerPrefs = await prisma.player.findMany({
    where: { id: { in: subbed.map((s) => s.playerId) } },
    select: { id: true, notifPrefs: true },
  });
  const prefsById = new Map(playerPrefs.map((p) => [p.id, parseNotifPrefs(p.notifPrefs)]));

  for (const ann of pending) {
    const payload = buildAnnouncementPayload({ title: ann.title, body: ann.body, href: ann.href, id: ann.id });
    let sent = 0;
    for (const { playerId } of subbed) {
      if (!prefsById.get(playerId)?.announce.push) continue;
      const outcome = await sendPushToPlayer(playerId, payload);
      sent += outcome.sent;
    }
    console.log(`[announce-push] "${ann.id}": ${sent} push(es)`);
  }
}
