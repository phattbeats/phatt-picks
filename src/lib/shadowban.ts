/**
 * shadowban.ts — PHA-5779 server side. The pure rule lives in shadowban-core.
 */

import { prisma } from "@/lib/db";

/** Ids of every shadowbanned player (tiny list; one indexed-ish scan of Player). */
export async function shadowbannedIds(): Promise<string[]> {
  const rows = await prisma.player.findMany({
    where: { shadowbannedAt: { not: null } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** When `playerId` was shadowbanned, or null if they count normally. */
export async function shadowbannedAt(playerId: string | null | undefined): Promise<Date | null> {
  if (!playerId) return null;
  const row = await prisma.player.findUnique({
    where: { id: playerId },
    select: { shadowbannedAt: true },
  });
  return row?.shadowbannedAt ?? null;
}
