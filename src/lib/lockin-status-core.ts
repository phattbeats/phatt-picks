/**
 * Lock-in pill copy — pure, so the verify scripts can assert it (PHA-5798).
 * Mirrors the server WriteResult (picks-write.ts) as the client receives it.
 */

type WriteSkip = "write-disabled" | "no-steam-id" | "no-auth-code" | "no-picks" | "pickem-not-open";

export interface WriteResult {
  ok: boolean;
  synced: number;
  skipped?: WriteSkip;
  degraded?: boolean;
  escalate?: boolean;
  conflict?: boolean;
  bracketConflict?: boolean; // PHA-5798: Valve 412 — an older Steam bracket blocks dependent picks
  rejected?: number;
  status?: number;
  error?: string; // #853: Valve response body for non-200, surfaced into the pill
}

export interface UIState {
  pill: string;
  pillTone: "ok" | "warn" | "error" | "info";
}

export function describeWriteResult(r: WriteResult | null, unsaved: boolean, initiallySynced: boolean): UIState {
  if (!r) {
    // No sync click this session (e.g. a fresh page load). Local edits always
    // win → yellow. Otherwise honor the server's "already on Steam" signal so
    // the button stays green across reloads (#1214 follow-up).
    if (unsaved) return { pill: "Saved locally — not yet on Steam", pillTone: "warn" };
    if (initiallySynced) return { pill: "Synced to Steam", pillTone: "ok" };
    return { pill: "Saved locally", pillTone: "info" };
  }
  if (r.ok && !r.degraded && !r.escalate) {
    // A prior sync fully succeeded — but only call it "synced" while nothing
    // has changed since. Any local edit since then means there are picks not
    // yet on Steam, so fall back to the yellow "needs sync" state.
    return unsaved
      ? { pill: "Saved locally — not yet on Steam", pillTone: "warn" }
      : { pill: `Synced to Steam (${r.synced} pick${r.synced === 1 ? "" : "s"})`, pillTone: "ok" };
  }
  // Pre-open (route 409 `pickem_not_open`, or the library skip).
  if (r.skipped === "pickem-not-open" || r.error === "pickem_not_open") {
    return { pill: "Available when Pick'Em opens", pillTone: "info" };
  }
  if (r.skipped === "no-auth-code") {
    return { pill: "Add your Steam auth code to sync", pillTone: "warn" };
  }
  if (r.skipped === "write-disabled") {
    return { pill: "Steam sync disabled by owner", pillTone: "info" };
  }
  if (r.skipped === "no-picks") {
    return { pill: "Make some picks first", pillTone: "info" };
  }
  if (r.skipped === "no-steam-id") {
    return { pill: "Steam account not linked", pillTone: "warn" };
  }
  // Partial success: some picks landed before the failure. Lead with the
  // synced count so the pill doesn't read as a total wipeout when 8/10 worked.
  const partial = r.synced > 0 ? `${r.synced} synced · ` : "";
  if (r.conflict) {
    // PHA-5647: a swap/rotation Steam couldn't take in this order — not an outage.
    return {
      pill: `${partial}Swap conflict — Steam still has a team in its old slot. Saved locally; tap Lock in to retry`,
      pillTone: "warn",
    };
  }
  if (r.bracketConflict) {
    // PHA-5798: Valve 412 Precondition Failed. Steam is up — an older bracket on
    // Steam (a team advanced past the match being changed) blocks these picks.
    // Not an outage, and a plain retry hits the same wall, so no "retry" prompt.
    const n = r.rejected ?? 1;
    return {
      pill: `${partial}Steam bracket conflict — ${n} pick${n === 1 ? "" : "s"} blocked by an older bracket on Steam. Your picks are saved here`,
      pillTone: "warn",
    };
  }
  if (r.degraded) {
    const detail = r.error ? ` (${r.error.slice(0, 80)})` : "";
    return {
      pill: `${partial}Steam unavailable — saved locally${detail}`,
      pillTone: "warn",
    };
  }
  if (r.escalate) {
    const detail = r.error ? ` — ${r.error}` : "";
    return {
      pill: `${partial}Sync error${r.status ? ` (${r.status})` : ""}${detail}`,
      pillTone: "error",
    };
  }
  return { pill: "Saved locally", pillTone: "info" };
}
