"use client";

/**
 * The mint moment (PHA-5865): the first time a player opens their own profile
 * after a Grand Final strikes their coin, the room goes dark, the coin drops
 * into the spotlight, a die strike rings out with a flash, and the engraving
 * reads back: metal, serial, final score. Once per player per coin.
 *
 * "Strike it" is a tap so the strike sound has a user gesture to play under
 * (browsers block audio otherwise). The sound is synthesised (struck-plate
 * partials + a thud + a short noise burst): no audio asset to ship.
 *
 * Seen-state lives in localStorage (`hl:minted:<slug>:<playerId>`), so it is
 * once per player per browser. Only coins struck in the last MINT_WINDOW_MS
 * get a moment, so an old Major never replays it. Reduced motion: no drop or
 * shake, the coin simply appears with the flash dimmed.
 */

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { coinArtSrc, coinSerial, type ChallengeCoin } from "@/lib/challenge-coin-core";

const MINT_WINDOW_MS = 30 * 24 * 3600 * 1000;
const key = (slug: string, playerId: string) => `hl:minted:${slug}:${playerId}`;

function strikeSound() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const t0 = ac.currentTime + 0.01;
    const out = ac.createGain();
    out.gain.value = 0.55;
    out.connect(ac.destination);
    // Struck metal disc: inharmonic partials, the high ones dying first.
    const f0 = 1180;
    [1, 2.32, 4.25, 6.63, 9.38].forEach((r, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = "sine";
      o.frequency.value = f0 * r;
      const amp = 0.5 / (i + 1);
      const decay = 1.8 / (1 + i * 0.9);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(amp, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      o.connect(g).connect(out);
      o.start(t0);
      o.stop(t0 + decay + 0.05);
    });
    // The press's thud.
    const th = ac.createOscillator();
    const tg = ac.createGain();
    th.type = "triangle";
    th.frequency.setValueAtTime(140, t0);
    th.frequency.exponentialRampToValueAtTime(45, t0 + 0.18);
    tg.gain.setValueAtTime(0.9, t0);
    tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
    th.connect(tg).connect(out);
    th.start(t0);
    th.stop(t0 + 0.25);
    // Contact click.
    const n = ac.createBuffer(1, Math.round(ac.sampleRate * 0.04), ac.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    const ns = ac.createBufferSource();
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const ng = ac.createGain();
    ng.gain.value = 0.6;
    ns.buffer = n;
    ns.connect(hp).connect(ng).connect(out);
    ns.start(t0);
    setTimeout(() => ac.close().catch(() => {}), 2600);
  } catch {
    /* silent strike */
  }
}

export function CoinMint({ coin, playerId, force = false }: { coin: ChallengeCoin; playerId: string; force?: boolean }) {
  const [phase, setPhase] = useState<"off" | "ready" | "struck">("off");

  // Decided after hydration (storage is client-only), a frame after mount so
  // the page has painted under the overlay.
  useEffect(() => {
    let due = force;
    if (!due) {
      try {
        due = Date.now() - coin.earnedAtMs <= MINT_WINDOW_MS && !localStorage.getItem(key(coin.slug, playerId));
      } catch {
        /* no storage: skip the moment rather than replay it forever */
      }
    }
    if (!due) return;
    const id = requestAnimationFrame(() => setPhase("ready"));
    return () => cancelAnimationFrame(id);
  }, [coin.slug, coin.earnedAtMs, playerId, force]);

  const close = useCallback(() => {
    try {
      localStorage.setItem(key(coin.slug, playerId), String(Date.now()));
    } catch {
      /* ignore */
    }
    setPhase("off");
  }, [coin.slug, playerId]);

  useEffect(() => {
    if (phase === "off") return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, close]);

  const strike = () => {
    setPhase("struck");
    // The sound lands with the coin's impact (the drop is 0.55s).
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setTimeout(strikeSound, reduced ? 0 : 540);
  };

  if (phase === "off" || typeof document === "undefined") return null;
  const short = coin.name.replace(/\s+CS2 Major Championship$/i, "");
  const serial = coinSerial(coin.finish, coin.fieldSize);

  return createPortal(
    <div className={`mint ${phase} ${coin.tier}`} role="dialog" aria-modal="true" aria-label={`Your ${short} coin`}>
      <span className="mint-spot" aria-hidden="true" />
      <span className="mint-flash" aria-hidden="true" />
      <div className="mint-stage">
        <div className="mint-coin">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={coinArtSrc(coin.slug, coin.tier)} alt={`${short} challenge coin, ${coin.tier}`} width={320} height={320} />
          <span className={`cc-finish ${coin.tier}`} aria-hidden="true" />
        </div>
        <span className="mint-shadow" aria-hidden="true" />
      </div>
      <div className="mint-copy">
        {phase === "ready" ? (
          <>
            <span className="eyebrow">The Grand Final is over</span>
            <h2 className="display">Your {short} coin is ready</h2>
            <button type="button" className="mint-btn" onClick={strike} autoFocus>
              Strike it
            </button>
          </>
        ) : (
          <>
            <span className={`coin-collectible-tier ${coin.tier}`}>{coin.tier}</span>
            <h2 className="display">{short}</h2>
            <p className="mint-line">
              {[coin.holder, coin.score != null ? `${coin.score} pts` : null, serial].filter(Boolean).join(" · ")}
            </p>
            <button type="button" className="mint-btn" onClick={close} autoFocus>
              Put it in the case
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
