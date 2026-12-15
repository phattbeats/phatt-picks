# Re-pointing at the next Major

This is the runbook. The app is built generically; standing up a new Major is
**editing committed config**, not writing new features. Every seam below is a file
you change, in roughly the order events happen in time.

If you do nothing else, do **Phase 1** (layout + schedule) — that's what makes the
app *work* for the new event. The rest sharpens it.

> **The registry (#948).** `src/lib/events-core.ts` is the committed index of
> events: `EVENTS[eventId] → { slug, name, status, dates, lockSchedule,
> matchWindows, sectionSources, sectionNames, fixtures, teamMaps }`, plus
> `resolveActiveEvent(now)` / `getEventConfig(id)` / `currentEventId(now)`. Every page
> and API route resolves `currentEventId(now)` **per request** instead of a hardcoded
> `26`, so the active event is decided in **one place** (#1046 removed the
> module-load-bound `ACTIVE_EVENT_ID` and `SECTION_SOURCES` — never cache the active
> id at module scope). With the self-sustaining lifecycle
> (#950) you no longer flip `status` by hand on go-live day: stage the new
> entry as `status: "upcoming"` with real `dates` + `lockSchedule` and it goes
> live on its staging lead while the old one archives at its `dates.end`.
> **Seed the next Major as early as you like** —
> the off-season *anticipation window* (`ANTICIPATION_LEAD_MS` ≈ 45 days,
> #1048) keeps the just-archived Major as the face of the site until the new
> one is near go-live, so a registry entry staged 5 months out doesn't blank the
> site with an empty countdown the instant the prior Major ends; the hand-over to
> the countdown happens on its own ~6 weeks before the new event. `EventConfig` now
> also carries `playoffSchedule` (sectionId → per-game ISO times, mirrors
> `COLOGNE_PLAYOFF_SCHEDULE`'s shape). **The cutover is DONE (#1327).** Every call
> site that used to lean on `lock-schedule-core.ts`'s Cologne-shaped default
> parameters now resolves the active event via `currentEventId()`/`currentEvent()`/
> `getEventConfig()` and threads that event's own `lockSchedule` / `matchWindows` /
> `playoffSchedule` / `sectionNames` into `lockTimeForSection`, `isLockTimePassed`,
> `isBracketRevealed`, `playoffGameTime`, `playoffLockTime`, `isWithinRefreshWindow`,
> `isWithinAnyMatchWindow`, `playoffSectionIds` and `stageLocksFromSchedule` explicitly.
> `lock-schedule-core.ts` keeps its Cologne-default params (tests/verify scripts still
> rely on them as a safe fallback) but production call sites no longer depend on them
> falling through. Standing up the next Major is now: fill `SINGAPORE_2026`'s
> `lockSchedule` / `matchWindows` / `playoffSchedule` / `sectionNames` (see Phase 1
> below) — no code changes needed in the call sites themselves. Verify:
> `node scripts/verify-events.ts`.

> Nomenclature: a **section** is a Valve `sectionid`. For Cologne 2026 they are
> `105` Stage I · `106` Stage II · `107` Stage III · `108` QF · `109` SF · `110` GF.
> A **pickid** is Valve's per-team id *within this event* — it changes every Major.
> The Valve **event** id (in the layout, `26` for Cologne) and the **HLTV event** ids
> (`9028` / `9029`) are three different numbers — don't conflate them.

---

## Phase 0 — gather the facts (before touching code)

You need, for the new Major:

1. The **Valve tournament layout** — the master document. It lists every section, every
   group, and every team's **pickid**. Pull it the same way the app does
   (`fetchTournamentLayout` in `src/lib/valve.ts`) once Valve publishes the event, or
   capture the raw `GetTournamentLayout` JSON. This becomes `src/fixtures/<event>-layout.json`.
2. **Stage dates + first-match times** (for the lock schedule). Cross-check HLTV,
   Liquipedia, and cs.money — they agreed on 12:30 CEST opener times for Cologne.
3. The **HLTV event id(s)** and their event-page URLs (one per Swiss stage) for the
   live standings/bracket scrape.
4. The **32-team field** with HLTV team profile URLs and rough regions.

**Companion doc:** [PRE-MAJOR-CHECKLIST.md](PRE-MAJOR-CHECKLIST.md) is the focused,
tickable checklist for **gathering** these facts — HLTV event ids, the 32-team field →
pickids → HLTV ids, and the per-stage stats-refresh routine. Use it to *collect* the
inputs; use **this** doc as the *code-seam map* that says where each input gets wired in.
They're deliberately split: the checklist is the field guide, this is the wiring diagram.

---

## Phase 1 — make it work (layout + schedule)

### 1a. The layout fixture — `src/fixtures/cologne-*.json`
The master is **`cologne-layout.json`**: `result.event`, `result.sections[]`, each with
`groups[].teams[].pickid` and `picks_allowed`. The app reads this for the team pool,
the bucket structure, and the answer key. Replace it with the new event's layout.
Sibling fixtures `cologne-items.json` / `cologne-predictions.json` are the Valve item
list and a sample predictions blob — refresh them from the same capture.

> The files are named `cologne-*` today. When you re-point, either overwrite them in
> place (simplest — the code imports by path) or rename and update the imports. Don't
> leave two events' fixtures both wired in.

### 1b. Lock schedule + match windows — `src/lib/lock-schedule-core.ts`

> **#1327: the cutover is done — call sites read the registry, not this file's
> defaults.** Every page/route/lib now resolves the active event (`currentEvent()` /
> `getEventConfig()`) and passes **that event's own** `lockSchedule` / `matchWindows` /
> `playoffSchedule` into `lock-schedule-core`'s functions. So re-pointing at a new Major
> is filling `SINGAPORE_2026`'s (or the next Major's) registry fields in
> `events-core.ts` — you no longer edit `COLOGNE_LOCK_SCHEDULE` et al. directly and
> expect it to flow through. The constants below stay the *pattern* to copy: either
> add a sibling `singapore-lock-schedule.ts` module with equivalent
> `SINGAPORE_LOCK_SCHEDULE` / `SINGAPORE_PLAYOFF_SCHEDULE` / `SINGAPORE_MATCH_WINDOWS`
> constants and point the registry entry's fields at them, or inline the new Major's
> schedule straight into its `EventConfig` literal in `events-core.ts` if it's small
> enough — either is fine, the registry is what matters. `lock-schedule-core.ts`'s
> exported functions keep their Cologne-shaped default parameters (verify scripts and
> tests lean on them as a safe fallback), but nothing in the live app depends on that
> fallback anymore.

Three committed constants (today, Cologne's):
- **`COLOGNE_LOCK_SCHEDULE`**: `sectionId → ISO-8601 lock instant (UTC)`. This is when each
  stage's picker freezes and picks reveal. Set the **Swiss** stages to each stage's
  **first-match** time (the playoff locks are derived — see the third constant below).
  ```ts
  105: "2026-06-02T10:30:00Z", // Stage I — Jun 2, 12:30 CEST first match
  ```
- **`COLOGNE_PLAYOFF_SCHEDULE`**: `sectionId → [game-start ISO instants]` for the playoff
  sections (108/109/110), committed from the published bracket (#1007). `derivePlayoffLocks`
  folds the earliest game of each into `COLOGNE_LOCK_SCHEDULE`, so the whole bracket locks at the
  first quarterfinal. Leave it **empty** and the playoffs stay dark (bracket runs off the layout,
  not the clock); fill it and the schedule + countdown + reminders light up everywhere at once.
  **This constant's keys also define the playoff section set** (`playoffSectionIds()`), which is
  how the rest of the app knows QF/SF/GF are one bracket — so just filling it is enough; you do
  not maintain a separate playoff-id list for the reminders.

  > **Playoffs are ONE Pick'Em stage — ONE reminder (#1245).** The QF/SF/GF rounds share a
  > single bracket picker that all locks together at the first quarterfinal, so the pre-lock
  > reminder job (`stageLocksFromSchedule`) **collapses every playoff section into a single
  > "Playoffs" cutoff** keyed at the earliest playoff game. A player gets one "Playoffs picks
  > lock in …" warning (24h + 1h), not one each for Quarterfinals, Semifinals and Grand Final.
  > Per-round locks still exist in `COLOGNE_LOCK_SCHEDULE` for the countdown/reveal — only the
  > reminders collapse. A future major inherits this automatically as long as its playoff rounds
  > are the keys of its per-game playoff schedule; if you rename the stage, change
  > `PLAYOFF_STAGE_NAME`. Guarded by `verify-prelock-reminders.ts`.
- **`COLOGNE_MATCH_WINDOWS`**: `sectionId → { start, end }`. The date span each stage is
  *played*. Together with the lock schedule this drives the crawl window
  (`isWithinRefreshWindow`): it **opens 24h before the stage's lock** and **closes at the
  window `end`**. So the live bracket + standings go live the day before a stage starts
  (#943: "the bracket should go live 24 hours before the start of the stage"), and stop
  crawling once it's decided. **Fails open** for undated sections (revealed → keep
  refreshing), so an unset window just means "no auto-close", not "broken".

  Rename this constant if you like, but keep the param name; everything passes it
  explicitly. Run `node --experimental-strip-types scripts/verify-lock-schedule.ts`.

> **Three tables, one section id (the future-proofing rule).** For a Swiss stage's live
> bracket+standings to work, the SAME section id must appear in **`lockSchedule`** (→ when
> it reveals, `lockAt − 24h`, and when it locks), **`matchWindows`** (→ when the crawl
> stops), and **`sectionSources`** (→ the HLTV page to crawl). A missing one fails
> *silently* (e.g. a source with no lock never reveals). `validateEventRevealConfig()` in
> `events-core.ts` enforces this for **every** registered event and `verify-events.ts`
> asserts it — so a half-filled next-Major config fails loudly at CI, not live. A Swiss
> stage may legitimately have lock+window but **no source yet** (source unpublished); add
> the source when HLTV posts it and the boards fill automatically inside the 24h window.

At this point the app renders the right teams, buckets correctly, locks on schedule,
and reveals/scores against the Valve answer key. **This is the minimum viable re-point.**

---

## Phase 2 — the live boards (HLTV scrape)

### 2a. Section → HLTV event URL — `src/lib/events-core.ts` (registry)
After #948, the per-section HLTV URLs live in the event registry (`events-core.ts →
EventConfig.sectionSources`), not in `swiss-results.ts` — there is no `SECTION_SOURCES`
constant anymore (removed in #1046). `swiss-results.ts` resolves them per request via
its `sectionSourcesFor(eventId)` helper (`getEventConfig(eventId).sectionSources`). Add
each Swiss section's URL to the registry entry for the new event:
```ts
sectionSources: {
  105: { url: "https://www.hltv.org/events/9028/iem-cologne-major-2026-stage-1", label: "HLTV" },
  106: { url: "https://www.hltv.org/events/9029/iem-cologne-major-2026-stage-2", label: "HLTV" },
  // Stage III: if HLTV creates a dedicated sub-event, add it; if not, the hub URL
  // works (see the IEM Cologne 2026 Stage III note in events-core.ts comments).
},
```
Only map sections that have a live HLTV event up; add later stages as HLTV publishes
them. Direct fetch is **403 Cloudflare** — the app goes through `crawl4ai:11235`
(`cache_mode: BYPASS`). Map scores live in the page's `data-match-details-popup-json`,
not the markdown. Verify: `verify-swiss-results.ts`, `verify-swiss-bracket.ts`,
`verify-swiss-standings.ts`.

> **Cold-cache warming:** the standings cache is filled on-read from the gated `/picks`
> page, so a freshly deployed container starts **empty** until someone hits it inside a
> match window. After a deploy during a live stage, warm it yourself:
> `GET http://phatt-picks:3000/api/standings/refresh` (unauth-safe). It crawls
> synchronously and persists. Without this the bracket renders blank on a cold container.

### 2b. Playoff bracket
`playoff-bracket-core.ts` builds the QF/SF/GF tree from the **committed layout** and
fills it from `StageOutcome` — **no crawl**. It honestly shows `???` until Stage 3 seeds
the quarterfinals. Nothing to change per-major beyond the layout itself.

---

## Phase 3 — the polish maps (all keyed by pickid)

These make the app *look* right for the new field. All key off the new event's pickids,
so they can only be filled after Phase 1's layout lands.

| Seam | File | What it is |
|---|---|---|
| **Logos** | `src/fixtures/cologne-logos.json` | `pickid → { name, image }`. **Generated** — run `node scripts/build-logos.ts`, which resolves Steam CDN images. The manifest goes **stale when the upstream feed rotates**; if logos 404 site-wide, re-run it. |
| **Regions** | `src/lib/regions-core.ts` | `TEAM_REGIONS`: `pickid → "EU"\|"NA"\|"SA"\|"ASIA"\|"OCE"` (CIS folds into EU). Drives the region chips. |
| **Team stats** | `src/lib/team-stats-core.ts` **+ `team-stats-sources.ts`** | `TEAM_STATS` (in `-core`): `pickid → { roster, world rank, recent W-L, hltvUrl }`, a **frozen HLTV snapshot** with a `TEAM_STATS_AS_OF` date — the fallback + roster/rank base. **As of #921 the `recent[]` (Last-5) auto-refreshes live** during a stage via `team-stats.ts` + the **`TEAM_SOURCES`** map in `team-stats-sources.ts` (`pickid → HLTV profile URL`), so per major you update **both** files. Roster/rank still re-gathered by hand (`scripts/gather-team-stats.ts`, `TEAM_STATS_AS_OF` bump). Powers the dossier drawer. See `PRE-MAJOR-CHECKLIST.md` §3. |
| **Challenge-coin art** | `public/coins/<event-slug>-{diamond,gold,silver,bronze}.png` | The four front faces for the Major's collectible coin (#1278), keyed by the event **slug** (`coinArtSrc(slug, tier)` in `challenge-coin-core.ts`). The reverses `public/coins/_back-{tier}.png` are **shared** across Majors — don't duplicate them. Coins are pure-derived (no DB, no per-team map); the only per-major input is these four images. They are Blender/Cycles renders — the recipe (relief maps → render → finish) is in the header of `scripts/coins/render-coin.py`; feed it the new Major's logo, then run `scripts/coins/build-inspect-maps.py` on the same reliefs for the WebGL inspector's `public/coins/3d/<slug>-<tier>-{h,n,s}.webp`. A missing image degrades to the `<img>` alt; missing 3D maps fall back to the CSS coin. |
| **Event brand** | `src/lib/event-brand.ts` + `public/watch/<mark>.png` | The Major's mark (white on transparent) and its organiser's English YouTube/Twitch/Kick handles. Watch Now, the stage reveal and the Wrapped decks read it; a Major without an entry hides Watch Now. |

Run their verifiers: `verify-regions.ts`, `verify-team-stats.ts`, `verify-m6-logos.ts`.

---

## Phase 4 — per-stage cadence (during the event)

> **Mostly automatic now (PHA-1406).** Results, layout seeding, cache warming
> after a deploy and the dossier/odds/news refresh all run on in-process timers.
> Stage times and HLTV pages are discovered too: Swiss stages from their HLTV
> pages (PHA-5358, ran live for Singapore's Stages II and III) and playoff game
> times from the hub's match list (PHA-5276). Playoff discovery has not run a
> real fill yet, because Singapore's times were hand-committed. Committing a stage's time
> by hand is now the fallback, and the autopilot self-check pushes the owner
> when it is due. Since PHA-5863 it also pushes the owner once when discovery
> dates a stage ("Stage III is dated from HLTV …"), so a quiet day after a draw
> means "not dated yet". What stays manual per stage: the deploy OK (content-only
> deploys are tell-don't-ask, AUTOPILOT.md section 6), the HLTV-vs-Valve playoff
> slot order, and the Wrapped content (Phase 5). [AUTOPILOT.md](AUTOPILOT.md) is the full map. The
> steps below are what to check if something looks wrong.

Once live, each stage start is a small recurring routine:

1. **Stage opens** → confirm Valve has seeded the next section's `picks_allowed` and the
   answer key resolves (the on-read outcome driver + Valve oracle handle this; watch a
   `/leaderboard` load to confirm `StageOutcome` rows appear). **Playoffs resolve headlessly**
   now — `refreshLiveResultsTick` drives `ingestOutcomes` (the Valve answer key) on every tick,
   so QF/SF/GF turn green without an owner trigger (#1273). **If a winner never turns green
   while QF1/QF2 lag QF3/QF4** ("temporally backwards"), it's the **seed-swap / off-roster
   rejection class**, not the clock — the playoff bracket is dynamically seeded so the committed
   fixture roster can drift from Valve's live bracket. Trust the live field; do **not** patch the
   fixture seeds. Full mechanism + the #1109 (Swiss) / #1273 (playoff) history in
   `docs/GOTCHAS.md` → "Playoff (and off-roster Swiss) winners never turn green".
2. **Check the stage's HLTV page was discovered** (`sectionSources` via the stage-discovery overlay; `grep stage-discovery` in the logs). Add it to the registry entry (`events-core.ts`) by hand only if discovery hasn't found it once HLTV lists timed matchups.
3. **Caches warm themselves** after a deploy (first tick 30s after boot). `GET /api/standings/refresh`
   and `GET /api/team-stats/refresh` remain for an immediate manual warm.
4. **Re-gather team stats** only for **roster/world-rank** moves (`TEAM_STATS_AS_OF` bump);
   the Last-5 results auto-refresh live, so you rarely need this mid-stage.
5. **Verify the match window** covers the stage dates so the crawl actually fires.

---

## Phase 5 — Wrapped content, gathered as the Major runs (PHA-5863)

Singapore's Major Wrapped reached the Grand Final empty, and no Stage Wrapped
deck was authored, so the whole thing was written on GF day (PHA-5862). The rule
now: **each stage's story is written the day the stage ends**, while the
galleries, clips and talking points are fresh. The champion, run and upset
slides of the Major Wrapped derive themselves from the bracket
(`playoff-wrapped-derive.ts`). Everything else is authored.

| When | What | Where | Owner | Deadline |
|---|---|---|---|---|
| Before Stage I | Edition shell: city, venue, `majorPhrase`, stinger; the event brand mark | `playoff-wrapped-core.ts` (new `<EVENT>_EDITION` + `EDITIONS`), `event-brand.ts` | agent | go-live (first lock − 7d) |
| Before Stage I | Photo source and licence for the event (organiser gallery or press kit), written down | the Wrapped content issue | Brandon decides, agent researches | go-live |
| Each Swiss stage end | Derived storylines → 4–5 authored moments + intro, photos picked | `AUTHORED[eventId][sectionId]` in `stage-wrapped-content.ts` | agent drafts, Brandon approves | within 24h of the stage's last match |
| Last Swiss stage end | Edition `moments`, `photos` (cover, nations, cinderella, thanks), `teams` (one tribute per QF team) | the edition in `playoff-wrapped-core.ts` | agent drafts, Brandon approves | before the first QF |
| Grand Final day | Champion photo; check the derived champion/run/upset slides on prod | edition `photos.champion` | agent | GF + 2h |
| GF + 48h | Archive check; write the post-mortem | `docs/<MAJOR>-POSTMORTEM.md` | agent | archive |

**Tools.**
- The story file: `scripts/story-file.ts --event <id>` crawls each Swiss
  stage's HLTV page through crawl4ai. It prints Markdown with the derived
  beats (biggest seed-gap upset, 3-0s, 0-3s, favourites out, the Cinderella)
  and an authoring checklist per stage. Paste it into the Wrapped content
  issue the day each stage ends. Live, the same beats are at
  `GET /api/autopilot` under `stories`, from the app's own standings cache.
- The guard: `scripts/check-wrapped-readiness.ts --event <id>` exits 1 when
  a finished stage has no deck, or the playoffs have arrived with an empty
  edition. Run it at each stage end and before every deploy during a Major.
  Live, the self-check raises the same gaps as `wrapped-stage-unauthored` /
  `wrapped-edition-empty` findings at `warn`, which pushes the owner the day a
  stage ends with no deck (AUTOPILOT.md section 4).
- Deploying the Wrapped is pre-approved during a Major (Brandon, 2026-12-15):
  a deploy whose diff is only Wrapped content and docs goes out with a
  heads-up, not a request. The exact file list is in AUTOPILOT.md section 6.
- Rules are pinned by `verify-wrapped-readiness.ts` and `verify-swiss-storylines.ts`.

---

## The next Major

Reported as **Buenos Aires, 31 May – 20 Jun 2027**, organised by FiReSPORTS.
The organiser announced the Major in January 2026; the dates come from esports
press (esportsinsider.com, dotesports.com, cs.money), and the venue differs
between sources. As of 2026-12-13 we found no publication from Valve itself. Not in the registry, on purpose: an
`EVENTS` entry is keyed by Valve's event id, which only exists once Valve
publishes the tournament layout. Seed it then (Phase 1), with the stage dates
the organiser publishes. Never seed estimates. A second 2027 Major in Shanghai is
reported, and its dates differ between sources.

**The 2027 season plan is not approved.** Brandon is weighing a season format
(follow a team, fantasy per event, Pick'Em at the Major only; draft "HOTLINE
2027 season plan" on PHA-4943). If it lands, it plugs in here:
- *Pick'Em at the Major only:* no change to this runbook. It is what a
  registry entry already is.
- *Fantasy per event:* `FANTASY_EVENTS` in `fantasy-core.ts` is keyed by Major
  today (see Fantasy below). Non-Major events need their own entry shape and
  an HLTV hub id, with no Valve layout.
- *Follow a team:* reads `TEAM_SOURCES` / HLTV team profiles, not the registry.
  It would be a new seam with its own row in the checklist below.

---

## The "did I get them all?" checklist

```
[ ] events-core.ts EVENTS      → new registry entry, status:"upcoming"  (#948)
                                  (no hand flip — the lifecycle lights it live, #950)
[ ] cologne-layout.json        → new event's sections + pickids        (Phase 1a)
[ ] cologne-items/predictions  → refreshed from same capture           (Phase 1a)
[ ] registry lockSchedule      → each Swiss stage's first-match instant, on the new
                                  EventConfig entry, NOT edited into COLOGNE_LOCK_SCHEDULE
                                  (Phase 1b, #1327)
[ ] registry playoffSchedule   → per-game playoff times, on the new EventConfig entry,
                                  AND spread derivePlayoffLocks(schedule) into its
                                  lockSchedule (invariant F fails CI otherwise) (PHA-1406)
[ ] registry matchWindows      → each stage's played date-span, on the new
                                  EventConfig entry                      (Phase 1b, #1327)
[ ] sectionSources (events-core.ts registry) → HLTV event URL per Swiss stage (Phase 2a)
[ ] verify-events.ts GREEN     → reveal config consistent (lock∩window⊇source) (#943)
[ ] cologne-logos.json         → re-run build-logos.ts                  (Phase 3)
[ ] TEAM_REGIONS               → pickid → region                        (Phase 3)
[ ] TEAM_STATS + AS_OF         → frozen HLTV snapshot                   (Phase 3)
[ ] TEAM_SOURCES               → pickid → HLTV profile URL (live Last-5)(Phase 3)
[ ] PLAYOFF_MARKET_SLUGS_BY_EVENT[eventId] → this event's Polymarket matchups (never another
                                  event's: pickids collide)              (PHA-1406, optional)
[ ] read docs/AUTOPILOT.md      → what runs itself once live, and what /api/autopilot will ask for
[ ] public/coins/<slug>-*.png  → 4 coin front faces (shared backs reused) (Phase 3)
[ ] public/coins/3d/<slug>-*   → inspector maps for the 4 fronts (build-inspect-maps.py) (Phase 3)
[ ] <EVENT>_EDITION + EDITIONS  → Major Wrapped edition shell (city, venue, stinger) in
                                  playoff-wrapped-core.ts; photos/moments/teams by the first QF (Phase 5)
[ ] AUTHORED[eventId]          → stage-wrapped-content.ts entry for the event; each Swiss stage's
                                  deck within 24h of the stage ending (Phase 5)
[ ] event-brand.ts             → the Major's mark + organiser channels (Phase 3)
[ ] swiss-sim-seeds.ts         → Valve's pre-event VRS snapshot for the event (seeding, odds)
[ ] check-wrapped-readiness.ts → run at each stage end; exit 0 before the Grand Final (Phase 5)
[ ] run every scripts/verify-*.ts that touches the above
[ ] deploy → warm /api/standings/refresh inside a match window
```

If a future change adds a new per-major seam, **add a row here** and a pointer in the
code comment next to the constant. That's the contract that keeps this runbook true.

## Fantasy (PHA-5454)

Add the Major to `FANTASY_EVENTS` in `src/lib/fantasy-core.ts` with its HLTV hub event id (the number in the hub page url, e.g. `/events/8302/…`). That is the only fantasy-specific step: stages, pools, tiers and match sources follow the registry, the layout and the roster snapshot. A Major with no entry simply has no Fantasy tab content. Re-run the roster snapshot before Stage I so tiers reflect current ratings.
