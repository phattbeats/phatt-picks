/**
 * push-ledger — the durable "already sent" memory for every one-shot scheduled
 * push (PHA-5858).
 *
 * Each one-shot push claims a SourceState row keyed `<kind>-push:…` before its
 * fan-out. The INSERT OR IGNORE succeeds for exactly one caller ever, so a
 * container restart or redeploy cannot send the same push twice. A failed claim
 * (row exists, or any DB error) means "do not send".
 *
 * Before this, stage-end, recap, announcement, coin and pre-lock pushes kept
 * that memory in an in-process Set. Every restart cleared it, and Singapore's
 * "Stage III is done" went out on each of the three Hotline restarts during the
 * playoffs.
 *
 * Key shapes and the first-sight recency rule live in push-ledger-core (pure).
 */

import { prisma } from "@/lib/db";

/** Claim a one-shot key. True only for the first caller ever; false on any error. */
export async function claimOnce(key: string): Promise<boolean> {
  const now = new Date();
  try {
    const inserted = await prisma.$executeRaw`
      INSERT OR IGNORE INTO "SourceState" ("id", "source", "lastCallAt", "updatedAt")
      VALUES (lower(hex(randomblob(16))), ${key}, ${now}, ${now})
    `;
    return inserted > 0;
  } catch {
    return false;
  }
}

/**
 * Claim a repeating key: true for the first caller ever, then again only once
 * `intervalMs` has passed since the last successful claim (PHA-5863, the
 * autopilot's 12h re-alert). Each step is one atomic statement, so two callers
 * can't both win: the bump only matches a row older than the cutoff, and the
 * create loses on the unique `source` when the row exists. False on any error.
 */
export async function claimEvery(key: string, intervalMs: number, nowMs: number = Date.now()): Promise<boolean> {
  const now = new Date(nowMs);
  try {
    const bumped = await prisma.sourceState.updateMany({
      where: { source: key, lastCallAt: { lte: new Date(nowMs - intervalMs) } },
      data: { lastCallAt: now },
    });
    if (bumped.count > 0) return true;
    await prisma.sourceState.create({ data: { source: key, lastCallAt: now } });
    return true;
  } catch {
    return false;
  }
}
