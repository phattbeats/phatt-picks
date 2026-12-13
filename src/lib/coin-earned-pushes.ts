/**
 * coin-earned-pushes — fan-out push when a player earns a challenge coin
 * (#1278, "challenge coin notification as well when it pings").
 *
 * Runs on every scheduler tick (instrumentation.ts). A challenge coin mints the
 * moment the Grand Final resolves (no 48h archive grace — #1274 lands it
 * immediately), or the dates.end backstop — see coinMintAtMs. On the first
 * tick after that instant we ping everyone who took part.
 *
 * Dedup is the push ledger: the first tick after the mint claims
 * `coin-push:<eventId>` and only that claim fans out, so a restart or redeploy
 * cannot ping again (PHA-5858). A RECENCY GUARD still skips the push (claim
 * recorded) for an event first seen more than 7 days after it minted.
 *
 * Tier-agnostic push (buildCoinPayload) so we don't score the whole field in the
 * push path; the in-app feed entry and the shelf carry the actual tier.
 *
 * Only sends to players who took part (≥1 real pick that event) AND have a push
 * subscription AND have `coin.push` enabled in their notification preferences.
 */

import { prisma } from "@/lib/db";
import { sendPushToPlayer } from "@/lib/notify";
import { buildCoinPayload } from "@/lib/notify-core";
import { parseNotifPrefs } from "@/lib/notifications-core";
import { EVENTS, getEventConfig } from "@/lib/events-core";
import { coinMintAtMs } from "@/lib/event-freeze";
import { claimOnce } from "@/lib/push-ledger";
import { coinPushKey, freshEnoughToPush } from "@/lib/push-ledger-core";
import { playoffWrappedEditionFor } from "@/lib/playoff-wrapped-core";

/** Only ping for a Major minted within this window of the first claim. */
const RECENCY_MS = 7 * 24 * 60 * 60_000;

export async function runCoinEarnedPushes(now: number = Date.now()): Promise<void> {
  for (const eventId of Object.keys(EVENTS).map(Number)) {
    const archivedAtMs = await coinMintAtMs(eventId, now);
    if (archivedAtMs === null) continue; // still live/upcoming
    if (!(await claimOnce(coinPushKey(eventId)))) continue;
    if (!freshEnoughToPush(archivedAtMs, now, RECENCY_MS)) continue; // old Major: recorded, no ping

    // Everyone who took part in this Major (≥1 real, non-cleared pick).
    const participants = await prisma.pick.findMany({
      where: { eventId, pickId: { not: 0 } },
      select: { playerId: true },
      distinct: ["playerId"],
    });

    if (participants.length === 0) continue;

    const ids = participants.map((p) => p.playerId);
    const [subbed, players] = await Promise.all([
      prisma.pushSubscription.findMany({
        where: { playerId: { in: ids } },
        select: { playerId: true },
        distinct: ["playerId"],
      }),
      prisma.player.findMany({
        where: { id: { in: ids } },
        select: { id: true, notifPrefs: true },
      }),
    ]);
    const hasSub = new Set(subbed.map((s) => s.playerId));
    const prefsById = new Map(players.map((p) => [p.id, parseNotifPrefs(p.notifPrefs)]));

    const cfg = getEventConfig(eventId);
    const edition = playoffWrappedEditionFor(eventId);
    const wrappedCity =
      edition && edition.moments.length > 0
        ? `${edition.city.charAt(0)}${edition.city.slice(1).toLowerCase()}`
        : null;
    const payload = buildCoinPayload({ eventName: cfg?.name ?? "Major", eventId, wrappedCity });

    let sent = 0;
    for (const playerId of ids) {
      if (!hasSub.has(playerId)) continue;
      if (!prefsById.get(playerId)?.coin.push) continue;
      const outcome = await sendPushToPlayer(playerId, payload);
      sent += outcome.sent;
    }
    console.log(`[coin-push] event ${eventId} (${cfg?.name ?? "?"}): ${sent} push(es)`);
  }
}
