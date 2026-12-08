/**
 * shadowban-core.ts — PHA-5779. Who counts in shared views.
 *
 * A shadowbanned player (Player.shadowbannedAt set) uses Hotline normally from their
 * own seat: they see themselves on the board, their picks, their reveal. To
 * everyone else they do not exist, and their picks never feed anything shared:
 * leaderboard placement, rank snapshots, consensus / field stats, challenge
 * coins, recaps, fantasy tables, pushes about other people.
 *
 * One rule, applied at every query that reads more than one player:
 *
 *     the population = everyone not shadowbanned, plus the viewer.
 *
 * Background jobs have no viewer, so they get the clean population.
 *
 * Pure (no prisma import) so the verify harness can load it.
 */

/** Prisma `PlayerWhereInput` for the players `viewerId` may see / be ranked against. */
export function visiblePlayers(viewerId?: string | null) {
  return viewerId
    ? { OR: [{ shadowbannedAt: null }, { id: viewerId }] }
    : { shadowbannedAt: null };
}

/** Same rule for a row that hangs off a player (Pick, RankSnapshot, FantasyLineup, ...). */
export function byVisiblePlayer(viewerId?: string | null) {
  return { player: visiblePlayers(viewerId) };
}

/** May `viewerId` see `subject`? (A shadowbanned player is visible only to themselves.) */
export function canSee(
  subject: { id: string; shadowbannedAt: Date | null },
  viewerId?: string | null,
): boolean {
  return subject.shadowbannedAt == null || subject.id === viewerId;
}

/** Filter an in-memory list of players down to the viewer's population. */
export function filterVisible<T extends { id: string; shadowbannedAt: Date | null }>(
  players: T[],
  viewerId?: string | null,
): T[] {
  return players.filter((p) => canSee(p, viewerId));
}

/**
 * Prisma `ReactionWhereInput` fragment: drop stamps sent by shadowbanned
 * players, except the viewer's own. Reaction has no sender relation, so the
 * caller passes the banned ids (see shadowbannedIds() in shadowban.ts).
 */
export function visibleSenders(bannedIds: readonly string[], viewerId?: string | null) {
  const hidden = bannedIds.filter((id) => id !== viewerId);
  return hidden.length ? { senderId: { notIn: hidden } } : {};
}

/** Copy shown to a shadowbanned player (in-app notification + banner). */
export const SHADOWBAN_NOTICE = {
  title: "Your scores aren't counting yet",
  body:
    "Hotline is a private league for a small group of friends. You can keep using the app as normal, " +
    "but your picks don't count toward the shared leaderboard and other players can't see you. " +
    "If you'd like your scores to count, get in touch with @phaTT.",
} as const;
