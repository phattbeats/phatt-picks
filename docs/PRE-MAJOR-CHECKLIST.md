# Pre-major checklist

Everything to capture **before** a new CS major goes live on `hotline.phatt.vip`,
plus the per-stage refresh routine that keeps team stats current **during** the
event. Written for IEM Cologne 2026; reusable for the next major by swapping the
ids and dates called out below.

The guiding rule everywhere here matches the rest of the app: **never fabricate a
date or a result.** A value goes into a committed config only once it's the
published, authoritative one. Undated stages degrade gracefully (no countdown,
no false freeze) rather than showing a made-up number.

---

## 1. Identify the event on HLTV

HLTV is the source of truth for teams, rankings, results and the bracket.

- [ ] Find the event hub on <https://www.hltv.org/events>. A major is usually
      split into separate HLTV events **per stage** — note the numeric event id
      in each URL, e.g. `hltv.org/events/9028/iem-cologne-major-2026-stage-1`.
  - IEM Cologne 2026: **Stage 1 = event 9028**, Stage 2 = event 9029.
- [ ] Record the **stage dates** (first/last play day of each stage) and the
      **first-match time** of each stage's day 1. CEST is UTC+2; record in UTC.
- [ ] Record the **playoff window** and, once published, per-round day + time.

These feed the two schedule fields on the new event's `EventConfig` entry in the
registry (`src/lib/events-core.ts`) — see [NEXT-MAJOR.md](NEXT-MAJOR.md) Phase 1b for the
current (post-#1327) wiring: fill a sibling lock-schedule module (mirroring
Cologne's `COLOGNE_LOCK_SCHEDULE` / `COLOGNE_MATCH_WINDOWS` in
`src/lib/lock-schedule-core.ts`) and point the registry entry at it. Don't edit
`COLOGNE_LOCK_SCHEDULE` itself for a future Major — it stays Cologne's own committed
schedule (and the fallback default for verify scripts/tests).

| Field on the new `EventConfig` | What it drives | Fill in |
|---|---|---|
| `lockSchedule` | the lock countdown per stage | sectionId → UTC instant of that stage's first match |
| `matchWindows` | gates the hourly live crawls to match days | sectionId → `{ start, end }` UTC span |

Section ids map to the new event's layout fixture (Cologne's: `105` Stage I, `106` Stage II,
`107` Stage III, `108` QF, `109` SF, `110` GF). Leave a stage **out** of these
maps until its date is authoritative — `lockTimeForSection` returns `null` (no
clock) and `isWithinMatchWindow` returns `true` (don't freeze an undated stage).

## 2. Lock the 32-team field → pickids → HLTV ids

The dossier, regions, logos and stats are all keyed by **Valve pickid**. For a
new major you need, per team: the pickid (from Valve's layout), the HLTV team id
+ url slug, and the display name.

- [ ] Pull the field + pickids from Valve's tournament layout (`fetchTournamentLayout`
      in `src/lib/valve.ts`; the effective in-app layout is `getEffectiveLayout` in
      `src/lib/layout-state.ts`).
- [ ] Get HLTV team ids in bulk — fastest is to crawl the event page and the
      world-ranking page and scrape `/team/{id}/{slug}` links:
      ```bash
      # via the in-network crawl4ai service
      curl -s -X POST http://crawl4ai:11235/crawl \
        -H "Authorization: Bearer $CRAWL4AI_API_TOKEN" -H "Content-Type: application/json" \
        -d '{"urls":["https://www.hltv.org/events/<EVENT_ID>/<slug>"]}' \
        | grep -oE '/team/[0-9]+/[a-z0-9-]+' | sort -u
      ```
      Top-ranked teams that don't appear on the event page are on
      <https://www.hltv.org/ranking/teams>.
- [ ] Update the `TEAM_SOURCES` map in `src/lib/team-stats-sources.ts`
      (pickid → `{ hltvId, slug, name }`) — the single field-of-record that BOTH
      the gather tool (the by-hand snapshot) and the live runtime refresh
      (#921) crawl, so they can never point at different profiles.
- [ ] Refresh the other pickid-keyed maps for the new field:
      `src/lib/regions-core.ts` (region per team) and the logo manifest
      (`scripts/build-logos.ts` → `src/fixtures/<event>-logos.json`, re-run when the
      feed rotates; `public/logos/` is only the optional manual SVG fallback).

## 3. Seed the frozen stats snapshot

- [ ] Run the gather tool to populate `src/lib/team-stats-core.ts` with each
      team's world rank context, roster and last-5 results:
      ```bash
      node --experimental-strip-types --no-warnings scripts/gather-team-stats.ts
      ```
      `worldRank` and `roster` are **preserved** across runs (HLTV's ranking
      updates weekly — bump those by hand on Mondays); the tool refreshes
      `recent[]`, `hltvUrl` and the `TEAM_STATS_AS_OF` label.
- [ ] `node --experimental-strip-types --no-warnings scripts/verify-team-stats.ts`
      → expect all green (32 teams, 1–5 matches each, valid HLTV urls).
- [ ] Commit. Deploy is a Force Update — **no `prisma db push`** for stats
      (it's committed data, not a DB table).

## 4. During the event — refresh stats at each stage boundary

> Brandon: "the matches should update for each stage, so at the beginning of
> stage 2 the stage 1 team should have refreshed stats and the stage two teams
> should have their stats."

**This is now automated (#921).** The dossier's "Last 5 matches" refresh on
their own: opening the picker fires an on-read, atomic-claimed, deferred batch
crawl of all 32 HLTV profiles, gated to `COLOGNE_MATCH_WINDOWS` (only on days
games are played), persisted to `TeamStatsCache`, and merged over the committed
snapshot at read time. So at the start of Stage 2 the Stage 1 teams already show
their just-played results — no gather/commit/deploy needed mid-event. `worldRank`
and `roster` stay frozen (live crawl doesn't touch them).

- [ ] **After deploy, during a stage:** warm the cache so the first viewer
      doesn't have to — `GET /api/team-stats/refresh` (unauth-safe; off-window it
      no-ops). Same pattern as `GET /api/standings/refresh`.
- [ ] On the HLTV ranking update (weekly), bump `worldRank` (still by hand): re-run
      the gather tool + verify + commit + Force Update. The gather tool remains the
      way to refresh the **frozen fallback** (roster/rank + a baseline recent[]):
      ```bash
      node --experimental-strip-types --no-warnings scripts/gather-team-stats.ts --check  # preview
      node --experimental-strip-types --no-warnings scripts/gather-team-stats.ts          # write
      node --experimental-strip-types --no-warnings scripts/verify-team-stats.ts
      ```

The live **Swiss standings/bracket** (#902) auto-refresh the same way (hourly,
match-window-gated) — warm with `GET /api/standings/refresh`. Both the team-stats
and standings caches are DB tables: a new major's deploy needs **one**
`prisma db push` (for `TeamStatsCache` + `SwissStandingsCache`); the committed
frozen snapshot is what renders until the first live crawl lands.

## 5. Go-live config sanity pass

- [ ] The new event's registry `lockSchedule` has every dated stage; playoff per-game times go in
      its `playoffSchedule` and fold in automatically (#1007 shape; Cologne's are committed as
      `COLOGNE_LOCK_SCHEDULE` / `COLOGNE_PLAYOFF_SCHEDULE` — don't edit those for a new Major, add
      sibling constants and wire them into the new `EventConfig`, per NEXT-MAJOR.md Phase 1b).
- [ ] The new event's registry `matchWindows` covers every stage that should crawl live.
- [ ] `WRITE_ENABLED`, `STEAM_API_KEY`, CAPTCHA + VAPID keys set (see
      [OPERATIONS.md](OPERATIONS.md)).
- [ ] Logo manifest `src/fixtures/<event>-logos.json` built (monograms site-wide =
      stale manifest → re-run `scripts/build-logos.ts`); `public/logos/` is only the
      optional self-host SVG fallback.
- [ ] Challenge-coin art — drop the four front faces
      `public/coins/<event-slug>-{diamond,gold,silver,bronze}.png` (#1278). The
      reverses `public/coins/_back-{tier}.png` are shared, leave them. Render the
      fronts from the Major's logo with the Blender recipe in
      `scripts/coins/render-coin.py` (header), then build the inspector's 3D maps
      `public/coins/3d/<event-slug>-<tier>-{h,n,s}.webp` from the same reliefs
      (`scripts/coins/build-inspect-maps.py`). Coins mint automatically once the
      Major's Grand Final resolves — no DB, no per-team config.
- [ ] `verify-team-stats`, `verify-team-stats-live`, `verify-lock-schedule`,
      `verify-regions` all green.
- [ ] `prisma db push` ran on the deploy (creates `TeamStatsCache` +
      `SwissStandingsCache`); warm with `GET /api/team-stats/refresh` +
      `GET /api/standings/refresh` during a match window.

## 6. Wrapped content plan (PHA-5863)

Singapore's Wrapped was written on Grand Final day because nobody planned it
(see [SINGAPORE-2026-POSTMORTEM.md](SINGAPORE-2026-POSTMORTEM.md)). Before go-live:

- [ ] Open the Major's Wrapped content issue now, not at the GF. Use the Phase 5
      table in [NEXT-MAJOR.md](NEXT-MAJOR.md) for its owners and deadlines.
- [ ] Find the photo source and licence (organiser gallery or press kit) and
      write them in that issue. Brandon decides on rights before any photo ships.
- [ ] Commit the edition shell (`<EVENT>_EDITION` in `playoff-wrapped-core.ts`:
      city, venue, `majorPhrase`, stinger) and an empty `AUTHORED[eventId]` in
      `stage-wrapped-content.ts`, so the readiness check knows the event.
- [ ] `scripts/check-wrapped-readiness.ts --event <id>` exits 0 (nothing is due
      yet). It turns red the day a Swiss stage ends unauthored.

---

### Quick id reference — PGL Major Singapore 2026

Valve event **27**. All times UTC. Locks are the real first matches.

| Stage | HLTV event | Section | Window (UTC) | First match / lock |
|---|---|---|---|---|
| Stage I (Swiss) | 9303 (`/events/9303/pgl-major-singapore-2026-stage-1`) | 111 | Nov 24–27 | 2026-11-24 04:00Z (committed) |
| Stage II (Swiss) | 9304 (`/events/9304/pgl-major-singapore-2026-stage-2`) | 112 | Nov 28 – Dec 1 | 2026-11-28 04:00Z (discovered; committed fallback 11:00Z was HLTV's day marker) |
| Stage III (Swiss) | hub 8302 (`/events/8302/pgl-major-singapore-2026`, no sub-event) | 113 | discovered | 2026-12-02 04:00Z (PHA-5756; discovered, not committed) |
| Playoffs (QF/SF/GF) | hub 8302 match list (`/events/8302/matches`) | 114/115/116 | Dec 10–13 | QF 12-10 09:00Z, 12:00Z; 12-11 09:00Z, 12:00Z · SF 12-12 09:00Z, 12:00Z · GF 12-13 10:00Z (committed `SINGAPORE_PLAYOFF_SCHEDULE`) |

The 3rd-place decider (12-13 06:30Z) has no Pick'Em slot. Pre-event seeding:
Valve VRS 2 Nov 2026 (`swiss-sim-seeds.ts`). Fantasy hub: 8302.

### Quick id reference — IEM Cologne 2026

| Stage | HLTV event | Section | Window (UTC) | First match |
|---|---|---|---|---|
| Stage I (Swiss) | 9028 | 105 | Jun 2–5 | 2026-06-02 10:30Z |
| Stage II (Swiss) | 9029 | 106 | Jun 6–9 | 2026-06-06 10:30Z |
| Stage III (Swiss) | hub 8301 (no dedicated sub-event) | 107 | Jun 11–15 | 2026-06-11 10:30Z |
| Playoffs (QF/SF/GF) | n/a (bracket from layout + StageOutcome) | 108/109/110 | Jun 18–21 | QF Jun 18 13:45Z (committed, #1007) |

The 32 pickid → HLTV id mapping lives in `src/lib/team-stats-sources.ts`
(`TEAM_SOURCES`); `scripts/gather-team-stats.ts` just imports it.
