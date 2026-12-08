"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { TeamLogo } from "@/components/ui/TeamLogo";
import { resolveLogoTiers } from "@/lib/logos";
import type { TeamDef } from "@/lib/layout";
import { teamHref } from "@/components/sg/teams/team-assets";
import { statsForPickid, TEAM_STATS_AS_OF, type TeamStats } from "@/lib/team-stats-core";
import {
  spotlightForPickid,
  teamAccent,
  youtubeEmbedUrl,
  youtubePoster,
} from "@/lib/playoff-spotlights";
// SpotlightMarketLine is canonical in spotlight-odds-core (#1066) — the live
// fetch builds it there; the modal just renders it. Re-exported so existing
// importers of `@/components/ui/SpotlightModal` keep resolving the type.
import type { SpotlightMarketLine } from "@/lib/spotlight-odds-core";
export type { SpotlightMarketLine };

interface Props {
  /** The event whose authored spotlights apply (pickids are per-layout). */
  eventId: number;
  team: TeamDef;
  onClose: () => void;
  /** Live per-stage dossier (#921); preferred over the frozen snapshot. */
  liveStats?: TeamStats;
  liveAsOf?: string;
  /** Live market line for this team's matchup (#1066); omitted until a matchup/odds exist. */
  market?: SpotlightMarketLine;
}

/**
 * Spotlight (#1043), the playoff-grade replacement for the [i] dossier. Once
 * the field narrows to eight, a team is a narrative, not a stat line: who they
 * were before Cologne, what this run made them, an event highlight, and a live
 * market line, with the roster/last-5 "tape" kept one scroll below for the
 * scouts. Falls back gracefully to tape-only when no narrative is authored yet
 * (TBD slots, un-seeded bracket).
 *
 * Built on the same body-portal bottom-sheet pattern as TeamStatsDrawer so it
 * clears the z-index:3 `main.shell` stacking context and the botnav.
 */
export function SpotlightModal({ eventId, team, onClose, liveStats, liveAsOf, market }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const spot = spotlightForPickid(eventId, team.pickid);
  const stats = liveStats ?? statsForPickid(team.pickid);
  const asOf = (liveStats && liveAsOf) || TEAM_STATS_AS_OF;

  // Each spotlight wears the team's own color (#1043 follow-up). The whole
  // panel keys off `--team-accent`; unset → the .spot CSS falls back to --heat.
  const accent = teamAccent(team);
  const accentStyle = accent
    ? ({ "--team-accent": accent } as CSSProperties)
    : undefined;

  // Highlight is tap-to-play: poster first (keeps the modal light on mobile),
  // iframe only mounts on tap, full-match ESL reels are heavy otherwise.
  const [playing, setPlaying] = useState(false);
  const highlight = spot?.highlight;
  const embedUrl = highlight ? youtubeEmbedUrl(highlight) : null;
  const poster = highlight ? youtubePoster(highlight) : null;

  // Fade cue when more content sits below the fold (mirrors the dossier).
  const panelRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const update = () =>
      setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [stats, playing]);

  // Focus management (WCAG 2.4.3): move focus into the dialog on open, trap Tab
  // inside it, and return focus to whatever opened it on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusables = () =>
      panel
        ? Array.from(
            panel.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => el.offsetParent !== null)
        : [];
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    panel?.addEventListener("keydown", onKey);
    return () => {
      panel?.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="tsd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${team.name} storyline`}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className={`tsd-panel spot-panel panel${moreBelow ? " tsd-more-below" : ""}`}
        style={accentStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <button className="tsd-close" type="button" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        {/* Hero */}
        <div className="spot-hero">
          <div className="spot-hero-logo">
            <TeamLogo tiers={resolveLogoTiers(team)} teamName={team.name} size={56} />
          </div>
          <div className="spot-hero-text">
            {spot && (
              <span className="eyebrow spot-eyebrow">{spot.narrative.tag}</span>
            )}
            <h3 className="spot-name display">{team.name}</h3>
            {spot && <p className="spot-seed">{spot.narrative.seedLine}</p>}
          </div>
          {stats?.worldRank != null && (
            <div className="tsd-rank" title={`HLTV world ranking #${stats.worldRank}`}>
              <span className="tsd-rank-num">#{stats.worldRank}</span>
              <span className="tsd-rank-lbl">WORLD</span>
            </div>
          )}
        </div>

        {/* Narrative */}
        {spot && (
          <section className="spot-sec">
            <div className="spot-story">
              {spot.narrative.beats ? (
                // One storyline, not four labelled boxes (PHA-5782): season,
                // this Major, the wire, the crowd, read straight through.
                <div className="spot-beat spot-storyline">
                  <span className="spot-beat-tag now">THE STORYLINE</span>
                  {[
                    spot.narrative.beats.season,
                    spot.narrative.beats.major,
                    spot.narrative.beats.wire,
                    spot.narrative.beats.crowd,
                  ].map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </div>
              ) : (
                <>
                  <div className="spot-beat">
                    <span className="spot-beat-tag">BEFORE</span>
                    <p>{spot.narrative.before}</p>
                  </div>
                  <div className="spot-beat">
                    <span className="spot-beat-tag now">NOW</span>
                    <p>{spot.narrative.during}</p>
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {/* Odds. A playoff team has no opponent until the bracket seeds, so the
            live line can't exist yet; show a "coming soon" state rather than
            hide the section, so the slot reads as intentional (Brandon). */}
        <section className="spot-sec">
          <h4 className="tsd-sec-title">Odds</h4>
          {market ? (
            <>
              <div className="spot-odds">
                <div className="spot-odds-row">
                  <span className="spot-odds-team">{market.teamName}</span>
                  <span className="spot-odds-pct heat">{Math.round(market.teamPct)}%</span>
                </div>
                <div className="spot-odds-bar" aria-hidden="true">
                  <span className="spot-odds-fill" style={{ width: `${market.teamPct}%` }} />
                </div>
                <div className="spot-odds-row dim">
                  <span className="spot-odds-team">{market.oppName}</span>
                  <span className="spot-odds-pct">{Math.round(market.oppPct)}%</span>
                </div>
              </div>
              <div className="spot-odds-foot">
                <span>
                  {market.sourceLabel} · updated {market.updatedLabel}
                </span>
                {market.hltvMatchUrl && (
                  <a href={market.hltvMatchUrl} target="_blank" rel="noopener noreferrer">
                    HLTV match
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M7 17 17 7M9 7h8v8" />
                    </svg>
                  </a>
                )}
              </div>
            </>
          ) : (
            <div className="spot-odds spot-odds-soon">
              <span className="spot-soon-dot" aria-hidden="true" />
              <p className="spot-soon-title">Market predictions coming soon</p>
              <p className="spot-soon-sub">
                Live win odds open once the playoff matchup is set, then refresh hourly.
              </p>
            </div>
          )}
        </section>

        {/* Highlight: our own hype cut when there is one (plays inline on iOS),
            else the tap-to-play YouTube reel. */}
        {spot?.reel ? (
          <section className="spot-sec">
            <h4 className="tsd-sec-title">Hype reel</h4>
            <div className="spot-clip spot-clip-reel">
              <video
                className="spot-clip-frame"
                src={spot.reel}
                controls
                playsInline
                preload="metadata"
                aria-label={`${team.name} hype reel`}
              />
            </div>
          </section>
        ) : (
          highlight && embedUrl && (
          <section className="spot-sec">
            <h4 className="tsd-sec-title">Highlight</h4>
            <div className="spot-clip">
              {playing ? (
                <iframe
                  className="spot-clip-frame"
                  src={`${embedUrl}&autoplay=1`}
                  title={`${team.name} highlight`}
                  allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <button
                  type="button"
                  className="spot-clip-poster"
                  onClick={() => setPlaying(true)}
                  aria-label="Play highlight"
                  style={poster ? { backgroundImage: `url(${poster})` } : undefined}
                >
                  <span className="spot-clip-play" aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                </button>
              )}
            </div>
            <p className="spot-clip-cap">{highlight.caption}</p>
          </section>
          )
        )}

        {/* The tape, roster + last 5 (the old dossier, kept for scouts) */}
        {stats && (
          <>
            <section className="tsd-sec">
              <h4 className="tsd-sec-title">Roster</h4>
              <ul className="tsd-roster">
                {stats.roster.map((p) => (
                  <li key={p.name} className="tsd-player">
                    {p.photo ? (
                      // eslint-disable-next-line @next/next/no-img-element -- signed HLTV CDN URL, plain img avoids the remotePatterns allowlist
                      <img
                        className="tsd-player-av"
                        src={p.photo}
                        alt=""
                        loading="lazy"
                        width={30}
                        height={30}
                      />
                    ) : (
                      <span className="tsd-player-av is-fallback" aria-hidden="true">
                        {p.name.slice(0, 1)}
                      </span>
                    )}
                    <a
                      className="tsd-player-name"
                      href={p.hltvUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {p.name}
                      <svg className="tsd-player-ext" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M7 17 17 7M9 7h8v8" />
                      </svg>
                    </a>
                    <span className={`tsd-player-pos pos-${p.position.toLowerCase()}`}>
                      {p.position}
                    </span>
                    {p.rating != null && (
                      <span className="tsd-player-rating" title="HLTV rating on this team">
                        {p.rating.toFixed(2)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section className="tsd-sec">
              <h4 className="tsd-sec-title">Last 5</h4>
              {stats.recent.length === 0 ? (
                <p className="tsd-empty">No recent matches on file.</p>
              ) : (
                <ul className="tsd-matches">
                  {stats.recent.map((m, i) => (
                    <li
                      key={`${m.date}-${i}`}
                      className={`tsd-match ${m.result === "W" ? "win" : m.result === "L" ? "loss" : "tie"}`}
                    >
                      <span className="tsd-res">{m.result}</span>
                      <span className="tsd-opp">vs {m.opponent}</span>
                      <span className="tsd-score">{m.score}</span>
                      <span className="tsd-date">{m.date}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {!spot && !stats && (
          <p className="tsd-empty">No spotlight on file for this team yet.</p>
        )}

        <div className="spot-links">
          <Link className="btn btn-solid spot-team-link" href={teamHref(team)} prefetch={false}>
            Team page
          </Link>
          {stats?.hltvUrl && (
            <a className="tsd-link" href={stats.hltvUrl} target="_blank" rel="noopener noreferrer">
              HLTV profile
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 17 17 7M9 7h8v8" />
              </svg>
            </a>
          )}
        </div>

        <p className="tsd-foot">Stats via HLTV · {asOf}</p>
      </div>
    </div>,
    document.body,
  );
}
