"use client";

/**
 * Playoff hype (PHA-5782). Two moments on the bracket picker:
 *
 *  - HypeCard: the first time you crown a team (per team, per browser, per
 *    event), a ~3s black card: the logo rises out of smoke with the team's
 *    tag line and name, then fades to black. The ~14s hype reel no longer
 *    autoplays here; it plays on demand from the ★ storyline.
 *  - ChampionStrike: crowning your Grand Final winner strikes lightning and
 *    thunder. No "locked" wording: the pick is not locked until it is sealed. Two flashes (under the WCAG three-flash line), bolts, the
 *    logo slammed in, and a synthesized thunderclap (Web Audio, no asset).
 *
 * Both are skippable (tap, Escape) and honour prefers-reduced-motion: no
 * flashes, no shake, no drift, just the logo and a soft glow.
 */

import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { TeamLogo } from "@/components/ui/TeamLogo";
import { resolveLogoTiers } from "@/lib/logos";
import type { TeamDef } from "@/lib/layout";

const seenKey = (eventId: number, pickid: number) => `hotline:hype-seen:${eventId}:${pickid}`;

/** True the first time this browser crowns `pickid` at `eventId`; marks it seen. */
export function claimFirstHype(eventId: number, pickid: number): boolean {
  try {
    const k = seenKey(eventId, pickid);
    if (window.localStorage.getItem(k)) return false;
    window.localStorage.setItem(k, "1");
    return true;
  } catch {
    return false; // storage blocked: never nag on every tap
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

// ── Thunder ────────────────────────────────────────────────────────────────

/** A thunderclap: a bright crack, then a long low rumble. Synthesized noise. */
export function playThunder() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 3.2);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        // Brown noise (integrated white) for the body of the rumble.
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    const now = ctx.currentTime;

    // Crack: short white-noise burst through a highpass.
    const crackBuf = ctx.createBuffer(1, Math.floor(sr * 0.35), sr);
    const cd = crackBuf.getChannelData(0);
    for (let i = 0; i < cd.length; i++) cd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / cd.length, 3);
    const crack = ctx.createBufferSource();
    crack.buffer = crackBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 900;
    const cg = ctx.createGain();
    cg.gain.value = 0.35;
    crack.connect(hp).connect(cg).connect(ctx.destination);
    crack.start(now + 0.05);

    // Rumble: brown noise, lowpass sweeping down, swelling then dying away.
    const rumble = ctx.createBufferSource();
    rumble.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 2.8);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, now);
    rg.gain.exponentialRampToValueAtTime(0.9, now + 0.18);
    rg.gain.setValueAtTime(0.9, now + 0.5);
    rg.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);
    rumble.connect(lp).connect(rg).connect(ctx.destination);
    rumble.start(now + 0.1);
    rumble.onended = () => void ctx.close().catch(() => {});
  } catch {
    // Audio is garnish; never let it break the pick.
  }
}

// ── Champion strike ────────────────────────────────────────────────────────

const STRIKE_MS = 2600;

export function ChampionStrike({
  team,
  accent,
  onDone,
}: {
  team: TeamDef;
  accent: string | null;
  onDone: () => void;
}) {
  const [reduced] = useState(prefersReducedMotion);
  useEscape(onDone);
  useEffect(() => {
    playThunder();
    const t = window.setTimeout(onDone, reduced ? 1600 : STRIKE_MS);
    return () => window.clearTimeout(t);
  }, [onDone, reduced]);

  if (typeof document === "undefined") return null;
  const style = { "--c": accent ?? "var(--heat)" } as CSSProperties;
  return createPortal(
    <div
      className={`hype-strike${reduced ? " reduced" : ""}`}
      style={style}
      role="alert"
      aria-label={`${team.name} crowned as your champion`}
      onClick={onDone}
    >
      <div className="hype-strike-flash" aria-hidden="true" />
      {!reduced && (
        <svg className="hype-bolts" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="b1" d="M58 -2 L46 30 L55 31 L40 62 L50 63 L34 102" />
          <path className="b2" d="M22 -2 L28 18 L21 20 L30 44" />
          <path className="b3" d="M84 -2 L77 22 L84 24 L72 52" />
        </svg>
      )}
      <div className="hype-strike-core">
        <span className="hype-strike-logo">
          <TeamLogo tiers={resolveLogoTiers(team)} teamName={team.name} size={132} />
        </span>
        <span className="hype-strike-eyebrow">Your champion</span>
        <span className="hype-strike-name">{team.name}</span>
      </div>
    </div>,
    document.body,
  );
}

// ── Hype card ──────────────────────────────────────────────────────────────

/**
 * Black screen, smoke, the logo rising with its tag line ("DARK HORSE ·
 * UNDEFEATED") and name, then fade to black. No video: the hype reel lives
 * on the ★ storyline, played on demand (Brandon, PHA-5782).
 */
const CARD_MS = 2600;
const BLACK_MS = 300;

export function HypeCard({
  team,
  tag,
  accent,
  onDone,
}: {
  team: TeamDef;
  tag?: string;
  accent: string | null;
  onDone: () => void;
}) {
  const [black, setBlack] = useState(false);
  const [reduced] = useState(prefersReducedMotion);
  useEscape(onDone);

  useEffect(() => {
    if (black) {
      const t = window.setTimeout(onDone, BLACK_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setBlack(true), reduced ? 2200 : CARD_MS);
    return () => window.clearTimeout(t);
  }, [black, onDone, reduced]);

  if (typeof document === "undefined") return null;
  const style = { "--c": accent ?? "var(--heat)" } as CSSProperties;
  return createPortal(
    <div
      className={`hype-reel${black ? " is-black" : ""}${reduced ? " reduced" : ""}`}
      style={style}
      role="dialog"
      aria-modal="true"
      aria-label={tag ? `${team.name}: ${tag}` : team.name}
      onClick={onDone}
    >
      <div className="hype-reel-outro" aria-hidden="true">
        <div className="hype-smoke">
          <i /><i /><i /><i /><i /><i />
        </div>
        <div className="hype-reel-logo">
          <TeamLogo tiers={resolveLogoTiers(team)} teamName={team.name} size={150} />
          <div className="hype-reel-title">
            {tag && <span className="t">{tag}</span>}
            <span className="n">{team.name}</span>
          </div>
        </div>
        <div className="hype-reel-fade" />
      </div>
      <button type="button" className="hype-skip" onClick={onDone}>
        Skip
      </button>
    </div>,
    document.body,
  );
}
