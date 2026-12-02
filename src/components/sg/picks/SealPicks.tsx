"use client";

/**
 * "Seal picks" — a player's opt-in HOTLINE commitment on one stage
 * (pick-lock-core). Deliberately NOT called "lock": the amber "Lock in & sync"
 * is the Valve push and "Locked" is the stage itself. Sealing freezes your calls
 * here and lets you choose who sees them before the stage locks:
 *
 *   Public — everyone can see your calls now.
 *   Hidden — revealed when the stage locks, like everyone else's.
 *
 * Hidden → public is offered afterwards; public can't go back to hidden.
 * Each stage gets ONE swap (PHA-5641): unseal once while the stage is open,
 * fix the calls, reseal; the reseal is final. Players read "seal" as a soft
 * save, so the sheet now says plainly that it freezes the calls and requires an
 * explicit "I understand" tick before anything is written.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LockIcon } from "@/components/ui/LockIcon";
import type { SealView, SealVisibility } from "@/lib/pick-lock-core";

declare global {
  interface Window {
    __hlTrack?: (name: string, label?: string) => void;
  }
}

export function EyeIcon({ off = false, size = 14 }: { off?: boolean; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <line x1="3" y1="3" x2="21" y2="21" />}
    </svg>
  );
}

const ERRORS: Record<string, string> = {
  stage_locked: "This stage has locked — there's nothing left to change.",
  incomplete: "Make every call first — only a full set can be sealed.",
  already_sealed: "These picks are already sealed. Reload to see them.",
  public_is_final: "Public seals can't go back to hidden.",
  not_sealed: "Nothing sealed yet. Reload to see the latest.",
  seal_is_final: "You've already used your one swap on this stage. This seal is final.",
  reseal_must_be_public: "These calls were public before your swap, so they have to be resealed public.",
  bad_origin: "Request blocked — reload and try again.",
};

/** Status line for the action bar once sealed. */
export function sealStatusText(seal: SealView): string {
  if (seal.steamDiverged) return "Sealed · changed in-game since";
  const base = seal.visibility === "public" ? "Sealed · everyone can see these calls" : "Sealed · hidden till the stage locks";
  return `${base} · ${seal.swapped ? "final" : "1 swap left"}`;
}

export function SealBadge({ seal }: { seal: SealView }) {
  const pub = seal.visibility === "public";
  return (
    <span className={`sgs-badge${pub ? " pub" : ""}`} title={pub ? "Everyone can see these calls" : "Revealed when the stage locks"}>
      <EyeIcon off={!pub} size={12} />
      Sealed · {pub ? "Public" : "Hidden"}
      {seal.swapped ? " · Swapped" : ""}
    </span>
  );
}

type SheetMode = "seal" | "public" | "unseal";

export function SealPicks({
  sectionId,
  stageLabel,
  total,
  ready,
  seal,
  onChange,
  steamLinked,
}: {
  /** Any section in the seal unit (a playoff round seals the whole bracket). */
  sectionId: number;
  stageLabel: string;
  total: number;
  /** Every slot holds a saved call. */
  ready: boolean;
  seal: SealView | null;
  /** null = the one-time swap just unsealed the stage. */
  onChange: (seal: SealView | null) => void;
  steamLinked: boolean;
}) {
  const [mode, setMode] = useState<SheetMode | null>(null);
  // Set after a swap in this session: the reseal is final; a public seal reseals public.
  // (After a reload the server still enforces both and the sheet shows its reason.)
  const [swapped, setSwapped] = useState<{ priorPublic: boolean } | null>(null);
  const close = () => setMode(null);
  const done = (s: SealView | null) => {
    setMode(null);
    onChange(s);
  };

  if (seal) {
    return (
      <span className="sgs-ctl">
        <SealBadge seal={seal} />
        {seal.visibility === "hidden" && (
          <button type="button" className="btn-ghost sgs-btn" onClick={() => setMode("public")}>
            <EyeIcon size={14} />
            <span className="l">Make public</span>
            <span className="s">Go public</span>
          </button>
        )}
        {!seal.swapped && (
          <button
            type="button"
            className="btn-ghost sgs-btn"
            onClick={() => setMode("unseal")}
            title="Unseal once to fix a mistake, then reseal. One swap per stage."
          >
            <LockIcon size={13} />
            <span className="l">Swap picks · 1 left</span>
            <span className="s">Swap</span>
          </button>
        )}
        {mode === "public" && (
          <SealSheet
            mode="public"
            sectionId={sectionId}
            stageLabel={stageLabel}
            total={total}
            steamLinked={steamLinked}
            onClose={close}
            onDone={done}
          />
        )}
        {mode === "unseal" && (
          <SealSheet
            mode="unseal"
            sectionId={sectionId}
            stageLabel={stageLabel}
            total={total}
            steamLinked={steamLinked}
            wasPublic={seal.visibility === "public"}
            onClose={close}
            onDone={(s) => {
              setSwapped({ priorPublic: seal.visibility === "public" });
              done(s);
            }}
          />
        )}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="btn-ghost sgs-btn"
        onClick={() => setMode("seal")}
        disabled={!ready}
        title={ready ? "Seal = freeze these calls in HOTLINE, then choose public or hidden" : "Make every call to seal"}
      >
        <LockIcon size={13} />
        <span className="l">{swapped ? "Reseal picks · final" : "Seal picks"}</span>
        <span className="s">{swapped ? "Reseal" : "Seal"}</span>
      </button>
      {mode === "seal" && (
        <SealSheet
          mode="seal"
          sectionId={sectionId}
          stageLabel={stageLabel}
          total={total}
          steamLinked={steamLinked}
          resealing={swapped}
          onClose={close}
          onDone={done}
        />
      )}
    </>
  );
}

function SealSheet({
  mode,
  sectionId,
  stageLabel,
  total,
  steamLinked,
  resealing = null,
  wasPublic = false,
  onClose,
  onDone,
}: {
  mode: SheetMode;
  sectionId: number;
  stageLabel: string;
  total: number;
  steamLinked: boolean;
  /** This is the reseal after the one-time swap. */
  resealing?: { priorPublic: boolean } | null;
  /** Unseal sheet: the seal being opened is public. */
  wasPublic?: boolean;
  onClose: () => void;
  onDone: (seal: SealView | null) => void;
}) {
  const forcePublic = resealing?.priorPublic === true;
  const [choice, setChoice] = useState<SealVisibility>("public");
  // Sealing and swapping are commitments: both need an explicit tick (PHA-5641).
  const [understood, setUnderstood] = useState(mode === "public");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const visibility: SealVisibility = mode === "public" || forcePublic ? "public" : choice;
    try {
      const res = await fetch("/api/picks/seal", {
        method: mode === "public" ? "PATCH" : mode === "unseal" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sectionId, visibility }),
      });
      const data = (await res.json().catch(() => ({}))) as { seal?: SealView | null; error?: string };
      if (!res.ok || (mode !== "unseal" && !data.seal)) {
        const verb = mode === "unseal" ? "unseal" : "seal";
        setError(ERRORS[data.error ?? ""] ?? `Couldn't ${verb} (${res.status}). Try again.`);
        setBusy(false);
        return;
      }
      if (mode === "unseal") window.__hlTrack?.("pick_unseal", wasPublic ? "public" : "hidden");
      else window.__hlTrack?.("pick_seal", mode === "public" ? "hidden_to_public" : resealing ? `reseal_${visibility}` : visibility);
      onDone(data.seal ?? null);
    } catch {
      setError("Network error — try again.");
      setBusy(false);
    }
  };

  if (typeof document === "undefined") return null;

  const ack =
    mode === "unseal"
      ? "I understand this uses my only swap for this stage."
      : resealing
        ? "I understand this seal is permanent."
        : "I understand my calls can't be changed once sealed (one swap allowed).";

  const label = busy
    ? mode === "unseal"
      ? "Unsealing…"
      : "Sealing…"
    : mode === "public"
      ? "Make public"
      : mode === "unseal"
        ? "Use my swap · unseal"
        : forcePublic || choice === "public"
          ? "Seal · public"
          : "Seal · hidden";

  return createPortal(
    <>
      <div className="sgp-scrim" onClick={busy ? undefined : onClose} aria-hidden="true" />
      <div className="sgs-sheet" role="dialog" aria-modal="true" aria-labelledby="sgs-title">
        {mode === "seal" ? (
          <>
            <span className="eyebrow">
              {resealing ? "Reseal" : "Seal"} · <b>{stageLabel}</b>
            </span>
            <h2 id="sgs-title" className="display">
              {resealing ? "Reseal your calls · final" : "Seal = your calls are locked in"}
            </h2>
            <p>
              Sealing freezes all {total} of your {stageLabel} calls.{" "}
              <b>You can&apos;t change them in HOTLINE after this</b>, even while the stage is still open.
            </p>
            <p>
              {resealing ? (
                <b>You&apos;ve used your one swap on this stage. This seal is permanent.</b>
              ) : (
                <>
                  Sealed by mistake? You get <b>one swap</b> per stage: unseal once before the stage locks, fix your
                  calls and reseal. The reseal is permanent.
                </>
              )}
            </p>
            <div className="sgs-opts" role="radiogroup" aria-label="Who can see your sealed calls">
              <button
                type="button"
                role="radio"
                aria-checked={forcePublic || choice === "public"}
                className={`sgs-opt${forcePublic || choice === "public" ? " on" : ""}`}
                onClick={() => setChoice("public")}
              >
                <span className="ic">
                  <EyeIcon size={18} />
                </span>
                <span className="tx">
                  <b>Public</b>
                  <span>Everyone can see your calls now.</span>
                </span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!forcePublic && choice === "hidden"}
                disabled={forcePublic}
                className={`sgs-opt${!forcePublic && choice === "hidden" ? " on" : ""}`}
                onClick={() => setChoice("hidden")}
              >
                <span className="ic">
                  <EyeIcon off size={18} />
                </span>
                <span className="tx">
                  <b>Hidden</b>
                  <span>{forcePublic ? "Not available: these calls were already public." : "Revealed when the stage locks."}</span>
                </span>
              </button>
            </div>
            <p className="sgs-fine">
              Hidden can be switched to public later. Public can&apos;t go back to hidden.
              {steamLinked && (
                <>
                  {" "}
                  Steam stays the official record: if you change picks in the CS2 client after sealing,
                  HOTLINE keeps this set and marks it <b>changed in-game</b>.
                </>
              )}
            </p>
          </>
        ) : mode === "unseal" ? (
          <>
            <span className="eyebrow">
              One-time swap · <b>{stageLabel}</b>
            </span>
            <h2 id="sgs-title" className="display">
              Unseal to swap picks
            </h2>
            <p>
              This reopens your {stageLabel} calls so you can change them, then seal again.{" "}
              <b>You only get one swap per stage, and your next seal is permanent.</b>
            </p>
            <p className="sgs-fine">
              {wasPublic
                ? "Your calls were public, so the reseal has to be public too, and it is marked Swapped."
                : "Your calls stay hidden while unsealed, like any open stage. The reseal is marked Swapped."}{" "}
              If the stage locks before you reseal, your calls lock as they stand.
            </p>
          </>
        ) : (
          <>
            <span className="eyebrow">
              Sealed · hidden · <b>{stageLabel}</b>
            </span>
            <h2 id="sgs-title" className="display">
              Make your calls public
            </h2>
            <p>
              Everyone will see your {stageLabel} calls right away, before the stage locks.{" "}
              <b>This can&apos;t be switched back.</b>
            </p>
          </>
        )}
        {mode !== "public" && (
          <label className="sgs-ack">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              disabled={busy}
            />
            <span>{ack}</span>
          </label>
        )}
        {error && (
          <p className="sgs-err" role="alert">
            {error}
          </p>
        )}
        <div className="sgs-act">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-solid"
            onClick={submit}
            disabled={busy || !understood}
            aria-busy={busy || undefined}
          >
            {label}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
