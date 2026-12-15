/**
 * push-ledger-core — pure half of the push ledger (PHA-5858): the claim keys
 * and the first-sight recency rule. No DB, so the verify script can prove it.
 *
 * Keys are global and permanent: one row per (kind, event, stage / id) forever.
 */

/** A moment first seen longer ago than this is recorded, not pushed (bounds a first deploy or a long outage). */
export const PUSH_RECENCY_MS = 2 * 24 * 60 * 60_000;

export const stageEndPushKey = (eventId: number, sectionId: number) => `stage-end-push:${eventId}:${sectionId}`;
export const recapPushKey = (eventId: number, sectionId: number) => `recap-push:${eventId}:${sectionId}`;
export const announcementPushKey = (id: string) => `announce-push:${id}`;
export const coinPushKey = (eventId: number) => `coin-push:${eventId}`;
/** Autopilot owner alerts: one durable row per finding, re-claimable every 12h (PHA-5863). */
export const autopilotAlertKey = (eventId: number, findingKey: string) => `autopilot-alert:${eventId}:${findingKey}`;
/** "Discovery dated this stage" owner push, once per section ever (PHA-5863). */
export const litUpPushKey = (eventId: number, sectionId: number) => `litup-push:${eventId}:${sectionId}`;
export const prelockPushKey = (eventId: number, sectionId: number, fireAtMs: number) =>
  `prelock-push:${eventId}:${sectionId}:${fireAtMs}`;

/**
 * Whether a newly claimed moment is still worth a push. `atMs` is when it
 * happened; unknown (null) counts as too old, so a push never goes out for
 * something whose time we can't place.
 */
export function freshEnoughToPush(atMs: number | null, nowMs: number, maxAgeMs: number = PUSH_RECENCY_MS): boolean {
  return atMs != null && Number.isFinite(atMs) && nowMs - atMs <= maxAgeMs;
}
