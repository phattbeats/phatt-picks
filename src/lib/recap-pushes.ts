/**
 * recap-pushes — fan-out push when a stage recap becomes available (#1239).
 *
 * Runs on every scheduler tick (instrumentation.ts). Sent at most once per
 * recap section, ever: it claims `recap-push:<event>:<section>` in the push
 * ledger before the fan-out, so a restart or redeploy does not send it again
 * (PHA-5858). A stage that finished more than PUSH_RECENCY_MS before its first
 * claim is recorded, not pushed.
 *
 * Only sends to players who have a push subscription AND have `recap.push`
 * enabled in their notification preferences.
 */

import { prisma } from "@/lib/db";
import { sendPushToPlayer } from "@/lib/notify";
import { buildRecapPayload } from "@/lib/notify-core";
import { parseNotifPrefs } from "@/lib/notifications-core";
import { latestWrappedSectionId } from "@/lib/stage-wrapped-launch-core";
import { scoringLayoutFor } from "@/lib/layout-state";
import { currentEventId, currentEvent } from "@/lib/events-core";
import type { OutcomeMap } from "@/lib/scoring";
import { claimOnce } from "@/lib/push-ledger";
import { freshEnoughToPush, recapPushKey } from "@/lib/push-ledger-core";

export async function runRecapPushes(now: number = Date.now()): Promise<void> {
  const eventId = currentEventId(now);
  const layout = await scoringLayoutFor(eventId);

  const outcomes = await prisma.stageOutcome.findMany({
    where: { eventId },
    select: { sectionId: true, groupId: true, slotIndex: true, winnerPickId: true, resolvedAt: true },
  });

  const outcomeMap: OutcomeMap = {};
  const completedAt = new Map<number, number>();
  for (const o of outcomes) {
    completedAt.set(o.sectionId, Math.max(completedAt.get(o.sectionId) ?? 0, o.resolvedAt.getTime()));
    (outcomeMap[o.sectionId] ??= {});
    (outcomeMap[o.sectionId][o.groupId] ??= {});
    outcomeMap[o.sectionId][o.groupId][o.slotIndex] = o.winnerPickId;
  }

  const recapSection = latestWrappedSectionId(layout, outcomeMap);
  if (recapSection == null) return;
  if (!(await claimOnce(recapPushKey(eventId, recapSection)))) return;

  const event = currentEvent(now);
  const stageName =
    event.sectionNames[recapSection] ??
    layout.sections.find((s) => s.sectionid === recapSection)?.name.split(" | ")[0] ??
    "Stage";

  if (!freshEnoughToPush(completedAt.get(recapSection) ?? null, now)) {
    console.log(`[recap-push] section ${recapSection} (${stageName}): finished too long ago, recorded without a push`);
    return;
  }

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

  const payload = buildRecapPayload({ stageName, sectionId: recapSection });
  let sent = 0;
  for (const { playerId } of subbed) {
    if (!prefsById.get(playerId)?.recap.push) continue;
    const outcome = await sendPushToPlayer(playerId, payload);
    sent += outcome.sent;
  }

  console.log(`[recap-push] section ${recapSection} (${stageName}): ${sent} push(es)`);
}
