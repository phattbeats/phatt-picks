"use client";

/**
 * Interactive playoff bracket predictor (#1204), Singapore skin (prototype 04).
 *
 * Brandon: "Playoffs: it is ONE stage, you place the whole bracket at once. You
 * could visualize it as the entire bracket as is, and the player drags their
 * winning team." A single QF → SF → GF bracket you fill in one pass: tap the
 * team you call to win a match and it ADVANCES into the Semifinal (then the
 * Final) it feeds. Re-pick an upstream match and anything downstream that
 * depended on it clears.
 *
 * Layout: a venue banner, then three columns (Quarterfinals / Semifinals /
 * Grand Final) that stack on mobile — no horizontal scroll. The picked side of
 * each match carries an inset amber bar; the other side dims. Your champion
 * sits under the Grand Final.
 *
 * Persistence: each match is one Pick row (slot 0 of its layout group), saved
 * through POST /api/picks per section. A cascade can touch more than one round,
 * so a single edit may save several groups across sections at once. Every edit
 * is kept in this browser first (usePickDraft, PHA-5268): a failed save stays
 * on screen and retries; only a permanent refusal (stage locked) reverts.
 */

import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { SaveError, usePickDraft, type SaveFn } from "@/components/usePickDraft";
import type { SlotMap } from "@/lib/pick-draft-core";
import Link from "next/link";
import { TeamLogo } from "@/components/ui/TeamLogo";
import { resolveLogoTiers } from "@/lib/logos";
import { SpotlightModal, type SpotlightMarketLine } from "@/components/ui/SpotlightModal";
import { LockInStage } from "@/components/LockInStage";
import { SealPicks, sealStatusText } from "@/components/sg/picks/SealPicks";
import { playoffSealUnitFor, type SealView } from "@/lib/pick-lock-core";
import { spotlightForPickid, teamAccent } from "@/lib/playoff-spotlights";
import { ChampionStrike, HypeReel, claimFirstHype } from "@/components/heat/PlayoffHype";
import { teamHref, teamPortrait } from "@/components/sg/teams/team-assets";
import type { TeamDef } from "@/lib/layout";
import type { TeamStats } from "@/lib/team-stats-core";
import {
  resolveBracketPicks,
  type BracketPickModel,
  type BracketPickMatch,
  type PlayoffRoundKey,
} from "@/lib/playoff-bracket-core";

const DND_MIME = "application/x-phatt-picks-team";

/** Points per correct call, per round — mirrors the committed layout's
 *  points_per_pick (12 / 10 / 7). Display only; scoring reads the layout. */
const ROUND_POINTS: Record<PlayoffRoundKey, string> = {
  QF: "12 pts each",
  SF: "10 pts each",
  GF: "7 pts",
};

const ROUND_TITLE: Record<PlayoffRoundKey, string> = {
  QF: "Quarterfinals",
  SF: "Semifinals",
  GF: "Grand Final",
};

/** Venue banner copy per Major (eventId → arena + playoff dates). */
const VENUES: Record<number, { venue: string; dates: string }> = {
  26: { venue: "LANXESS Arena", dates: "18–21 Jun" },
  27: { venue: "Singapore Indoor Stadium", dates: "10–13 Dec" },
};
const DEFAULT_VENUE = VENUES[27];

/** Bracket map (groupId → winner) ↔ draft slot map (`${groupId}:0`). */
const toSlots = (m: Record<number, number>): SlotMap =>
  Object.fromEntries(Object.entries(m).filter(([, p]) => p > 0).map(([g, p]) => [`${g}:0`, p]));
const fromSlots = (m: SlotMap): Record<number, number> =>
  Object.fromEntries(Object.entries(m).map(([k, p]) => [Number(k.split(":")[0]), p]));

export function PlayoffBracketPicker({
  model,
  teams,
  initialPicks,
  enabled,
  eventId,
  playerId,
  signedIn,
  steamLinked,
  initiallySynced,
  liveTeamStats,
  liveStatsAsOf,
  spotlightMarket,
  initialSeal = null,
}: {
  model: BracketPickModel;
  teams: TeamDef[];
  /** groupId → the viewer's saved winner pickid (slot 0 of each match group). */
  initialPicks: Record<number, number>;
  enabled: boolean;
  eventId: number;
  /** Session player id — scopes the browser draft. */
  playerId?: string | null;
  signedIn: boolean;
  steamLinked: boolean;
  /** Server-derived: every saved bracket pick is already on Steam (#1214). */
  initiallySynced?: boolean;
  liveTeamStats?: Record<number, TeamStats>;
  liveStatsAsOf?: string;
  spotlightMarket?: Record<number, SpotlightMarketLine>;
  /** The viewer's self-seal on the bracket (pick-lock-core) — sealed = read-only. */
  initialSeal?: SealView | null;
}) {
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.pickid, t])), [teams]);
  const [seal, setSeal] = useState<SealView | null>(initialSeal);
  // Sealed = committed: no more crowning (the write path refuses it too).
  const canEdit = enabled && !seal;

  const [statsTeam, setStatsTeam] = useState<TeamDef | null>(null);
  // PHA-5782: the first crown of a team rolls its hype reel; crowning the
  // Grand Final winner strikes lightning. One overlay at a time.
  const [reelTeam, setReelTeam] = useState<TeamDef | null>(null);
  const [strikeTeam, setStrikeTeam] = useState<TeamDef | null>(null);
  const closeReel = useCallback(() => setReelTeam(null), []);
  const closeStrike = useCallback(() => setStrikeTeam(null), []);
  // Draft version last pushed to Steam; any later local change = "not on Steam".
  const [syncedVersion, setSyncedVersion] = useState(0);
  const [dragOver, setDragOver] = useState<number | null>(null);

  // Section id for each match group — for persisting the right section.
  const sectionByGroup = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of model.rounds) for (const mt of r.matches) m.set(mt.groupId, mt.sectionId);
    return m;
  }, [model]);

  // Persistence (#1204, PHA-5268): usePickDraft keeps the desired bracket in
  // this browser and flushes the DIFF against what the server last confirmed,
  // single-flight and debounced, so a burst of crowns can't race. A cascade
  // touching several rounds goes out as one batch per section.
  const initialSlots = useMemo(
    () => toSlots(resolveBracketPicks(model, initialPicks).picks),
    [model, initialPicks],
  );
  const save = useCallback<SaveFn>(
    async (changed, desired) => {
      const bySection = new Map<number, Array<{ groupId: number; slotIndex: number; pickId: number; itemId: string }>>();
      for (const k of changed) {
        const gId = Number(k.split(":")[0]);
        const secId = sectionByGroup.get(gId);
        if (secId == null) continue;
        const arr = bySection.get(secId) ?? [];
        arr.push({ groupId: gId, slotIndex: 0, pickId: desired[k] ?? 0, itemId: "" });
        bySection.set(secId, arr);
      }
      await Promise.all(
        [...bySection.entries()].map(async ([sectionId, batch]) => {
          let res: Response;
          try {
            res = await fetch("/api/picks", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ eventId, sectionId, picks: batch }),
            });
          } catch {
            throw new SaveError(null);
          }
          if (!res.ok) throw new SaveError(res.status);
        }),
      );
    },
    [eventId, sectionByGroup],
  );
  const draft = usePickDraft({
    eventId,
    unit: "playoff",
    owner: playerId,
    initial: initialSlots,
    enabled: canEdit,
    save,
  });
  const setSlots = draft.setPicks;
  // `picks` is always the pruned, self-consistent set (resolveBracketPicks).
  const picks = useMemo(() => resolveBracketPicks(model, fromSlots(draft.picks)).picks, [model, draft.picks]);
  const resolved = useMemo(() => resolveBracketPicks(model, picks), [model, picks]);


  const saveState =
    draft.status === "retrying"
      ? "kept"
      : draft.status === "error"
        ? "error"
        : draft.status === "saving" || draft.pending.length > 0
          ? "saving"
          : draft.status === "saved"
            ? "saved"
            : null;

  // Crown `teamId` the winner of `groupId`, then re-resolve so the advance
  // propagates and any now-impossible downstream pick is pruned. The save effect
  // above picks up the new state.
  const finalGroupId = useMemo(
    () => model.rounds.find((r) => r.key === "GF")?.matches[0]?.groupId ?? null,
    [model],
  );
  const crown = useCallback(
    (groupId: number, teamId: number) => {
      if (!canEdit || teamId <= 0) return;
      const team = teamMap.get(teamId);
      if (team && picks[groupId] !== teamId) {
        if (groupId === finalGroupId) {
          setReelTeam(null);
          setStrikeTeam(team);
        } else {
          const hl = spotlightForPickid(eventId, teamId)?.highlight;
          if (hl && claimFirstHype(eventId, teamId)) setReelTeam(team);
        }
      }
      setSlots((prevSlots) => {
        const prev = resolveBracketPicks(model, fromSlots(prevSlots)).picks;
        return prev[groupId] === teamId
          ? prevSlots
          : toSlots(resolveBracketPicks(model, { ...prev, [groupId]: teamId }).picks);
      });
    },
    [canEdit, model, setSlots, teamMap, picks, finalGroupId, eventId],
  );

  const champion =
    resolved.championPickid != null ? teamMap.get(resolved.championPickid) : undefined;
  const pickCount = Object.values(resolved.picks).filter((p) => p > 0).length;
  const totalMatches = model.rounds.reduce((n, r) => n + r.matches.length, 0);
  const venue = VENUES[eventId] ?? DEFAULT_VENUE;
  const saveLabel =
    saveState === "saving"
      ? "Saving…"
      : saveState === "saved"
        ? "Saved"
        : saveState === "kept"
          ? "Kept in this browser · retrying"
          : saveState === "error"
            ? "Refused · stage closed"
            : null;

  // HOTLINE self-seal of the whole bracket (one unit, keyed on the QF section).
  const sealControl = (
    <SealPicks
      sectionId={model.rounds[0]?.sectionId ?? playoffSealUnitFor(eventId) ?? 0}
      stageLabel="Playoffs"
      total={totalMatches}
      ready={pickCount >= totalMatches && saveState !== "saving" && saveState !== "kept" && saveState !== "error"}
      seal={seal}
      onChange={setSeal}
      steamLinked={steamLinked}
    />
  );

  return (
    <div className="sgb">
      {/* Venue banner (04): the venue line and one statement. The arena photo
          is carried by the /picks stage header directly above, so it isn't
          repeated here. */}
      <section className="sgb-venue">
        <div className="in">
          <span className="eyebrow">
            Playoffs · <b>{venue.venue}</b> · {venue.dates}
          </span>
          <h2 className="display">{enabled ? "Eight left. Crown one." : "Your bracket. Sealed."}</h2>
          <p>
            {enabled ? (
              <>
                Tap a team to send it through. Quarterfinals pay <b>12 each</b>, semis <b>10</b>, the
                final <b>7</b> — all locked at the first quarterfinal.
                {!steamLinked && signedIn ? " Saves as you go." : null}
              </>
            ) : (
              <>
                Picks are locked — this is the bracket you called. <b>Live results fill in below</b> as
                matches finish.
              </>
            )}
          </p>
        </div>
      </section>

      <div className="sgb-status" aria-live="polite">
        <span className="mono">
          {enabled ? (
            <>
              <b>{pickCount}</b> / {totalMatches} calls
            </>
          ) : (
            "Locked"
          )}
        </span>
        {enabled && saveLabel && (
          <span className={`sgb-save${saveState === "error" || saveState === "kept" ? " err" : ""}`}>{saveLabel}</span>
        )}
      </div>

      <div className="sgb-grid">
        {model.rounds.map((round) => (
          <div key={round.key} className="sgb-rd">
            <div className="sgb-k">
              <span>{ROUND_TITLE[round.key]}</span>
              <b>{ROUND_POINTS[round.key]}</b>
            </div>
            {round.matches.map((m) => (
              <PickCell
                key={m.groupId}
                match={m}
                pick={resolved.picks[m.groupId] ?? 0}
                top={resolved.participants.get(m.groupId)?.top ?? null}
                bottom={resolved.participants.get(m.groupId)?.bottom ?? null}
                teamMap={teamMap}
                enabled={canEdit}
                over={dragOver === m.groupId}
                setOver={(on) => setDragOver(on ? m.groupId : dragOver === m.groupId ? null : dragOver)}
                onCrown={crown}
                onSpotlight={setStatsTeam}
              />
            ))}
            {round.key === "GF" && <ChampionCard champion={champion} struck={strikeTeam != null} />}
          </div>
        ))}
      </div>

      {enabled &&
        (steamLinked ? (
          <LockInStage
            sectionId="playoff"
            unsavedSinceSync={draft.version !== syncedVersion}
            initiallySynced={initiallySynced}
            onSynced={() => setSyncedVersion(draft.version)}
            secondary={sealControl}
          />
        ) : (
          <div className="sgp-lockcard">
            <span className={`s${seal ? " ok" : ""}`} aria-live="polite">
              {seal ? sealStatusText(seal) : pickCount >= totalMatches ? "All calls made · saved here" : `${totalMatches - pickCount} to go`}
            </span>
            {sealControl}
          </div>
        ))}

      {reelTeam && (() => {
        const spot = spotlightForPickid(eventId, reelTeam.pickid);
        return spot?.highlight ? (
          <HypeReel
            team={reelTeam}
            tag={spot.narrative.tag}
            highlight={spot.highlight}
            accent={teamAccent(reelTeam)}
            onDone={closeReel}
          />
        ) : null;
      })()}
      {strikeTeam && <ChampionStrike team={strikeTeam} accent={teamAccent(strikeTeam)} onDone={closeStrike} />}

      {statsTeam && (
        <SpotlightModal
          eventId={eventId}
          team={statsTeam}
          onClose={() => setStatsTeam(null)}
          liveStats={liveTeamStats?.[statsTeam.pickid]}
          liveAsOf={liveStatsAsOf}
          market={spotlightMarket?.[statsTeam.pickid]}
        />
      )}
    </div>
  );
}

/** "Your champion" — the cutout on a faint radial of the team colour. */
function ChampionCard({ champion, struck }: { champion: TeamDef | undefined; struck: boolean }) {
  const accent = champion ? teamAccent(champion) : null;
  const portrait = champion ? teamPortrait(champion.pickid) : null;
  const style = accent ? ({ "--c": accent } as CSSProperties) : undefined;
  return (
    <div className={`sgb-champ${champion ? "" : " empty"}${struck ? " struck" : ""}`} style={style}>
      {portrait ? (
        // eslint-disable-next-line @next/next/no-img-element -- static cutout
        <img src={portrait} alt="" loading="lazy" />
      ) : champion ? (
        <span className="sgb-champ-logo">
          <TeamLogo tiers={resolveLogoTiers(champion)} teamName={champion.name} size={96} />
        </span>
      ) : null}
      <span className="eyebrow">Your champion</span>
      {champion ? (
        <Link href={teamHref(champion)} prefetch={false} className="nm">
          {champion.name}
        </Link>
      ) : (
        <span className="nm">—</span>
      )}
    </div>
  );
}

function PickCell({
  match,
  pick,
  top,
  bottom,
  teamMap,
  enabled,
  over,
  setOver,
  onCrown,
  onSpotlight,
}: {
  match: BracketPickMatch;
  pick: number;
  top: number | null;
  bottom: number | null;
  teamMap: Map<number, TeamDef>;
  enabled: boolean;
  over: boolean;
  setOver: (on: boolean) => void;
  onCrown: (groupId: number, teamId: number) => void;
  onSpotlight: (t: TeamDef) => void;
}) {
  const onDrop = (e: React.DragEvent) => {
    if (!enabled) return;
    const raw = e.dataTransfer.getData(DND_MIME) || e.dataTransfer.getData("text/plain");
    const teamId = Number(raw);
    setOver(false);
    if (!Number.isFinite(teamId) || teamId <= 0) return;
    if (teamId !== top && teamId !== bottom) return; // only a participant can win here
    e.preventDefault();
    onCrown(match.groupId, teamId);
  };

  return (
    <div
      className={`sgb-mt${over ? " over" : ""}`}
      onDragOver={(e) => {
        if (!enabled) return;
        const types = e.dataTransfer.types;
        if (types.includes(DND_MIME) || types.includes("text/plain")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (!over) setOver(true);
        }
      }}
      onDragLeave={() => over && setOver(false)}
      onDrop={onDrop}
    >
      {/* Spotlight only in the Quarterfinals (#1204): from the SF on it's the
          same eight teams advancing, so the bracket carries it once, where the
          field is first introduced. */}
      <PickSide groupId={match.groupId} teamId={top} pick={pick} teamMap={teamMap} enabled={enabled} scoutable={match.round === "QF"} firstRound={match.round === "QF"} onCrown={onCrown} onSpotlight={onSpotlight} />
      <PickSide groupId={match.groupId} teamId={bottom} pick={pick} teamMap={teamMap} enabled={enabled} scoutable={match.round === "QF"} firstRound={match.round === "QF"} onCrown={onCrown} onSpotlight={onSpotlight} />
    </div>
  );
}

function PickSide({
  groupId,
  teamId,
  pick,
  teamMap,
  enabled,
  scoutable,
  firstRound,
  onCrown,
  onSpotlight,
}: {
  groupId: number;
  teamId: number | null;
  pick: number;
  teamMap: Map<number, TeamDef>;
  enabled: boolean;
  /** Show the storyline star (Quarterfinals only — see PickCell). */
  scoutable: boolean;
  /** QF slots are seeded by Valve; later slots are fed by your own calls. */
  firstRound: boolean;
  onCrown: (groupId: number, teamId: number) => void;
  onSpotlight: (t: TeamDef) => void;
}) {
  const team = teamId != null ? teamMap.get(teamId) : undefined;
  const tbd = teamId == null;
  const isWinner = pick > 0 && teamId === pick;
  const decided = pick > 0;
  const dimmed = decided && !isWinner && !tbd;
  const pickable = enabled && !tbd;

  if (tbd || !team) {
    return (
      <div className="sgb-sd tbd" aria-label="To be decided">
        <span className="sgb-tile" aria-hidden="true" />
        <span className="nm">{firstRound ? "TBD" : "Pick the round before"}</span>
      </div>
    );
  }

  return (
    <div
      className={`sgb-sd${isWinner ? " pk" : dimmed ? " lo" : ""}${pickable ? " can" : ""}`}
      role={pickable ? "button" : undefined}
      tabIndex={pickable ? 0 : undefined}
      aria-pressed={pickable ? isWinner : undefined}
      aria-label={`${team.name}${isWinner ? " — your pick to advance" : ""}. ${pickable ? "Tap to advance." : ""}`}
      draggable={pickable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_MIME, String(team.pickid));
        e.dataTransfer.setData("text/plain", String(team.pickid));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => pickable && onCrown(groupId, team.pickid)}
      onKeyDown={(e) => {
        if (pickable && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onCrown(groupId, team.pickid);
        }
      }}
    >
      <span className="sgb-tile">
        <TeamLogo tiers={resolveLogoTiers(team)} teamName={team.name} size={24} />
      </span>
      <span className="nm">{team.name}</span>
      {/* Storyline star (PHA-5782: a gold star, no word) — a labelled sibling
          tap target with stopPropagation so it stays usable while the whole row
          is also the crown-the-winner button. */}
      {scoutable && (
        <span
          className="sgb-spot"
          role="button"
          tabIndex={0}
          aria-label={`Open the ${team.name} storyline`}
          title={`${team.name} storyline`}
          onClick={(e) => {
            e.stopPropagation();
            onSpotlight(team);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onSpotlight(team);
            }
          }}
        >
          <span aria-hidden="true">★</span>
        </span>
      )}
      {isWinner && (
        <span className="sgb-tick" aria-hidden="true">
          ✓
        </span>
      )}
    </div>
  );
}
