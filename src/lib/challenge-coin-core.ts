/**
 * Challenge coins (#1278) — a Major-themed COLLECTIBLE track, separate from
 * the Viewer Pass coin (coin-core / .coin-sticker, which mirrors a player's
 * Valve coin). Brandon: "challenge coins based on the logo of each major" — one
 * coin per Major a player took part in, so they build a shelf over time.
 *
 * EARN RULE (confirmed with Brandon on the issue): a coin mints when the player
 * PARTICIPATED (made ≥1 real pick that Major) AND the Major has CONCLUDED
 * (effectively archived — its Grand Final resolved, per event-freeze). No new
 * earning backend: every input here is derived from existing picks/outcomes,
 * exactly like the /majors history view.
 *
 * TIERS (Brandon: "diamond gold silver bronze" — mirror the Viewer Pass coin's
 * four tiers, but EARNED by finish here rather than mirrored from Valve). The
 * struck finish is decided by where the player placed among the field:
 *   • DIAMOND — the very top (the winner, or the top slice).
 *   • GOLD    — next slice.
 *   • SILVER  — next slice.
 *   • BRONZE  — everyone else who took part (the base coin for showing up).
 * Showing up earns bronze; climbing the board upgrades the finish.
 *
 * Pure module — no `@/` alias, no prisma, no fetch, no JSON import — so the
 * verify harness (scripts/verify-challenge-coin.ts) imports it directly under
 * `node --experimental-strip-types`. The I/O that assembles its inputs from the
 * database lives in the server module challenge-coins.ts.
 */

/** The four earned finishes, best → base. Mirrors the Viewer Pass coin names. */
export type CoinTier = "diamond" | "gold" | "silver" | "bronze";

/** All tiers, best-first — handy for legends/iteration. */
export const COIN_TIERS: readonly CoinTier[] = ["diamond", "gold", "silver", "bronze"];

/**
 * Field-share cutoffs (best → base): the top 10% of the field strikes diamond,
 * the top 25% gold, the top 50% silver, the rest bronze. Each share is turned
 * into a SLOT COUNT that rounds UP — ceil(fieldSize × share) — so small fields
 * still get every tier: in a field of 7, ceil(0.7)=1 diamond, ceil(1.75)=2 →
 * #2 gold, ceil(3.5)=4 → #3–4 silver, #5–7 bronze. (The old finish/fieldSize
 * ratio left a 7-player field with no gold at all: 2/7 = 0.29 > 0.25.) The
 * outright winner is always diamond, and any field of 2+ always has a gold.
 * Single knob — retune here; the verify harness pins the maths, not the values.
 */
export const TIER_CUTOFFS: Readonly<Record<Exclude<CoinTier, "bronze">, number>> = {
  diamond: 0.1,
  gold: 0.25,
  silver: 0.5,
};

/**
 * How many finishing places each tier reaches down to in a field of `fieldSize`
 * (inclusive, best → base): ranks 1..diamond are diamond, ..gold are gold,
 * ..silver are silver. Rounds UP so a tier never disappears in a small field,
 * and each tier reaches at least one place past the one above it (while the
 * field has room) so a 2+ player field always strikes a gold.
 */
export function tierSlots(
  fieldSize: number,
  cutoffs: Readonly<Record<Exclude<CoinTier, "bronze">, number>> = TIER_CUTOFFS,
): { diamond: number; gold: number; silver: number } {
  const n = Math.max(0, Math.floor(fieldSize));
  const diamond = Math.min(n, Math.max(1, Math.ceil(n * cutoffs.diamond)));
  const gold = Math.min(n, Math.max(diamond + 1, Math.ceil(n * cutoffs.gold)));
  const silver = Math.min(n, Math.max(gold, Math.ceil(n * cutoffs.silver)));
  return { diamond, gold, silver };
}

/** Everything needed to decide one player's coin for one Major. Pure shape. */
export interface CoinInput {
  eventId: number;
  /** Stable url-safe handle (e.g. "iem-cologne-2026") — keys the art asset. */
  slug: string;
  /** Human display name of the Major. */
  name: string;
  /** Has the Major concluded (effectively archived)? Coins only mint then. */
  archived: boolean;
  /** Did the player make ≥1 real (non-cleared) pick that Major? */
  participated: boolean;
  /** Whether the layout scored — a real finish vs an unavailable one. */
  scored: boolean;
  /** 1-based finish among the field, or null if unscored. */
  finish: number | null;
  /** How many players took part. */
  fieldSize: number;
  /** When the Major concluded (archive instant, epoch ms) — when the coin was
   *  minted. Drives the "coin earned" notification's sort/unread (#1278). */
  earnedAtMs: number;
  /** The player's display name, struck into the coin's reverse. */
  holder?: string | null;
  /** Their final Pick'Em score that Major, engraved on the reverse (PHA-5865). */
  score?: number | null;
}

/** A coin the player owns, ready to render on the shelf. */
export interface ChallengeCoin {
  eventId: number;
  slug: string;
  name: string;
  tier: CoinTier;
  /** 1-based finish among the field, or null if unscored. */
  finish: number | null;
  fieldSize: number;
  /** Archive instant (epoch ms) the coin was minted at. */
  earnedAtMs: number;
  /** Whose coin it is: engraved on the reverse. Null/absent = an unnamed sample. */
  holder?: string | null;
  /** Final Pick'Em score that Major (PHA-5865); null/absent = not known. */
  score?: number | null;
}

/** A coin mints when the player took part AND the Major has concluded. */
export function isCoinEarned(i: { participated: boolean; archived: boolean }): boolean {
  return i.participated && i.archived;
}

/**
 * The earned tier for a finish among the field, by rank slots (see tierSlots):
 * diamond → gold → silver → bronze. The outright winner is always diamond. An
 * unscored / unknown finish falls back to BRONZE — you still earn the coin for
 * taking part, just the base finish. `cutoffs` is injectable so the verify
 * harness can pin the maths independent of the shipped values.
 */
export function coinTierForFinish(
  finish: number | null,
  fieldSize: number,
  cutoffs: Readonly<Record<Exclude<CoinTier, "bronze">, number>> = TIER_CUTOFFS,
): CoinTier {
  if (finish === null || finish < 1 || fieldSize < 1) return "bronze";
  if (finish === 1) return "diamond";
  const slots = tierSlots(fieldSize, cutoffs);
  if (finish <= slots.diamond) return "diamond";
  if (finish <= slots.gold) return "gold";
  if (finish <= slots.silver) return "silver";
  return "bronze";
}

/**
 * Pre-rendered FRONT art (the Major's logo face) for a Major + tier. The renders
 * are generated assets dropped under /public/coins (#1278), so re-skinning a
 * Major is a one-shot asset swap — no code change. Future Majors just need their
 * four PNGs at this path; a missing asset degrades to the <Image> alt, never a
 * crash.
 */
export function coinArtSrc(slug: string, tier: CoinTier): string {
  return `/coins/${slug}-${tier}.png`;
}

/**
 * Pre-rendered BACK art for a tier — the generic struck reverse (CS2 mark +
 * "MAJOR CHALLENGE COIN"), shared across every Major so a new event only needs
 * its four front faces. Used by the inspect view's flip side.
 */
export function coinBackSrc(tier: CoinTier): string {
  return `/coins/_back-${tier}.png`;
}

/**
 * Map prefixes for the WebGL inspector (scripts/coins/build-inspect-maps.py
 * writes `-h`, `-n` and `-s.webp` under /public/coins/3d). Fronts are per Major
 * and tier; the diamond reverse has its own relief (gem seats), the other three
 * tiers share one.
 */
export function coinMapPrefixes(slug: string, tier: CoinTier): { front: string; back: string } {
  return {
    front: `/coins/3d/${slug}-${tier}`,
    back: tier === "diamond" ? "/coins/3d/_back-diamond" : "/coins/3d/_back",
  };
}

function ordSuffix(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return "th";
  switch (n % 10) {
    case 1: return "st";
    case 2: return "nd";
    case 3: return "rd";
    default: return "th";
  }
}

/** "2nd of 7", or null when the finish is unknown. */
export function finishLabel(finish: number | null, fieldSize: number): string | null {
  return finish != null ? `${finish}${ordSuffix(finish)} of ${fieldSize}` : null;
}

/**
 * Derive the minted coins from a player's per-Major rows (already scored by the
 * caller, exactly as /majors does). Only earned coins come back; tier is decided
 * per Major. Order is preserved — the caller sorts (newest Major first).
 */
export function deriveChallengeCoins(inputs: readonly CoinInput[]): ChallengeCoin[] {
  const coins: ChallengeCoin[] = [];
  for (const i of inputs) {
    if (!isCoinEarned(i)) continue;
    coins.push({
      eventId: i.eventId,
      slug: i.slug,
      name: i.name,
      tier: i.scored ? coinTierForFinish(i.finish, i.fieldSize) : "bronze",
      finish: i.finish,
      fieldSize: i.fieldSize,
      earnedAtMs: i.earnedAtMs,
      holder: i.holder ?? null,
      score: i.scored ? (i.score ?? null) : null,
    });
  }
  return coins;
}

/**
 * The coin's serial (PHA-5865): its finishing place struck as a numbered
 * edition of the field, "No. 007/120". The winner holds No. 001. Zero-padded to
 * the width of the field so a case of serials lines up. Null when the finish is
 * unknown (an unscored Major).
 */
export function coinSerial(finish: number | null, fieldSize: number): string | null {
  if (finish == null || finish < 1 || fieldSize < 1) return null;
  const w = Math.max(3, String(fieldSize).length);
  return `No. ${String(finish).padStart(w, "0")}/${String(fieldSize).padStart(w, "0")}`;
}

/**
 * What the reverse is engraved with (PHA-5865): the holder's handle, then
 * "142 PTS · No. 007/120". Null for an unnamed sample coin.
 */
export function coinEngraving(coin: Pick<ChallengeCoin, "holder" | "score" | "finish" | "fieldSize">): { name: string; line: string | null } | null {
  const name = coin.holder?.trim();
  if (!name) return null;
  const parts = [
    coin.score != null ? `${coin.score} PTS` : null,
    coinSerial(coin.finish, coin.fieldSize),
  ].filter(Boolean);
  return { name, line: parts.length ? parts.join(" · ") : finishLabel(coin.finish, coin.fieldSize) };
}

/** One slot of the museum case (PHA-5865). */
export type MuseumSlot =
  | { kind: "coin"; coin: ChallengeCoin }
  /** The live Major: its coin strikes at the Grand Final. */
  | { kind: "minting"; name: string }
  /** A Major this player sat out: the slot stays, engraved with the Major. */
  | { kind: "missed"; name: string }
  /** Room for a Major that hasn't happened yet. */
  | { kind: "next" };

/**
 * Lay out a museum case: one slot per registered Major, oldest first like a
 * collection grows, then empty "next Major" slots to finish the row (always at
 * least one, so the case reads as unfinished). `majors` comes oldest first.
 */
export function museumSlots(
  majors: readonly { eventId: number; name: string; live: boolean }[],
  coins: readonly ChallengeCoin[],
  perRow = 4,
): MuseumSlot[] {
  const byEvent = new Map(coins.map((c) => [c.eventId, c] as const));
  const slots: MuseumSlot[] = majors.map((m): MuseumSlot => {
    const coin = byEvent.get(m.eventId);
    if (coin) return { kind: "coin", coin };
    return m.live ? { kind: "minting", name: m.name } : { kind: "missed", name: m.name };
  });
  const total = Math.max(perRow, Math.ceil((slots.length + 1) / perRow) * perRow);
  while (slots.length < total) slots.push({ kind: "next" });
  return slots;
}
