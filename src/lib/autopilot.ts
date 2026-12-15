/**
 * Major autopilot — the I/O half (PHA-1406). Gathers the per-section snapshot
 * the pure model in autopilot-core.ts reads (committed schedule + Valve's
 * cached live layout + resolved outcome counts), and runs the self-check the
 * in-process tick calls every five minutes: a `[autopilot]` log line and a push
 * to the owner's devices for each finding that needs a human, re-sent every
 * 12h while it persists. Served read-only at GET /api/autopilot.
 *
 * Server-only (prisma). Never throws into the tick.
 */

import { prisma } from "./db";
import { BASE_EVENTS, getEventConfig, sectionsInPlayOrder, type EventConfig } from "./events-core";
import { resolveEffectiveStatusById } from "./event-freeze";
import { getEffectiveLayout } from "./layout-state";
import { sendPushToPlayer } from "./notify";
import { claimEvery, claimOnce } from "./push-ledger";
import { autopilotAlertKey, litUpPushKey } from "./push-ledger-core";
import { stalePlayoffSections } from "./stale-results";
import { marketSlugsFor } from "./spotlight-odds-core";
import {
  autopilotFindings,
  findingKey,
  findingsToAlert,
  isLocked,
  litUpNotices,
  sectionPhase,
  selfCheckOk,
  staleResultsFindings,
  ALERT_REPEAT_MS,
  wrappedFindingLevel,
  type AutopilotFinding,
  type SectionPhase,
  type SectionSnapshot,
} from "./autopilot-core";
import { wrappedReadinessGaps, type EditionCounts, type ReadinessSection } from "./wrapped-readiness-core";
import { deriveSwissStorylines, swissStageComplete, type SwissStoryline } from "./swiss-storylines-core";
import { authoredStageMomentCount } from "./stage-wrapped-content";
import { playoffWrappedEditionFor } from "./playoff-wrapped-core";
import type { RawStandingRow } from "./swiss-results-core";
import type { RawSwissRound } from "./swiss-bracket-core";

export interface AutopilotStatus {
  eventId: number;
  name: string;
  status: string;
  now: string;
  sections: (SectionSnapshot & { phase: SectionPhase })[];
  findings: AutopilotFinding[];
  /**
   * The event's story file (PHA-5863): per Swiss stage, the storylines derived
   * from its cached HLTV standings + bracket, and whether its Stage Wrapped is
   * authored yet. Drafts for the Wrapped author, never shown to players.
   */
  stories: StageStories[];
  /**
   * The self-check's heartbeat (PHA-5863). `ok` is false only while the event
   * is live and the in-process self-check hasn't run for 20 minutes, i.e. the
   * ticks are dead behind a server that still answers. The external watch
   * (.github/workflows/autopilot-watch.yml) fails on it.
   */
  selfCheck: { lastRunAt: string | null; ok: boolean };
}

export interface StageStories {
  sectionId: number;
  name: string;
  /** Every team in the cached standings has a terminal record. */
  complete: boolean;
  authoredMoments: number;
  storylines: SwissStoryline[];
}

const LEVEL_RANK: Record<AutopilotFinding["level"], number> = { "needs-human": 0, warn: 1, info: 2 };

/** The Major Wrapped edition's fill level, or null when the event has none. */
function editionCounts(eventId: number): EditionCounts | null {
  const e = playoffWrappedEditionFor(eventId);
  if (!e) return null;
  return { photos: Object.keys(e.photos).length, moments: e.moments.length, teams: e.teams.length };
}

/** Section state for the Wrapped readiness rules, from the live snapshot. */
export function readinessSections(eventId: number, sections: readonly SectionSnapshot[], nowMs: number): ReadinessSection[] {
  const underway = sections.map((s) => isLocked(s, nowMs));
  return sections.map((s, i) => ({
    sectionId: s.sectionId,
    name: s.name,
    kind: s.kind,
    underway: underway[i],
    over:
      sectionPhase(s, nowMs) === "decided" ||
      (s.window !== null && nowMs > Date.parse(s.window.end)) ||
      underway.slice(i + 1).some(Boolean),
    authoredMoments: s.kind === "swiss" ? authoredStageMomentCount(eventId, s.sectionId) : 0,
  }));
}

/** Derived storylines for every Swiss stage with cached standings. Never throws. */
async function stageStories(eventId: number, sections: readonly SectionSnapshot[]): Promise<StageStories[]> {
  const swiss = sections.filter((s) => s.kind === "swiss");
  const rows = await prisma.swissStandingsCache
    .findMany({ where: { eventId, sectionId: { in: swiss.map((s) => s.sectionId) } }, select: { sectionId: true, data: true } })
    .catch(() => [] as { sectionId: number; data: string }[]);
  const bySection = new Map(rows.map((r) => [r.sectionId, r.data]));
  return swiss.flatMap((s) => {
    const raw = bySection.get(s.sectionId);
    if (!raw) return [];
    try {
      const blob = JSON.parse(raw) as { rows?: RawStandingRow[]; bracket?: RawSwissRound[] };
      const standings = Array.isArray(blob.rows) ? blob.rows : [];
      return [{
        sectionId: s.sectionId,
        name: s.name,
        complete: swissStageComplete(standings),
        authoredMoments: authoredStageMomentCount(eventId, s.sectionId),
        storylines: deriveSwissStorylines(standings, Array.isArray(blob.bracket) ? blob.bracket : []),
      }];
    } catch {
      return [];
    }
  });
}

/** A section's committed lock: its lockSchedule entry, else its earliest published playoff game. */
function committedLock(event: EventConfig, sectionId: number): string | null {
  const direct = event.lockSchedule[sectionId];
  if (direct) return direct;
  const games = (event.playoffSchedule[sectionId] ?? []).filter((iso) => Number.isFinite(Date.parse(iso)));
  if (games.length === 0) return null;
  return games.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
}

/** Whether a section's effective lock was hand-committed or discovered from HLTV (the overlay). */
function lockOrigin(eventId: number, effective: EventConfig, sectionId: number): "committed" | "discovered" | null {
  const lock = committedLock(effective, sectionId);
  if (lock === null) return null;
  const base = BASE_EVENTS[eventId];
  return base && committedLock(base, sectionId) === lock ? "committed" : "discovered";
}

/** Build the per-section snapshot for an event. Degrades to committed-only data on any DB miss. */
export async function snapshotSections(eventId: number): Promise<SectionSnapshot[]> {
  const event = getEventConfig(eventId);
  if (!event) return [];

  const [layout, live, outcomes] = await Promise.all([
    getEffectiveLayout(eventId).catch(() => null),
    prisma.layoutCache.findUnique({ where: { eventId }, select: { id: true } }).catch(() => null),
    prisma.stageOutcome
      .groupBy({ by: ["sectionId"], where: { eventId }, _count: { _all: true } })
      .catch(() => [] as { sectionId: number; _count: { _all: number } }[]),
  ]);
  const resolvedBySection = new Map(outcomes.map((o) => [o.sectionId, o._count._all]));

  return sectionsInPlayOrder(event).map(({ sectionId, name, kind }) => {
    const section = layout?.sections.find((s) => s.sectionid === sectionId);
    const groups = section?.groups ?? [];
    const teams = groups.flatMap((g) => g.teams ?? []);
    return {
      sectionId,
      name,
      kind,
      lockAt: committedLock(event, sectionId),
      window: event.matchWindows[sectionId] ?? null,
      hasSource: sectionId in event.sectionSources,
      lockOrigin: lockOrigin(eventId, event, sectionId),
      seeded: teams.filter((t) => Number(t.pickid) > 0).length,
      teamSlots: teams.length,
      valveOpen: live && groups.length > 0 ? groups.every((g) => g.picks_allowed !== false) : null,
      resolved: resolvedBySection.get(sectionId) ?? 0,
      slots: groups.reduce((n, g) => n + (g.picks?.length ?? 0), 0),
    };
  });
}

/** The full autopilot read for an event: phases + findings. */
export async function autopilotStatus(eventId: number, nowMs: number = Date.now()): Promise<AutopilotStatus | null> {
  const event = getEventConfig(eventId);
  if (!event) return null;
  const sections = await snapshotSections(eventId);
  const status = (await resolveEffectiveStatusById(eventId, nowMs).catch(() => null)) ?? event.status;
  const wrappedLevel = wrappedFindingLevel(sections, nowMs);
  const wrappedFindings: AutopilotFinding[] = wrappedReadinessGaps({
    eventName: event.name,
    sections: readinessSections(eventId, sections, nowMs),
    edition: editionCounts(eventId),
  }).map((g) => ({ level: wrappedLevel, code: g.code, sectionId: g.sectionId, message: g.message }));
  const names = new Map(sections.map((s) => [s.sectionId, s.name]));
  const staleFindings = staleResultsFindings(
    await stalePlayoffSections(eventId, nowMs).catch(() => []),
    (id) => names.get(id) ?? `Section ${id}`,
  );
  return {
    eventId,
    name: event.name,
    status,
    now: new Date(nowMs).toISOString(),
    sections: sections.map((s) => ({ ...s, phase: sectionPhase(s, nowMs) })),
    findings: [
      ...autopilotFindings({
        sections,
        nowMs,
        marketsAuthored: Object.keys(marketSlugsFor(eventId)).length,
      }),
      ...staleFindings,
      ...wrappedFindings,
    ].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]),
    stories: await stageStories(eventId, sections),
    selfCheck: {
      lastRunAt: lastRunAt() === null ? null : new Date(lastRunAt()!).toISOString(),
      ok: selfCheckOk({ status, lastRunAtMs: lastRunAt(), uptimeMs: process.uptime() * 1000, nowMs }),
    },
  };
}

/** Findings already alerted this process lifetime → when. The cheap first filter; the durable claim decides. */
const lastAlerted = new Map<string, number>();
/**
 * When runAutopilotCheck last ran in this process, for the external watch.
 * On `globalThis`, not module state: Next bundles instrumentation.ts (which
 * runs the check) separately from the route handlers (which read it), so a
 * module-level `let` would be two variables (same reason as events-core's
 * stage-facts overlay).
 */
const LAST_RUN_KEY = Symbol.for("hotline.autopilot.lastRunAtMs");
const runStore = globalThis as unknown as Record<symbol, number | undefined>;
const lastRunAt = (): number | null => runStore[LAST_RUN_KEY] ?? null;

async function ownerPlayerId(): Promise<string | null> {
  const steamId = process.env.OWNER_STEAM_ID?.trim();
  if (!steamId) return null;
  const owner = await prisma.player.findUnique({ where: { steamId }, select: { id: true } }).catch(() => null);
  return owner?.id ?? null;
}

/**
 * The tick's self-check. Logs every finding that alerts and pushes it to the
 * owner when OWNER_STEAM_ID + push are configured; findings only alert for a
 * live event (an archived Major has nothing to run). Each push first claims a
 * durable 12h slot (push-ledger), so a redeploy never re-sends one (the
 * PHA-5858 class). Also pushes once per section when discovery dates a stage
 * (`litUpNotices`), for an upcoming or live event. Returns the alerted
 * findings. Never throws.
 */
export async function runAutopilotCheck(eventId: number, nowMs: number = Date.now()): Promise<AutopilotFinding[]> {
  runStore[LAST_RUN_KEY] = nowMs;
  try {
    const status = await autopilotStatus(eventId, nowMs);
    if (!status || status.status === "archived") return [];
    const owner = await ownerPlayerId();

    for (const n of litUpNotices(status.sections, nowMs)) {
      if (!(await claimOnce(litUpPushKey(eventId, n.sectionId)))) continue;
      console.log(`[autopilot] LIT-UP section ${n.sectionId}: ${n.message}`);
      if (owner) {
        await sendPushToPlayer(owner, {
          title: "HOTLINE stage dated",
          body: n.message,
          url: "/api/autopilot",
          tag: `autopilot:litup:${n.sectionId}`,
        }).catch(() => undefined);
      }
    }

    if (status.status !== "live") return [];
    const due = findingsToAlert(status.findings, lastAlerted, nowMs);
    const alerted: AutopilotFinding[] = [];
    for (const f of due) {
      lastAlerted.set(findingKey(f), nowMs);
      if (!(await claimEvery(autopilotAlertKey(eventId, findingKey(f)), ALERT_REPEAT_MS, nowMs))) continue;
      alerted.push(f);
      console.warn(`[autopilot] ${f.level.toUpperCase()} ${f.code} section ${f.sectionId}: ${f.message}`);
      if (owner) {
        await sendPushToPlayer(owner, {
          title: f.level === "needs-human" ? "HOTLINE needs you" : "HOTLINE check",
          body: f.message,
          url: "/api/autopilot",
          tag: `autopilot:${findingKey(f)}`,
        }).catch(() => undefined);
      }
    }
    return alerted;
  } catch (err) {
    console.error("[autopilot] check failed (non-fatal):", err);
    return [];
  }
}
