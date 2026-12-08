/**
 * /api/admin/shadowban — PHA-5779, owner-only.
 *
 * GET  → every player with sign-up provenance and shadowban state.
 * POST { playerId, on } → shadowban (on: true) or reinstate (on: false).
 *
 * A shadowbanned player keeps using Hotline normally but is invisible to
 * everyone else and never counts toward shared boards, stats or coins (see
 * src/lib/shadowban-core.ts). Reinstating is instant and lossless: picks were
 * never touched, so they rejoin every board on the next read. Rank snapshots
 * self-heal on the next outcome ingest.
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/session";
import { isOwner } from "@/lib/owner";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isOwner(session)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const rows = await prisma.player.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      displayName: true,
      isLocal: true,
      steamId: true,
      phattIdSub: true,
      createdAt: true,
      shadowbannedAt: true,
      invitedBy: { select: { displayName: true } },
    },
  });
  return NextResponse.json({
    players: rows.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      via: r.steamId ? "steam" : r.phattIdSub ? "phatt-id" : "local",
      steamId: r.steamId,
      invitedBy: r.invitedBy?.displayName ?? null,
      createdAt: r.createdAt.toISOString(),
      shadowbannedAt: r.shadowbannedAt?.toISOString() ?? null,
      isSelf: r.id === session.playerId,
    })),
  });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isOwner(session)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { playerId?: unknown; on?: unknown } | null;
  if (!body || typeof body.playerId !== "string" || typeof body.on !== "boolean") {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (body.playerId === session.playerId) {
    return NextResponse.json({ error: "self", message: "You can't shadowban yourself." }, { status: 400 });
  }
  const target = await prisma.player.findUnique({ where: { id: body.playerId }, select: { id: true } });
  if (!target) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const updated = await prisma.player.update({
    where: { id: target.id },
    data: { shadowbannedAt: body.on ? new Date() : null },
    select: { id: true, displayName: true, shadowbannedAt: true },
  });
  // Reinstating: drop nothing — picks were never touched. Banning: their frozen
  // rank snapshots are derived data and would otherwise linger in others' arrows.
  if (body.on) await prisma.rankSnapshot.deleteMany({ where: { playerId: target.id } });

  return NextResponse.json({
    player: {
      id: updated.id,
      displayName: updated.displayName,
      shadowbannedAt: updated.shadowbannedAt?.toISOString() ?? null,
    },
  });
}
