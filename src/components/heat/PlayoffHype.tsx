"use client";

/**
 * Playoff hype (PHA-5782). Two moments on the bracket picker:
 *
 *  - HypeReel: the first time you crown a team (per team, per browser, per
 *    event), a 20-30s cut of that team's official highlight reel plays full
 *    screen, then the team logo rises out of smoke and the whole thing fades
 *    to black. The clip is the licensed YouTube reel trimmed by start/end (no
 *    re-hosting); the smoke + logo outro is ours, drawn in CSS.
 *  - ChampionStrike: crowning your Grand Final winner locks in with lightning
 *    and thunder. Two flashes (under the WCAG three-flash line), bolts, the
 *    logo slammed in, and a synthesized thunderclap (Web Audio, no asset).
 *
 * Both are skippable (tap, Escape) and honour prefers-reduced-motion: no
 * flashes, no shake, no drift, just the logo and a soft glow.
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { TeamLogo } from "@/components/ui/TeamLogo";
import { resolveLogoTiers } from "@/lib/logos";
import type { TeamDef } from "@/lib/layout";
import type { SpotlightHighlight } from "@/lib/playoff-spotlights";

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
      aria-label={`${team.name} locked in as your champion`}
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
        <span className="hype-strike-lock">Locked in</span>
      </div>
    </div>,
    document.body,
  );
}

// ── Hype reel ──────────────────────────────────────────────────────────────

type YTPlayer = { destroy: () => void };
type YTNamespace = {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      host?: string;
      playerVars: Record<string, string | number>;
      events: {
        onStateChange?: (e: { data: number }) => void;
        onError?: () => void;
      };
    },
  ) => YTPlayer;
};

let ytReady: Promise<YTNamespace> | null = null;
function loadYouTube(): Promise<YTNamespace> {
  const w = window as unknown as { YT?: YTNamespace & { Player?: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
  ytReady ??= new Promise((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (w.YT) resolve(w.YT);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => {
      ytReady = null;
      reject(new Error("yt api"));
    };
    document.head.appendChild(s);
  });
  return ytReady;
}

type Phase = "intro" | "clip" | "outro" | "black";

/** Seconds of reel to play: the authored window, clamped to 15-30s. */
export function reelWindow(h: SpotlightHighlight): { start: number; end: number } {
  const start = h.start ?? 0;
  const want = h.end != null ? h.end - start : 25;
  return { start, end: start + Math.min(30, Math.max(15, want)) };
}

export function HypeReel({
  team,
  tag,
  highlight,
  accent,
  onDone,
}: {
  team: TeamDef;
  tag?: string;
  highlight: SpotlightHighlight;
  accent: string | null;
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [reduced] = useState(prefersReducedMotion);
  const host = useRef<HTMLDivElement>(null);
  useEscape(onDone);

  // Title card → clip.
  useEffect(() => {
    if (phase !== "intro") return;
    // No playable reel: skip straight from the title card to the smoke outro.
    const next: Phase = highlight.kind === "youtube" ? "clip" : "outro";
    const t = window.setTimeout(() => setPhase(next), 1400);
    return () => window.clearTimeout(t);
  }, [phase, highlight]);

  // The clip: YouTube player trimmed to the window. ENDED (or an error, or a
  // stall past the window plus slack) rolls the outro.
  useEffect(() => {
    if (phase !== "clip") return;
    if (!host.current || highlight.kind !== "youtube") {
      const t = window.setTimeout(() => setPhase("outro"), 0);
      return () => window.clearTimeout(t);
    }
    const { start, end } = reelWindow(highlight);
    const el = document.createElement("div");
    host.current.appendChild(el);
    let player: YTPlayer | null = null;
    let cancelled = false;
    const toOutro = () => !cancelled && setPhase("outro");
    // Safety net: never strand the user if the player never reports ENDED.
    let guard = window.setTimeout(toOutro, (end - start + 12) * 1000);
    loadYouTube()
      .then((YT) => {
        if (cancelled) return;
        player = new YT.Player(el, {
          videoId: highlight.src,
          host: "https://www.youtube-nocookie.com",
          playerVars: {
            start,
            end,
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
          },
          events: {
            onStateChange: (e) => {
              if (e.data === 1) {
                // PLAYING: re-arm the guard from the real start.
                window.clearTimeout(guard);
                guard = window.setTimeout(toOutro, (end - start + 4) * 1000);
              }
              if (e.data === 0) toOutro(); // ENDED
            },
            onError: toOutro,
          },
        });
      })
      .catch(toOutro);
    return () => {
      cancelled = true;
      window.clearTimeout(guard);
      try {
        player?.destroy();
      } catch {
        /* already gone */
      }
      el.remove();
    };
  }, [phase, highlight]);

  // Outro: logo out of smoke (~4.2s), then a beat of black, then close.
  useEffect(() => {
    if (phase === "outro") {
      const t = window.setTimeout(() => setPhase("black"), reduced ? 2200 : 4200);
      return () => window.clearTimeout(t);
    }
    if (phase === "black") {
      const t = window.setTimeout(onDone, 700);
      return () => window.clearTimeout(t);
    }
  }, [phase, onDone, reduced]);

  if (typeof document === "undefined") return null;
  const style = { "--c": accent ?? "var(--heat)" } as CSSProperties;
  return createPortal(
    <div
      className={`hype-reel is-${phase}${reduced ? " reduced" : ""}`}
      style={style}
      role="dialog"
      aria-modal="true"
      aria-label={`${team.name} hype reel`}
    >
      <div className="hype-reel-bars" aria-hidden="true" />
      {phase === "intro" && (
        <div className="hype-reel-title">
          {tag && <span className="t">{tag}</span>}
          <span className="n">{team.name}</span>
        </div>
      )}
      <div className="hype-reel-clip" ref={host} aria-hidden={phase !== "clip"} />
      {(phase === "outro" || phase === "black") && (
        <div className="hype-reel-outro" aria-hidden="true">
          <div className="hype-smoke">
            <i /><i /><i /><i /><i /><i />
          </div>
          <span className="hype-reel-logo">
            <TeamLogo tiers={resolveLogoTiers(team)} teamName={team.name} size={168} />
          </span>
          <div className="hype-reel-fade" />
        </div>
      )}
      <button type="button" className="hype-skip" onClick={onDone}>
        Skip
      </button>
      {phase === "clip" && <p className="hype-reel-cap">{highlight.caption}</p>}
    </div>,
    document.body,
  );
}
