/**
 * The stale-playoff-results watchdog's I/O (#1273), shared by the live tick
 * (outcomes.ts, the `[live-tick] STALE` log) and the autopilot self-check
 * (autopilot.ts, the `results-stale` finding, PHA-5863). The rule itself is
 * `detectStalePlayoffOutcomes` in outcomes-core.
 *
 * Server-only (prisma). Throws on a DB error; both callers already guard.
 */

import { prisma } from "./db";
import { getEventConfig } from "./events-core";
import { playoffSectionIds } from "./lock-schedule-core";
import {
  detectStalePlayoffOutcomes,
  PLAYOFF_RESOLVE_GRACE_MS,
  type StalePlayoffSection,
} from "./outcomes-core";

/** Playoff rounds whose overdue games outnumber their resolved groups at `nowMs`. */
export async function stalePlayoffSections(eventId: number, nowMs: number): Promise<StalePlayoffSection[]> {
  const schedule = getEventConfig(eventId)?.playoffSchedule;
  const sections = [...playoffSectionIds(schedule)];
  if (sections.length === 0) return [];
  const rows = await prisma.stageOutcome.findMany({
    where: { eventId, sectionId: { in: sections } },
    select: { sectionId: true, groupId: true },
  });
  const groupsBySection = new Map<number, Set<number>>();
  for (const r of rows) {
    const set = groupsBySection.get(r.sectionId) ?? new Set<number>();
    set.add(r.groupId);
    groupsBySection.set(r.sectionId, set);
  }
  const resolvedCounts = new Map<number, number>();
  for (const [sectionId, set] of groupsBySection) resolvedCounts.set(sectionId, set.size);
  return detectStalePlayoffOutcomes(schedule ?? {}, resolvedCounts, nowMs, PLAYOFF_RESOLVE_GRACE_MS);
}
