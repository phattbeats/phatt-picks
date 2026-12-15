# PGL Major Singapore 2026: post-mortem (event 27)

Written 2026-12-13, the day of the Grand Final, for PHA-5863. Sources are the
comment threads of PHA-1406, PHA-5268 (Stage I), PHA-5269 (Stage II),
PHA-5270 (Stage III), PHA-5271 (Playoffs), PHA-5276, PHA-5358, PHA-5756,
PHA-5858 and PHA-5862 (Wrapped content). This is the post-mortem item of the
close-out issue, PHA-5272. All times are UTC.

The lessons are folded into [NEXT-MAJOR.md](NEXT-MAJOR.md),
[PRE-MAJOR-CHECKLIST.md](PRE-MAJOR-CHECKLIST.md), [AUTOPILOT.md](AUTOPILOT.md)
and [GOTCHAS.md](GOTCHAS.md). The ids are in the Singapore table in
PRE-MAJOR-CHECKLIST.md.

## Summary

Scoring, locks, reveals and results ran themselves. Every result landed
without a manual ingest. The playoff QFs took about 33 hours to show as
resolved, but they caught up on their own. Three things cost the most:

1. **Infrastructure after the move to vps1.** Prod could not reach crawl4ai
   until 11-18. The RAID crawl4ai container sat in `Created` until 11-22.
2. **Stage times.** HLTV's event-day marker (11:00Z) was committed as the
   Stage I and II locks. The real first matches were at 04:00Z. Stage discovery
   (PHA-5358) fixed this two days before the lock. After the lock, discovery
   then drifted the stored first match (04:05Z, 05:00Z), and on 11-28 that cost
   fantasy points for the 04:00Z openers until it was frozen (PHA-5276).
3. **Wrapped content.** The Major Wrapped edition reached the Grand Final with
   no photos, moments or tributes. No Stage Wrapped deck was authored for any
   of the three Swiss stages. PHA-5275 flagged the gap on 11-18. Authoring
   started at 12:58 on Grand Final day (PHA-5862).

## Per stage

| Stage | Published | Wired live | Gap | What broke |
|---|---|---|---|---|
| Stage I (111, HLTV 9303) | Opening matchups on HLTV by 11-22 ~02:45 | Lock moved to 04:00Z by the discovery deploy `sha-3172e42`, 11-22 03:15 | ~30 min (2 days before lock) | Prod checked results against Cologne's layout until `sha-205b3dc` (11-18). crawl4ai unreachable from vps1 until 11-18 15:48, and RAID crawl4ai stuck in `Created` until 11-22. HLTV bracket markup changed. 0 push subscriptions all stage. Stored first match drifted to 04:05Z after lock (restored 11-28). |
| Stage II (112, HLTV 9304) | Drawn after Stage I | Lock moved to 04:00Z by discovery, seen 11-28 00:44 | none (automatic) | Stored first match drifted to 05:00Z after lock, so the 04:00Z openers didn't score in fantasy until the 05:05 fix (PHA-5276). No stage report was written. The issue closed 12-06, five days late. |
| Stage III (113, hub 8302) | First match 12-02 04:00 (PHA-5756) | By discovery. When it lit up was not recorded | unknown | Nobody checked the stage until 12-06, four days after it locked. A hard-wire was tried and reverted because it broke `verify-stage-discovery`. Brandon chose to rely on the overlay (PHA-5270). |
| Playoffs (114/115/116) | HLTV hub match list crawled 11-27 | Hand-committed `SINGAPORE_PLAYOFF_SCHEDULE`, deployed `sha-9dfd102` 11-28 ~04:50 | ~1 day (12 days before lock) | The QF monitor run paused because the AI account was unavailable (12-10). QFs showed `possible: 0` for ~33h, then resolved without intervention. The GF ended ~14:50 on 12-13, and section 116 was still unresolved at 17:09. |

## Did PHA-5276 remove the per-stage manual step?

**For Singapore, no. For the next Major, yes on paper, but it has never run
for real.** PHA-5276 shipped playoff schedule discovery (`playoff-schedule-core.ts`,
the hourly hub match-list crawl and `StageDiscovery.gameTimes`). It also froze
a stage's first match once it has passed (`nextFirstMatchAt`). Singapore's
playoff times were hand-committed on 11-28 as a fast path, and committed games
beat discovered ones, so the overlay was a no-op for this event. The Swiss
stages (PHA-5358) did run automatically: Stage II's and Stage III's locks came
from HLTV with no commit.

Still manual after PHA-5276:
- Brandon's OK for every deploy (a rule, not a gap).
- Checking that a discovered stage actually lit up. Nothing tells you it did,
  and Stage III was never confirmed.
- Whether HLTV's `#1..#n` playoff game order matches Valve's slot order. This
  is unverified, and only the per-slot time label depends on it.
- Watching results lag. The autopilot `STALE` log is on vps1, and the agent
  had no log access.
- All Wrapped content, coin art and photo rights.

## Every manual step

| When | Who | Step | Issue |
|---|---|---|---|
| 11-18 09:04 | agent | Deploy `sha-205b3dc` (event-generic playoffs plus the scoring fix) | PHA-5275 |
| 11-18 15:48 | agent, Brandon's go | Start RAID crawl4ai, set `CRAWL4AI_URL` + token on vps1, recreate container | PHA-5268 |
| 11-20 | Brandon | "go" / "why are we waiting" on a deploy | PHA-5274 |
| 11-22 ~02:45 | agent | `docker start Crawl4AI`; deploy `sha-3172e42` (stage discovery) | PHA-5358 |
| 11-25 02:30 | agent | Deploy `sha-e3396c2` (incomplete-pick sync) | PHA-5268 |
| 11-28 04:43–05:05 | agent | Commit playoff times; deploy `sha-9dfd102`, `sha-010ba8d`; hand-fix the DB to restore 111/112 first match to 04:00Z | PHA-5276 |
| 12-06 04:01 | agent | Supply Stage III facts | PHA-5756 |
| 12-06 | Brandon | Decide no hard-wire for Stage III | PHA-5270 |
| 12-13 11:05 | Brandon | Report the repeated "Stage III is done" push | PHA-5858 |
| 12-13 12:58 onward | Brandon + agent | Write the whole Wrapped: stories, photos, clips, music; five rights and format decisions | PHA-5862 |

## Notifications repeated after deploys (PHA-5858)

The cause is read from the code and not yet confirmed in prod logs.
`stage-end-pushes.ts`, `recap-pushes.ts`, `announcement-pushes.ts` and
`coin-earned-pushes.ts` each dedupe with an in-process `fired` Set. A restart
empties the Set, and the latest completed stage is still Stage III, so every
deploy re-sends the push. It went out on 12-11 twice and on 12-13 once. Fantasy
pushes don't repeat because they use a durable `claimOnce`. **Status:** fixed
in PHA-5858 (merge `00f8c13`): all of them claim the durable push ledger. The
autopilot's 12h owner alerts had the same flaw (an in-process map) and moved to
the ledger in PHA-5863.

## What to automate next

Proposed to Brandon on 2026-12-13; he picked all but item 6 on 2026-12-15.
Status as of PHA-5863's follow-up:

1. **Durable push dedupe** (PHA-5858). Done in PHA-5858: every one-shot push
   claims `push-ledger`. PHA-5863 put the autopilot's own 12h owner alerts on
   the same ledger (`claimEvery`), which had the same restart-repeat flaw.
2. **Wrapped readiness in the self-check.** Merged, and raised to `warn`:
   the owner is pushed the day a stage ends with no deck, and when the playoffs
   arrive with an empty edition.
3. **"Lit up" confirmation for discovered stages.** Built: one owner push per
   section when discovery dates a stage that hasn't locked yet.
4. **Results lag visible without logs.** Built: `results-stale` (warn) finding
   from the same watchdog. Instead of a keyword monitor on `"needs-human"`
   (which would page every 30 minutes for days on a gap that already pushes the
   owner), `autopilot-watch.yml` on GitHub Actions fails when the route is down
   or the self-check has stopped running, which no in-app push can report.
5. **Read-only vps1 logs for the agent.** Done: a forced-command SSH key that
   can only run `docker logs phatt-picks` (AUTOPILOT.md section 7).
6. **crawl4ai restart policy on RAID.** Not picked. It is already `always`
   (checked 2026-12-15); the 11-22 failure was a container left in `Created`.
7. **Content-only deploys pre-approved during a Major.** Recorded in
   AUTOPILOT.md section 6: tell, don't ask.
