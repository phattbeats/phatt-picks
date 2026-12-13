/**
 * Universal in-app notifications (#1211 follow-up; per-notification read
 * state added in #1237).
 *
 * One feed, several kinds — reactions on your picks, upcoming stage locks,
 * recaps, and broadcast announcements. All are DERIVED from the clock +
 * committed data + live rows; there is no Notification table and no fan-out
 * writes. "Unread" is the union of two sources, both supplied by the API
 * route via ReadContext:
 *   - the legacy `notificationsSeenAt` watermark (cheap bulk-clear on
 *     bell open; still works for entries that pre-date the read table)
 *   - the per-entry NotificationRead set (#1237) — explicit dismissals
 *     that survive across the bell and the /notifications inbox
 *
 * Either source marking an entry read is sufficient; the explicit set is the
 * source of truth when present (an explicit read beats the watermark, even
 * if the watermark would have still said "unread"). Reaction-kind entries
 * re-merge on a per-pick basis — when a new reaction arrives on a previously
 * read pick, the API route re-sorts the entry's atMs to the latest reaction
 * (so the per-entry read row is naturally older than the new atMs and the
 * entry resurfaces as unread).
 *
 * Pure module (no DB / network / React). The API route gathers the inputs
 * (reaction rows, lock times, the latest resolved stage, NotificationRead
 * rows) and feeds them to these builders; the grouping, phrasing, read-state
 * math, unread filtering, and limit all live here so they unit-test in
 * isolation.
 *
 * NOTE: per-match start times are deliberately not in the committed data (the
 * playoff schedule is TBD until seeding closes), so there is no "match starts in
 * Yh" kind yet — that's a follow-up gated on a real match-schedule source.
 */

import { getStamp } from "./bleachers-core";
import { humanizeLockEta, DEFAULT_REMINDER_OFFSETS_MS } from "./notify-core";
import type { CoinTier } from "./challenge-coin-core";

export type NotifKind = "reaction" | "stage" | "recap" | "announcement" | "coin" | "achievement" | "fantasy";

// ── NOTIFICATION PREFERENCES (#1240) ──────────────────────────────────────

export interface NotifTypePrefs {
  inApp: boolean;
  push: boolean;
}

/** Per-type channel preferences stored as JSON in Player.notifPrefs. */
export interface NotifPrefs {
  reactions: NotifTypePrefs;
  stage: NotifTypePrefs;
  recap: NotifTypePrefs;
  announce: NotifTypePrefs;
  coin: NotifTypePrefs;
  /** PHA-4477: an achievement unlocked. In-app only for now (no push sender yet). */
  achievement: NotifTypePrefs;
  /** PHA-5454: fantasy draft open / starting soon, points landed, stage final. */
  fantasy: NotifTypePrefs;
  /** PHA-5498: the stage-end notice ("Stage I is done — spoiler-free can come
   *  off"). PUSH-ONLY by design: the in-app feed already carries the stage
   *  recap, so a second in-app card would be the same news twice. The push is
   *  the ping that says "go look". */
  stageEnd: NotifTypePrefs;
}

export const DEFAULT_NOTIF_PREFS: NotifPrefs = {
  reactions: { inApp: true, push: false },
  stage:     { inApp: true, push: true },
  recap:     { inApp: true, push: false },
  announce:  { inApp: true, push: false },
  // Earning a Major coin is a rare, celebratory moment — push on by default so
  // it "pings" (#1278, Brandon).
  coin:      { inApp: true, push: true },
  achievement: { inApp: true, push: false },
  fantasy:   { inApp: true, push: true },
  // The stage-end ping is rare and meaningful ("your stage is done, go look"),
  // so it pushes by default. It has no in-app card - the recap entry covers
  // the in-app side of the same news.
  stageEnd:  { inApp: false, push: true },
};

/** Parse and normalise Player.notifPrefs JSON. Missing keys fall back to defaults. */
export function parseNotifPrefs(json: string | null | undefined): NotifPrefs {
  if (!json) return DEFAULT_NOTIF_PREFS;
  try {
    const p = JSON.parse(json) as Partial<NotifPrefs>;
    return {
      reactions: { ...DEFAULT_NOTIF_PREFS.reactions, ...(p.reactions ?? {}) },
      stage:     { ...DEFAULT_NOTIF_PREFS.stage,     ...(p.stage ?? {}) },
      recap:     { ...DEFAULT_NOTIF_PREFS.recap,      ...(p.recap ?? {}) },
      announce:  { ...DEFAULT_NOTIF_PREFS.announce,  ...(p.announce ?? {}) },
      coin:      { ...DEFAULT_NOTIF_PREFS.coin,       ...(p.coin ?? {}) },
      achievement: { ...DEFAULT_NOTIF_PREFS.achievement, ...(p.achievement ?? {}) },
      fantasy:   { ...DEFAULT_NOTIF_PREFS.fantasy,   ...(p.fantasy ?? {}) },
      stageEnd:  { ...DEFAULT_NOTIF_PREFS.stageEnd,  ...(p.stageEnd ?? {}) },
    };
  } catch {
    return DEFAULT_NOTIF_PREFS;
  }
}

/** Filter raw entries to those the player has enabled in-app. */
export function filterEntriesByPrefs(
  entries: readonly Omit<NotifEntry, "isNew" | "readAt">[],
  prefs: NotifPrefs,
): Omit<NotifEntry, "isNew" | "readAt">[] {
  return entries.filter((e) => {
    if (e.kind === "reaction")     return prefs.reactions.inApp;
    if (e.kind === "stage")        return prefs.stage.inApp;
    if (e.kind === "recap")        return prefs.recap.inApp;
    if (e.kind === "announcement") return prefs.announce.inApp;
    if (e.kind === "coin")         return prefs.coin.inApp;
    if (e.kind === "achievement")  return prefs.achievement.inApp;
    if (e.kind === "fantasy")      return prefs.fantasy.inApp;
    return true;
  });
}

export interface NotifStamp {
  id: string;
  glyph: string;
  label: string;
  kind: "props" | "heat";
  count: number;
}

/** A raw feed entry as built by the per-kind builders. The `id` is stable
 *  (used for React keys + per-entry read state) and `atMs` is when this
 *  particular instance became relevant (drives sort + re-emergence). */
export interface NotifEntry {
  /** stable id (dedup + React key + per-entry read key), e.g.
   *  "reaction:108:276:0" / "stage:107" / "recap:106" /
   *  "announce:teams-locked-singapore". */
  id: string;
  kind: NotifKind;
  icon: string;
  title: string;
  body: string;
  href: string;
  /** when this became relevant, epoch ms — drives sort + unread. */
  atMs: number;
  isNew: boolean;
  /**
   * When the player explicitly marked this read (#1237). Null when the
   * item is "read" only via the bulk watermark (implicit). Defaults to null
   * for builder output; `withReadState` fills it from the read context.
   */
  readAt?: number | null;
  /** reaction kind only: the stamp tally for rich rendering. */
  stamps?: NotifStamp[];
}

export interface FeedView {
  unread: number;
  items: NotifEntry[];
  /** total entries available (pre-limit) — drives the inbox page's "showing N
   *  of M" copy and the bell's "see all" affordance. */
  total: number;
  /** when the request was assembled, epoch ms. */
  generatedAtMs: number;
}

/**
 * #1237 read context. `readSet` is the player's set of explicitly-read
 * entry ids (NotificationRead rows whose readAt is at or after the entry's
 * atMs). `readAtByEntry` carries the actual readAt epoch ms so the assembled
 * entry can surface "read at 14:32 yesterday". `seenAtMs` is the player's
 * last notificationsSeenAt watermark — entries older than this are
 * implicitly read. Either is sufficient to mark an item read; the explicit
 * set is the source of truth.
 */
export interface ReadContext {
  seenAtMs: number;
  readSet: ReadonlySet<string>;
  /** epoch ms of each explicit read, keyed by entryId — drives readAt. */
  readAtByEntry: ReadonlyMap<string, number>;
  /** epoch ms each entry was deleted by the player, keyed by entryId. */
  dismissedAtByEntry?: ReadonlyMap<string, number>;
}

/** True if the player deleted this entry and nothing has happened on it since. */
export function isDismissed(entry: Pick<NotifEntry, "id" | "atMs">, rc: ReadContext): boolean {
  const at = rc.dismissedAtByEntry?.get(entry.id);
  return at !== undefined && at >= entry.atMs;
}

export function emptyReadContext(seenAtMs: number = 0): ReadContext {
  return { seenAtMs, readSet: new Set(), readAtByEntry: new Map() };
}

/** True if the player has read this entry (explicit OR via watermark). The
 *  explicit read is "stale" (the entry has moved on since they read it) when
 *  readAt < entry.atMs — in that case the entry re-surfaces as unread. The
 *  reaction kind relies on this so a new reaction on a previously-read pick
 *  reappears. */
export function isRead(entry: Pick<NotifEntry, "id" | "atMs">, rc: ReadContext): boolean {
  if (rc.readSet.has(entry.id)) {
    const explicit = rc.readAtByEntry.get(entry.id);
    // When a timestamp is available, check re-emergence: a new reaction on a
    // previously-read pick has atMs > readAt, so it resurfaces as unread.
    // Without a timestamp (readSet-only), trust the membership.
    if (explicit === undefined || explicit >= entry.atMs) return true;
    // Stale read — the entry re-emerged after the read was recorded.
  }
  if (rc.seenAtMs > 0 && entry.atMs <= rc.seenAtMs) return true;
  return false;
}

/** Compute the assembled NotifEntry shape given a raw builder result and the
 *  read context. The result has its `isNew` and `readAt` derived from the
 *  ReadContext. `readAt` is the actual read row timestamp when the explicit
 *  read is still "fresh" (>= entry.atMs); null otherwise — clients should
 *  surface a "read at <time>" hint only when readAt is non-null. */
export function withReadState(
  raw: Omit<NotifEntry, "isNew" | "readAt">,
  rc: ReadContext,
): NotifEntry {
  const explicit = rc.readAtByEntry.get(raw.id);
  const explicitFresh = explicit !== undefined && explicit >= raw.atMs;
  const readByExplicit = explicitFresh;
  const readByWatermark = rc.seenAtMs > 0 && raw.atMs <= rc.seenAtMs;
  return {
    ...raw,
    isNew: !(readByExplicit || readByWatermark),
    readAt: explicitFresh ? explicit! : null,
  };
}

const DAY_MS = 24 * 60 * 60_000;
const DEFAULT_LIMIT = 30;

// ── REACTIONS ──────────────────────────────────────────────────────────────

export interface NotifReaction {
  stampId: string;
  sectionId: number;
  groupId: number;
  slotIndex: number;
  createdAtMs: number;
}

interface ReactionGroup {
  sectionId: number;
  groupId: number;
  slotIndex: number;
  stamps: NotifStamp[];
  total: number;
  latestAtMs: number;
}

/** Group a player's inbound reactions by the pick they landed on. */
function groupReactions(rows: readonly NotifReaction[]): ReactionGroup[] {
  const groups = new Map<string, { sectionId: number; groupId: number; slotIndex: number; counts: Map<string, number>; latestAtMs: number }>();
  for (const r of rows) {
    if (!getStamp(r.stampId)) continue;
    const key = `${r.sectionId}:${r.groupId}:${r.slotIndex}`;
    let g = groups.get(key);
    if (!g) {
      g = { sectionId: r.sectionId, groupId: r.groupId, slotIndex: r.slotIndex, counts: new Map(), latestAtMs: 0 };
      groups.set(key, g);
    }
    g.counts.set(r.stampId, (g.counts.get(r.stampId) ?? 0) + 1);
    if (r.createdAtMs > g.latestAtMs) g.latestAtMs = r.createdAtMs;
  }
  return [...groups.values()].map((g) => {
    const stamps: NotifStamp[] = [...g.counts.entries()]
      .map(([id, count]) => {
        const s = getStamp(id)!;
        return { id: s.id, glyph: s.glyph, label: s.label, kind: s.kind, count };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      sectionId: g.sectionId,
      groupId: g.groupId,
      slotIndex: g.slotIndex,
      stamps,
      total: stamps.reduce((n, s) => n + s.count, 0),
      latestAtMs: g.latestAtMs,
    };
  });
}

/** Resolve a pick group → display strings (team the viewer picked + stage). */
export type PickLabeller = (sectionId: number, groupId: number, slotIndex: number) => { teamName: string | null; stageLabel: string };

/** Reaction notifications: one entry per pick that got reactions. */
export function reactionEntries(
  rows: readonly NotifReaction[],
  label: PickLabeller,
): Omit<NotifEntry, "isNew" | "readAt">[] {
  return groupReactions(rows).map((g) => {
    const { teamName, stageLabel } = label(g.sectionId, g.groupId, g.slotIndex);
    const who = teamName ?? "your pick";
    const stage = stageLabel ? `${stageLabel} ` : "";
    return {
      id: `reaction:${g.sectionId}:${g.groupId}:${g.slotIndex}`,
      kind: "reaction" as const,
      icon: g.stamps[0]?.glyph ?? "💬",
      title: who,
      body: `${g.total} reaction${g.total === 1 ? "" : "s"} on your ${stage}pick`,
      href: "/picks",
      atMs: g.latestAtMs,
      stamps: g.stamps,
    };
  });
}

// ── STAGE LOCKS (upcoming) ───────────────────────────────────────────────────

export interface StageLockInput {
  sectionId: number;
  stageName: string;
  /** published lock instant, epoch ms. */
  lockAtMs: number;
  /**
   * Earliest instant the entry may exist (PHA-5353): the previous stage's last
   * day, from `stageReminderOpensAtMs`. Omitted / -Infinity = no gate (first
   * stage). Before it, no entry at all — a card sent early simply disappears.
   */
  opensAtMs?: number;
}

/**
 * "Stage X picks lock in Yh" — only for stages whose lock is still in the future
 * AND already within the lead window (so we don't surface stages weeks out).
 * Returns null otherwise (passed lock / too far out = no backfill).
 *
 * `atMs` (which drives unread) is the most recent reminder threshold the clock
 * has crossed — lock − 24h, then lock − 1h (the same cadence as the push
 * reminders) — falling back to when the entry first appeared (lock − lead). So
 * the notification re-surfaces as unread at the 24h and 1h marks, then goes
 * quiet once the player opens the panel.
 */
export function stageLockEntry(
  input: StageLockInput,
  nowMs: number,
  leadMs: number = 7 * DAY_MS,
): Omit<NotifEntry, "isNew" | "readAt"> | null {
  const { sectionId, stageName, lockAtMs, opensAtMs = -Infinity } = input;
  if (!Number.isFinite(lockAtMs)) return null;
  if (lockAtMs <= nowMs) return null; // already locked — not upcoming
  if (nowMs < opensAtMs) return null; // previous stage not on its last day yet
  // It first appears at the later of the lead window and the gate, so a gated
  // entry surfaces as new on the previous stage's last day, not backdated.
  const appearedAtMs = Math.max(lockAtMs - leadMs, opensAtMs);
  if (nowMs < appearedAtMs) return null; // too far out to surface yet
  const crossed = DEFAULT_REMINDER_OFFSETS_MS
    .map((o) => lockAtMs - o)
    .filter((t) => t <= nowMs);
  const atMs = Math.max(appearedAtMs, ...crossed);
  return {
    id: `stage:${sectionId}`,
    kind: "stage",
    icon: "⏰",
    title: `${stageName} locks soon`,
    body: `Picks lock in ${humanizeLockEta(lockAtMs - nowMs)} — get yours in.`,
    href: "/picks",
    atMs,
  };
}

// ── RECAP READY ──────────────────────────────────────────────────────────────

export interface RecapInput {
  sectionId: number;
  stageName: string;
  resolvedAtMs: number;
}

/**
 * "Your {Stage} recap is ready" for the latest resolved+authored stage. Capped
 * at maxAgeMs so a stale recap from a past major never backfills the feed.
 */
export function recapEntry(
  input: RecapInput,
  nowMs: number,
  maxAgeMs: number = 14 * DAY_MS,
): Omit<NotifEntry, "isNew" | "readAt"> | null {
  const { sectionId, stageName, resolvedAtMs } = input;
  if (!Number.isFinite(resolvedAtMs)) return null;
  if (nowMs - resolvedAtMs > maxAgeMs) return null; // too old — no backfill
  return {
    id: `recap:${sectionId}`,
    kind: "recap",
    icon: "🎬",
    title: `${stageName} recap`,
    body: "Your stage recap is ready — see how you stacked up.",
    // Deep-link to the stage's own reveal page (the actual recap), with
    // ?wrapped=1 so the cinematic deck re-opens even on a device that already
    // dismissed the once-per-stage auto-popup (#1245 follow-up). Landing on
    // "/" did nothing once the localStorage seen-flag was set.
    href: `/reveal/${sectionId}?wrapped=1`,
    atMs: resolvedAtMs,
  };
}

// ── FANTASY (PHA-5454) ────────────────────────────────────────────────────

/**
 * "{Stage} fantasy draft is open" while a stage can be drafted and this player
 * has no five for it. `openedAtMs` is when the draft opened (drives sort and
 * unread). Null once the stage has started or the player has a team.
 */
export function fantasyDraftEntry(
  input: { stageId: number; stageName: string; openedAtMs: number; startMs: number | null; hasLineup: boolean },
  nowMs: number,
): Omit<NotifEntry, "isNew" | "readAt"> | null {
  if (input.hasLineup) return null;
  if (input.startMs != null && nowMs >= input.startMs) return null;
  const eta = input.startMs != null ? humanizeLockEta(input.startMs - nowMs) : null;
  return {
    id: `fantasy-open:${input.stageId}`,
    kind: "fantasy",
    icon: "★",
    title: `${input.stageName} fantasy draft is open`,
    body: eta ? `Pick your five. It starts in ${eta}.` : "Pick your five.",
    href: `/fantasy?stage=${input.stageId}&view=team`,
    atMs: Math.min(input.openedAtMs, nowMs),
  };
}

/**
 * "{Stage} fantasy is final" with where this player's five finished. Capped at
 * maxAgeMs so an old stage never backfills the feed.
 */
export function fantasyFinalEntry(
  input: { stageId: number; stageName: string; finalAtMs: number; rank: number; managers: number; total: number },
  nowMs: number,
  maxAgeMs: number = 14 * DAY_MS,
): Omit<NotifEntry, "isNew" | "readAt"> | null {
  if (!Number.isFinite(input.finalAtMs) || nowMs - input.finalAtMs > maxAgeMs) return null;
  return {
    id: `fantasy-final:${input.stageId}`,
    kind: "fantasy",
    icon: "★",
    title: `${input.stageName} fantasy is final`,
    body: `Your five finished #${input.rank} of ${input.managers} with ${input.total} pts.`,
    href: `/fantasy?stage=${input.stageId}&view=league`,
    atMs: input.finalAtMs,
  };
}

// ── CHALLENGE COIN EARNED (#1278) ─────────────────────────────────────────

export interface CoinEarnedInput {
  eventId: number;
  eventName: string;
  tier: CoinTier;
  /** Archive instant the coin minted at, epoch ms. */
  earnedAtMs: number;
}

const TIER_LABEL: Record<CoinTier, string> = {
  diamond: "Diamond",
  gold: "Gold",
  silver: "Silver",
  bronze: "Bronze",
};

/**
 * "You earned the {Major} challenge coin" — minted when a Major concludes and
 * the player took part (#1278). Capped at maxAgeMs so an old coin never
 * backfills the feed long after it was earned (the coin itself lives forever on
 * the shelf; only the notification is time-bound). `href` lands on the Majors
 * page where the coin sits in its felt-lined case, ready to inspect.
 */
export function coinEarnedEntry(
  input: CoinEarnedInput,
  nowMs: number,
  maxAgeMs: number = 30 * DAY_MS,
): Omit<NotifEntry, "isNew" | "readAt"> | null {
  const { eventId, eventName, tier, earnedAtMs } = input;
  if (!Number.isFinite(earnedAtMs)) return null;
  if (nowMs - earnedAtMs > maxAgeMs) return null; // too old — no backfill
  return {
    id: `coin:${eventId}`,
    kind: "coin",
    icon: "🪙",
    title: `${TIER_LABEL[tier]} challenge coin earned`,
    body: `Your ${eventName} challenge coin is ready — tap to inspect it.`,
    href: "/majors",
    atMs: earnedAtMs,
  };
}

// ── ACHIEVEMENT UNLOCKED (PHA-4477) ──────────────────────────────────────

/**
 * When achievements arrived on Hotline. Unlocks earned before this (Cologne,
 * backfilled) are announced once, in a single "from earlier Majors" entry,
 * instead of one stale entry per achievement.
 */
export const ACHIEVEMENTS_LAUNCH_MS = Date.parse("2026-10-24T12:00:00Z");

export interface AchievementUnlockInput {
  key: string;
  name: string;
  atMs: number;
}

/** How long the retroactive-haul entry stays in the feed: long enough to greet a player who only comes back for the next Major. */
export const WELCOME_MAX_AGE_MS = 180 * DAY_MS;

/**
 * One entry per achievement unlocked since launch (capped at maxAgeMs like the
 * coin), plus one entry for everything earned before launch: the Cologne
 * accounts' retroactive haul ("Your achievements from IEM Cologne 2026"). The welcome opens /phatt-id, where they
 * can go through it at their own pace (Brandon 10/24: a notification, not a
 * popup over the page). The rest land on the achievement list on the profile.
 */
export function achievementEntries(
  unlocks: readonly AchievementUnlockInput[],
  profileHref: string,
  nowMs: number,
  opts: { prelaunchXp?: number; prelaunchMajor?: string | null; maxAgeMs?: number; launchMs?: number } = {},
): Omit<NotifEntry, "isNew" | "readAt">[] {
  const { prelaunchXp, prelaunchMajor, maxAgeMs = 30 * DAY_MS, launchMs = ACHIEVEMENTS_LAUNCH_MS } = opts;
  const out: Omit<NotifEntry, "isNew" | "readAt">[] = [];
  const href = `${profileHref}#achievements`;
  const before = unlocks.filter((u) => u.atMs < launchMs);
  if (before.length > 0 && launchMs <= nowMs && nowMs - launchMs <= WELCOME_MAX_AGE_MS) {
    const n = before.length;
    const haul = `${n} achievement${n === 1 ? "" : "s"}${prelaunchXp ? ` and ${prelaunchXp.toLocaleString("en-US")} XP` : ""}`;
    out.push({
      id: "ach:launch",
      kind: "achievement",
      icon: "📌",
      title: `Your achievements from ${prelaunchMajor ?? "the last Major"}`,
      body: `Your calls there earned ${haul}. Open it to see them all.`,
      href: "/phatt-id",
      atMs: launchMs,
    });
  }
  for (const u of unlocks) {
    if (u.atMs < launchMs || u.atMs > nowMs || nowMs - u.atMs > maxAgeMs) continue;
    out.push({
      id: `ach:${u.key}`,
      kind: "achievement",
      icon: "📌",
      title: `Achievement unlocked: ${u.name}`,
      body: "Its pin is on your profile, and a new banner photo is waiting in Settings.",
      href,
      atMs: u.atMs,
    });
  }
  return out;
}

// ── ASSEMBLY ─────────────────────────────────────────────────────────────────

/**
 * Merge all notification kinds into one feed: unread (new) first, then most
 * recent. Read state is applied from the ReadContext (#1237). Capped at
 * `limit` items; the caller gets `total` to know how many were available
 * before slicing (drives the "See all" badge on the bell + the "showing N of
 * M" copy on the inbox page).
 */
export function assembleFeed(
  rawEntries: readonly Omit<NotifEntry, "isNew" | "readAt">[],
  rc: ReadContext,
  limit: number = DEFAULT_LIMIT,
  nowMs: number = Date.now(),
): FeedView {
  // Drop deleted entries, apply read state; sort and slice after. Stable secondary order on
  // atMs keeps tie-breaks deterministic across the bell and the inbox page.
  const items: NotifEntry[] = rawEntries.filter((r) => !isDismissed(r, rc)).map((r) => withReadState(r, rc));
  items.sort(
    (a, b) => Number(b.isNew) - Number(a.isNew) || b.atMs - a.atMs || a.id.localeCompare(b.id),
  );
  const unread = items.reduce((n, e) => n + (e.isNew ? 1 : 0), 0);
  return {
    unread,
    total: items.length,
    generatedAtMs: nowMs,
    items: items.slice(0, Math.max(0, limit)),
  };
}
