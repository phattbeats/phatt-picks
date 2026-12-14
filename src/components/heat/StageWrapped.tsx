"use client";

import { Component, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  buildPlaceholderSlides,
  clampIndex,
  deckReducer,
  initialDeckState,
  progressLabel,
  resolveAutoAdvanceMs,
  wrappedSeenKey,
  WRAPPED_TRACKS,
  type DeckState,
  type WrappedSlide,
} from "@/lib/stage-wrapped-core";
import { TeamLogo } from "@/components/ui/TeamLogo";
import { StageLogo } from "@/components/heat/StageLogo";

/**
 * Stage Wrapped (#1052) — the reusable popup + click-through slide deck shell.
 *
 * This file is the *shell only*. It reuses the body-portal bottom-sheet pattern
 * and corner accents from `SpotlightModal`/`TeamStatsDrawer`, and the
 * one-time-per-stage dismissal idea from `HowToPlayAnnounce` (localStorage,
 * here keyed by event+stage). Slide *content* is data-driven (`WrappedSlide[]`)
 * so sibling content issues just supply data.
 *
 * Three pieces are exported:
 *   - <StageWrapped>          the controlled deck modal (open/onClose/slides)
 *   - <StageWrappedAnnounce>  self-contained auto-open-once-per-stage launcher
 *   - replayStageWrapped()    fire to re-open the deck from anywhere (header link)
 */

/* ------------------------------------------------------------------ */
/* Replay bus — lets a "replay" entry point anywhere re-open the deck   */
/* without prop-drilling through the page tree.                         */
/* ------------------------------------------------------------------ */

const REPLAY_EVENT = "stage-wrapped:replay";

/**
 * Ironclad guard (#1274): the Wrapped deck is the only thing that auto-opens
 * app-wide, so a render fault inside it must NEVER take down the page (a white
 * screen would block the whole app — exactly the class of failure #1269
 * fought). If the deck throws, we render nothing and the rest of the app is
 * untouched.
 */
class WrappedBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* swallowed on purpose — the recap is non-essential chrome */
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Fire from any "Replay the recap" button; the matching launcher re-opens. */
export function replayStageWrapped(stageKey: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(REPLAY_EVENT, { detail: { stageKey } }));
}

/* ------------------------------------------------------------------ */
/* The controlled deck modal                                            */
/* ------------------------------------------------------------------ */

interface StageWrappedProps {
  open: boolean;
  onClose: () => void;
  /** Ordered slides. Empty + not loading => graceful "nothing yet" card. */
  slides: WrappedSlide[];
  /** Deck title for the eyebrow/aria, e.g. "Stage I". */
  title?: string;
  /** Show the loading skeleton instead of slides. */
  loading?: boolean;
}

const SWIPE_THRESHOLD = 44; // px of horizontal travel to count as a swipe
// Tab-trap target set: anything tabbable inside the panel.
const FOCUSABLE_SEL =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Reactive `prefers-reduced-motion` read, so auto-advance can stand down. */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function StageWrapped({ open, onClose, slides, title = "Stage", loading = false }: StageWrappedProps) {
  const count = slides.length;
  const [state, dispatch] = useReducer(deckReducer, count, initialDeckState);
  const reducedMotion = usePrefersReducedMotion();

  // Rebuild the cursor whenever the deck identity changes or it (re)opens, so a
  // replay always starts from slide 1 and a swapped-in deck doesn't keep a stale
  // index. Keyed on count + first/last id to catch content swaps. The reset
  // action also clears the sticky "user-controlled" flag.
  const deckSig = `${count}:${slides[0]?.id ?? ""}:${slides[count - 1]?.id ?? ""}`;
  useEffect(() => {
    dispatch({ type: "reset", count });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckSig, open]);

  // The reducer only re-clamps in the effect above, which runs *after* render;
  // derive the displayed cursor from the live `count` so a deck that shrinks
  // while open can never index past its slides for that transient frame.
  const safeIndex = clampIndex(state.index, count);
  const view: DeckState = { index: safeIndex, count };
  const first = safeIndex <= 0;
  const last = count === 0 || safeIndex >= count - 1;
  const current = slides[safeIndex];

  // The live segment's fill races the active slide's auto-advance; null when the
  // deck is waiting on the user (so the segment just reads as fully-elapsed).
  const autoMs = resolveAutoAdvanceMs(current, { reducedMotion, userControlled: !!state.controlled });

  // Auto-advance (timer) — plain `next`, never marks the deck user-controlled.
  const goNext = useCallback(() => {
    if (count === 0 || state.index >= count - 1) {
      onClose();
      return;
    }
    dispatch({ type: "next" });
  }, [count, state.index, onClose]);

  // Manual paging carries `user: true` so the reducer flags control and
  // auto-advance steps aside for the rest of the deck.
  const userNext = useCallback(() => {
    if (count === 0 || state.index >= count - 1) {
      onClose();
      return;
    }
    dispatch({ type: "next", user: true });
  }, [count, state.index, onClose]);
  const userPrev = useCallback(() => dispatch({ type: "prev", user: true }), []);
  const userGoto = useCallback((index: number) => dispatch({ type: "goto", index, user: true }), []);

  const panelRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // PHA-5871: shrink the slide just enough to fit the stage without scrolling.
  useFitSlide(panelRef, stageRef, open && !loading ? (current?.id ?? "empty") : null);

  // Optional epic soundtrack (#1054). Off by default — the deck auto-opens
  // without a user gesture, and browsers block autoplay-with-sound there, so we
  // never blare uninvited. One tap on the sound toggle starts the (looping)
  // royalty-free theme; closing the deck stops it.
  const audioRef = useRef<HTMLAudioElement>(null);
  const [soundOn, setSoundOn] = useState(false);
  // Which backing track is selected (#1274 — multiple moods, see WRAPPED_TRACKS).
  const [trackIndex, setTrackIndex] = useState(0);
  const track = WRAPPED_TRACKS[trackIndex] ?? WRAPPED_TRACKS[0];
  const toggleSound = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    setSoundOn((on) => {
      if (on) {
        el.pause();
        return false;
      }
      el.volume = 0.55;
      void el.play().catch(() => {});
      return true;
    });
  }, []);
  // Cycle to the next mood. If sound is already on, swap the source and keep
  // playing from the top of the new track; if it's off, just arm the choice.
  const cycleTrack = useCallback(() => {
    setTrackIndex((i) => (i + 1) % WRAPPED_TRACKS.length);
  }, []);
  // When the track changes mid-play, reload the <audio> to the new src and
  // resume (the src prop change alone doesn't restart a playing element).
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.load();
    if (soundOn) {
      el.volume = 0.55;
      void el.play().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackIndex]);
  // Stop + reset the track whenever the deck closes.
  useEffect(() => {
    if (open) return;
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setSoundOn(false);
  }, [open]);

  // Keyboard: arrows page, Escape closes, Tab is trapped inside the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "ArrowRight") {
        userNext();
        return;
      }
      if (e.key === "ArrowLeft") {
        userPrev();
        return;
      }
      if (e.key === "Tab") {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SEL)).filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focusables.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }
        const firstEl = focusables[0];
        const lastEl = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === firstEl || active === panel)) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && active === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, userNext, userPrev]);

  // Optional per-slide auto-advance. Stands down for reduced-motion and once the
  // viewer takes manual control. Cleared on slide change / close / unmount.
  useEffect(() => {
    if (!open || loading || autoMs == null) return;
    const t = setTimeout(goNext, autoMs);
    return () => clearTimeout(t);
  }, [open, loading, autoMs, goNext]);

  // Lock body scroll while the deck is open (it's a full takeover on mobile).
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Focus management: pull focus into the panel on open, restore it on close so
  // keyboard users aren't dropped into the (inert) page behind the takeover.
  useEffect(() => {
    if (!open) return;
    const restoreTo = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => {
      restoreTo?.focus?.();
    };
  }, [open]);

  // Touch swipe — requires a dominantly-horizontal gesture so a vertical flick
  // (or a scroll that drifts sideways) can't page the deck.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.changedTouches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = (t?.clientX ?? start.x) - start.x;
    const dy = (t?.clientY ?? start.y) - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0) userNext();
    else userPrev();
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="tsd-backdrop sw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} Wrapped`}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="tsd-panel sw-panel"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >

        {/* Royalty-free soundtrack — Kevin MacLeod (CC-BY 3.0). Multiple moods
            (#1274): the sound button plays/mutes; the mood button cycles
            epic → bittersweet → somber. `key` remounts the element on track
            change so the new src is picked up cleanly. */}
        <audio key={track.id} ref={audioRef} src={track.src} loop preload="none" aria-hidden="true" />
        <div className="sw-audio">
          <button
            className={`sw-sound${soundOn ? " on" : ""}`}
            type="button"
            aria-pressed={soundOn}
            aria-label={soundOn ? "Mute soundtrack" : `Play soundtrack — ${track.title}`}
            title={soundOn ? "Mute" : `Play soundtrack — ${track.credit}`}
            onClick={toggleSound}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
              {soundOn ? (
                <>
                  <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                  <path d="M18.5 5.5a9 9 0 0 1 0 13" />
                </>
              ) : (
                <line x1="16" y1="9" x2="22" y2="15" />
              )}
              {!soundOn && <line x1="22" y1="9" x2="16" y2="15" />}
            </svg>
            <span className="sw-audio-lbl">{soundOn ? "Sound on" : "Music"}</span>
          </button>
          {/* Mood cycle — only worth showing when there's more than one track. */}
          {WRAPPED_TRACKS.length > 1 && (
            <button
              className="sw-track"
              type="button"
              aria-label={`Change soundtrack mood (now: ${track.title} — ${track.mood})`}
              title={`${track.title} — ${track.mood}. Tap for the next mood.`}
              onClick={cycleTrack}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M17 1l4 4-4 4" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <path d="M7 23l-4-4 4-4" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
              <span className="sw-audio-lbl">{track.mood}</span>
            </button>
          )}
        </div>

        <button className="tsd-close" type="button" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        {/* Progress dots */}
        {count > 0 && !loading && (
          <div className="sw-dots" role="tablist" aria-label="Slides">
            {slides.map((s, i) => {
              const isOn = i === safeIndex;
              const ticking = isOn && autoMs != null;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={isOn}
                  aria-label={`Slide ${i + 1} of ${count}`}
                  className={`sw-dot${isOn ? " on" : ""}${i < safeIndex ? " past" : ""}${ticking ? " auto" : ""}`}
                  style={ticking ? ({ "--sw-fill-ms": `${autoMs}ms` } as React.CSSProperties) : undefined}
                  onClick={() => userGoto(i)}
                >
                  <span className="sw-dot-fill" />
                </button>
              );
            })}
          </div>
        )}

        {/* Stage */}
        <div className="sw-stage" ref={stageRef}>
          {loading ? (
            <SkeletonSlide />
          ) : count === 0 ? (
            <EmptySlide title={title} />
          ) : (
            // key=index remounts the card so the entrance animation re-fires.
            <SlideCard key={current.id} slide={current} />
          )}
        </div>

        {/* Footer controls */}
        {!loading && count > 0 && (
          <div className="sw-controls">
            <button
              type="button"
              className="sw-nav"
              onClick={userPrev}
              disabled={first}
              aria-label="Previous slide"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              Back
            </button>
            <span className="sw-count">{progressLabel(view)}</span>
            <button type="button" className="sw-nav primary" onClick={userNext} aria-label={last ? "Finish" : "Next slide"}>
              {last ? "Done" : "Next"}
              {!last && (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              )}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Fit-to-stage (PHA-5871)                                              */
/* ------------------------------------------------------------------ */

/** Smallest scale a slide is shrunk to before the stage is left to scroll.
 *  Below this the body copy stops being comfortable to read on a phone. */
const FIT_MIN_SCALE = 0.86;

/**
 * A recap is a takeover, not a scroll: every slide should sit whole between
 * the progress row and the Back/Next bar. Slides vary (photo band, logos,
 * figure, a body of any length, QR, two buttons) and so do screens, so the
 * CSS can only get close. This measures the mounted slide against the stage
 * and, when it overflows, zooms the whole card down by the smallest amount
 * that makes it fit (a binary search between FIT_MIN_SCALE and 1). `zoom`
 * re-flows text at the smaller size, so lines re-wrap rather than blur.
 *
 * A slide that fits marks the panel `sw-fits`, which stops the stage from
 * scrolling at all. If even the floor does not fit (a very short viewport),
 * the stage scrolls as before and the panel gets `sw-more` while there is
 * content below the fold, which shows the fade + chevron over the controls.
 *
 * Runs before paint on every slide change, and again on resize and once the
 * web fonts land (the display face changes line breaks).
 */
function useFitSlide(
  panelRef: RefObject<HTMLDivElement | null>,
  stageRef: RefObject<HTMLDivElement | null>,
  slideKey: string | null,
) {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const panel = panelRef.current;
    if (!stage || !panel || slideKey == null) return;
    let cancelled = false;

    const overflows = () => stage.scrollHeight > stage.clientHeight + 1;
    // Only meaningful while the stage is allowed to scroll (no `sw-fits`).
    const markMore = () => {
      const more =
        !panel.classList.contains("sw-fits") && stage.scrollTop + stage.clientHeight < stage.scrollHeight - 4;
      panel.classList.toggle("sw-more", more);
    };
    const fit = () => {
      if (cancelled) return;
      const slide = stage.querySelector<HTMLElement>(".sw-slide");
      if (!slide) return;
      const setScale = (k: number) => {
        slide.style.setProperty("zoom", k >= 1 ? "" : k.toFixed(3));
      };
      // The entrance animation starts each element translated 14px down, and a
      // transformed child counts toward the stage's scrollHeight, so a slide
      // measured mid-entrance always "overflows". Jump the animations to their
      // settled end state for the measurement, then put them back.
      const anims = typeof slide.getAnimations === "function" ? slide.getAnimations({ subtree: true }) : [];
      const resume: Array<[Animation, Animation["currentTime"]]> = [];
      for (const a of anims) {
        if (a.playState !== "running") continue;
        const at = a.currentTime;
        try {
          a.finish();
          resume.push([a, at]);
        } catch {
          /* an endless animation cannot be finished; it is not an entrance */
        }
      }
      setScale(1);
      if (overflows()) {
        let lo = FIT_MIN_SCALE;
        let hi = 1;
        setScale(lo);
        if (!overflows()) {
          for (let i = 0; i < 5; i++) {
            const mid = (lo + hi) / 2;
            setScale(mid);
            if (overflows()) hi = mid;
            else lo = mid;
          }
          setScale(lo);
        }
      }
      // A slide that fits locks the stage (see `.sw-fits`): the entrance
      // animation's 14px start offset otherwise lingers as a few px of
      // scrollable nothing under a slide that needs no scrolling.
      panel.classList.toggle("sw-fits", !overflows());
      markMore();
      for (const [a, at] of resume) a.currentTime = at;
    };

    stage.scrollTop = 0;
    fit();
    window.addEventListener("resize", fit);
    stage.addEventListener("scroll", markMore, { passive: true });
    void document.fonts?.ready.then(fit);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", fit);
      stage.removeEventListener("scroll", markMore);
      panel.classList.remove("sw-more", "sw-fits");
    };
  }, [panelRef, stageRef, slideKey]);
}

/* ------------------------------------------------------------------ */
/* Slide renderers                                                      */
/* ------------------------------------------------------------------ */

/**
 * The documentary photo band (#1274 "dank HLTV photo" twist). If the image
 * fails to load it hides itself rather than leaving a broken-image icon — this
 * is what lets us *reserve a spot* for a still that isn't licensed/dropped in
 * yet (e.g. the magixx 1v4 reaction): author the beat now, drop the file into
 * /public/wrapped later, and the band appears with zero code change. Until then
 * the slide's copy + logos carry it.
 */
function PhotoFigure({ photo }: { photo: NonNullable<WrappedSlide["photo"]> }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <figure className="sw-photo">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.src}
        alt={photo.alt}
        style={{ objectPosition: photo.focus ?? "50% 50%" }}
        onError={() => setFailed(true)}
      />
      {photo.credit && <figcaption>{photo.credit}</figcaption>}
    </figure>
  );
}

/**
 * A transparent player portrait (#1274) — the team's marquee, used as the
 * picture for the team slides + player moments. HLTV bodyshots are cut-out
 * WebPs, so they sit as a centered hero over the slide's dark backdrop (no band
 * frame) with a heat glow behind. Hides itself if the image fails to load.
 */
function PlayerPortrait({ portrait }: { portrait: NonNullable<WrappedSlide["portrait"]> }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <figure className="sw-portrait">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={portrait.src} alt={portrait.alt ?? ""} onError={() => setFailed(true)} />
    </figure>
  );
}

/**
 * A looping highlight clip in the band (#1274 — the magixx 1v4). Muted +
 * autoplay + loop + playsInline so it plays unprompted on mobile; only mounts
 * for the active slide (the deck renders one SlideCard at a time, keyed by id),
 * so no off-screen clip ever loads. The `muted` *property* is forced via ref —
 * the attribute alone doesn't reliably satisfy autoplay policies — and a blocked
 * play() or a load error falls back to the poster still, never an empty band.
 */
function VideoFigure({ video }: { video: NonNullable<WrappedSlide["video"]> }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = true;
    void el.play?.().catch(() => {
      /* autoplay blocked — the poster stays; no throw, deck unaffected */
    });
  }, []);
  if (failed) {
    return video.poster ? (
      <figure className="sw-photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={video.poster} alt={video.alt ?? ""} />
        {video.credit && <figcaption>{video.credit}</figcaption>}
      </figure>
    ) : null;
  }
  return (
    <figure className="sw-photo sw-video">
      <video
        ref={ref}
        src={video.src}
        poster={video.poster}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-label={video.alt ?? "Highlight clip"}
        onError={() => setFailed(true)}
      />
      {video.credit && <figcaption>{video.credit}</figcaption>}
    </figure>
  );
}

function SlideCard({ slide }: { slide: WrappedSlide }) {
  const logos = slide.teamLogos ?? [];
  const badge = slide.stageBadge;
  return (
    <div className={`sw-slide sw-kind-${slide.kind} sw-enter`}>
      {/* Band: a looping clip (magixx 1v4) → else a player portrait (the team's
          marquee, #1274) → else the documentary still. */}
      {slide.video ? (
        <VideoFigure video={slide.video} />
      ) : slide.portrait ? (
        <PlayerPortrait portrait={slide.portrait} />
      ) : (
        slide.photo && <PhotoFigure photo={slide.photo} />
      )}
      {/* Brand mark (major / game logo) — cover + closer slides. Smaller when a
          stage badge is the hero so the STAGE logo leads. */}
      {slide.brandLogo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={`sw-brand${badge ? " small" : ""}${slide.brandLogo.invert ? " invert" : ""}`}
          src={slide.brandLogo.src}
          alt={slide.brandLogo.alt}
        />
      )}
      {/* Stage logo (HEAT v3 lockup) — the hero mark; replaces the plain eyebrow. */}
      {badge ? (
        <div className="sw-badge">
          <StageLogo numeral={badge.numeral} label={badge.label} sub={badge.sub} />
        </div>
      ) : (
        false /* eyebrow pill removed (#1274, Brandon: superfluous card "title") */ && null
      )}
      {/* Team logos — matchups / clinchers. One logo centred; two flank a "vs". */}
      {logos.length > 0 && (
        <div className="sw-logos">
          {logos.map((t, i) => (
            <span key={`${t.name}-${i}`} className="sw-logo">
              {i > 0 && (
                <span className="sw-vs" aria-hidden="true">
                  {logos.length === 2 ? "vs" : "·"}
                </span>
              )}
              <TeamLogo tiers={t.tiers} teamName={t.name} size={72} />
            </span>
          ))}
        </div>
      )}
      {/* Player avatar — personal slides. */}
      {slide.avatar && <SlideAvatar avatar={slide.avatar} />}
      {slide.figure != null && (
        <div className="sw-figure font-display" aria-hidden={!slide.figureCaption}>
          {slide.figure}
        </div>
      )}
      {slide.figureCaption && <p className="sw-figcap">{slide.figureCaption}</p>}
      <h3 className="sw-headline font-display">{slide.headline}</h3>
      {/* Personal reward — the viewer's pick matched this narrative moment. */}
      {slide.calledIt && (
        <div className="sw-calledit">
          <span className="sw-calledit-l">✓ {slide.calledIt.label}</span>
          {slide.calledIt.sub && <span className="sw-calledit-s">{slide.calledIt.sub}</span>}
        </div>
      )}
      {slide.body && <p className="sw-body">{slide.body}</p>}
      {slide.qr && (
        <figure className="sw-qr">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slide.qr.src} alt={slide.qr.alt} width={132} height={132} />
          {slide.qr.caption && <figcaption>{slide.qr.caption}</figcaption>}
        </figure>
      )}
      {slide.cta && (
        <a className="sw-cta" href={slide.cta.href}>
          {slide.cta.label}
        </a>
      )}
      {slide.secondaryCta && (
        <a className="sw-cta ghost" href={slide.secondaryCta.href}>
          {slide.secondaryCta.label}
        </a>
      )}
    </div>
  );
}

/** Circular viewer avatar; falls back to initials when there's no image. */
function SlideAvatar({ avatar }: { avatar: NonNullable<WrappedSlide["avatar"]> }) {
  const initials = avatar.label
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2) || "?";
  const size = 64;
  if (avatar.src) {
    return (
      <div className="sw-avatar">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={avatar.src} alt={avatar.label} width={size} height={size} />
      </div>
    );
  }
  return (
    <div className="sw-avatar" aria-label={avatar.label} title={avatar.label}>
      <span>{initials}</span>
    </div>
  );
}

function SkeletonSlide() {
  return (
    <div className="sw-slide sw-skeleton" aria-busy="true" aria-label="Loading recap">
      <span className="sw-sk-line sw-sk-eyebrow" />
      <span className="sw-sk-line sw-sk-fig" />
      <span className="sw-sk-line sw-sk-head" />
      <span className="sw-sk-line sw-sk-body" />
      <span className="sw-sk-line sw-sk-body short" />
    </div>
  );
}

function EmptySlide({ title }: { title: string }) {
  return (
    <div className="sw-slide sw-empty sw-enter">
      <span className="sw-eyebrow">{title} · Wrapped</span>
      <h3 className="sw-headline font-display">Nothing to wrap yet.</h3>
      <p className="sw-body">
        This stage&apos;s recap lands once it resolves. Check back when the games are in.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Self-contained auto-open-once-per-stage launcher                     */
/* ------------------------------------------------------------------ */

interface AnnounceProps {
  /** Stable per-stage id (event:section), from `stageWrappedKey`. */
  stageKey: string;
  /** Event + section ids for the localStorage seen-key. */
  eventId: number | string;
  sectionId: number | string;
  /** Deck content version for the seen-key (PHA-5862); above 1 re-opens once for devices that saw an earlier version. */
  contentVersion?: number;
  /** Ordered slides; when omitted the placeholder deck is shown. */
  slides?: WrappedSlide[];
  /** Deck title, e.g. "Stage I". */
  title?: string;
  /**
   * Only auto-open once the stage has actually resolved. Defaults to true so a
   * caller that only renders the launcher post-resolve gets the popup; pass
   * false to keep it replay-only.
   */
  resolved?: boolean;
  /** Show the loading skeleton (data still fetching). */
  loading?: boolean;
  /**
   * Force the deck open once on mount, bypassing the once-per-stage seen-flag.
   * Set when the viewer arrived via the recap notification deep-link
   * (`/reveal/<id>?wrapped=1`) so the cinematic recap re-opens even on a device
   * that already dismissed the auto-popup (#1245 follow-up).
   */
  forceOpen?: boolean;
  /**
   * Opt-in app-wide auto-open (#1274 — the Major Wrapped finale). OFF by
   * default so stage recaps stay explicit-intent only (#1269). When true the
   * deck pops once per viewer, but IRONCLAD against the prior mobile-freeze:
   * the open is deferred to idle (never blocks first paint / site access), the
   * seen-flag is stamped before opening (a reload never re-pops), and the deck
   * itself carries no GPU blur (#1269) and fits mobile (#1276). A render
   * fault is swallowed by the boundary below, so it can never block the app.
   */
  autoOpen?: boolean;
}

/**
 * Drop-in launcher that mirrors `HowToPlayAnnounce`: opens the deck on explicit
 * intent (notification deep-link `forceOpen`, or a replay event), and — when
 * `autoOpen` is set — pops it once per viewer, deferred to idle so it never
 * blocks the page.
 */
export function StageWrappedAnnounce({
  stageKey,
  eventId,
  sectionId,
  contentVersion,
  slides,
  title = "Stage",
  resolved = true,
  loading = false,
  forceOpen = false,
  autoOpen = false,
}: AnnounceProps) {
  const [open, setOpen] = useState(false);
  const deck = slides ?? buildPlaceholderSlides(title);
  const seenKey = wrappedSeenKey(eventId, sectionId, contentVersion);

  // App-wide auto-open is OFF for stage recaps (#1269): popping the full-screen
  // animated takeover unprompted on login froze low-end Android. It returns ONLY
  // as an explicit opt-in for the Major Wrapped finale (`autoOpen`), and even
  // then it is deferred + once-per-viewer + boundary-guarded (see below), and
  // the deck no longer carries the GPU blur that caused the freeze. Stage recaps
  // still open only via explicit intent (notification deep-link / replay button).
  const autoRef = useRef(false);
  useEffect(() => {
    if (!autoOpen || !resolved || loading || autoRef.current) return;
    let seen = false;
    try {
      seen = localStorage.getItem(seenKey) === "1";
    } catch {
      /* storage blocked — treat as unseen, still open once below */
    }
    if (seen) return;
    autoRef.current = true;
    // Defer to idle so the popup NEVER blocks first paint or access to the app
    // (the prior freeze blocked the whole site). Falls back to a short timeout.
    const ric: (cb: () => void) => number =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (cb) => (window as unknown as { requestIdleCallback: (c: () => void, o?: { timeout: number }) => number }).requestIdleCallback(cb, { timeout: 1500 })
        : (cb) => window.setTimeout(cb, 400);
    const cancel: (id: number) => void =
      typeof window !== "undefined" && "cancelIdleCallback" in window
        ? (id) => (window as unknown as { cancelIdleCallback: (i: number) => void }).cancelIdleCallback(id)
        : (id) => window.clearTimeout(id);
    const id = ric(() => {
      // Stamp BEFORE opening so a reload mid-deck never re-pops.
      try {
        localStorage.setItem(seenKey, "1");
      } catch {
        /* ignore */
      }
      setOpen(true);
    });
    return () => cancel(id);
  }, [autoOpen, resolved, loading, seenKey]);

  // Deep-link force-open (#1245 follow-up): the recap notification lands here
  // with ?wrapped=1, so open the deck once even if this device already saw it.
  // Still stamp the seen-flag (harmless now that auto-open is gone) so any other
  // mount of this same stage stays consistent.
  const forcedRef = useRef(false);
  useEffect(() => {
    if (!forceOpen || loading || forcedRef.current) return;
    forcedRef.current = true;
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* storage blocked — still open below */
    }
    setOpen(true);
  }, [forceOpen, loading, seenKey]);

  // Replay from any entry point re-opens regardless of seen-state.
  useEffect(() => {
    const onReplay = (e: Event) => {
      const detail = (e as CustomEvent<{ stageKey?: string }>).detail;
      if (!detail || detail.stageKey === stageKey) setOpen(true);
    };
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, [stageKey]);

  const close = useCallback(() => {
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
  }, [seenKey]);

  return (
    <WrappedBoundary>
      <StageWrapped open={open} onClose={close} slides={deck} title={title} loading={loading} />
    </WrappedBoundary>
  );
}
