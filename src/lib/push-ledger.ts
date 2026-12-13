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
