# Operations

Container env vars, HTTP routes, and one-time setup for `pickems.phatt.vip`.

> Spinning up a **new major**? Start with the
> [pre-major checklist](PRE-MAJOR-CHECKLIST.md) — event ids, stage dates, the
> team → pickid → HLTV id mapping, and the per-stage stats refresh routine.

## Environment variables

Every var the running app reads. `.env.example` carries sane defaults — rotate when
convenient, not on a schedule. **Required** = the app errors or skips features when
missing.

| Var | Required | Read by | Behavior |
|---|---|---|---|
| `DATABASE_URL` | yes | Prisma | SQLite path. In-container default `file:/data/phatt-picks.db`. Must point at a real disk path (an Unraid cache/appdata bind), **not** a FUSE `/mnt/user` share — SQLite's WAL locking breaks on FUSE. |
| `NEXTAUTH_URL` | yes | Steam OpenID callback, invite-link builder, session cookie scope | Public origin the app is reached at (`https://pickems.phatt.vip`). Must match the SWAG host exactly or Steam OpenID will reject the realm. |
| `NEXTAUTH_SECRET` | yes | Session JWT signing | Any high-entropy string. **Must be a FIXED value stored in the Unraid template — never set ad-hoc on the running container.** A Force-Update recreates the container from the template; an ad-hoc-only var is dropped, the secret effectively rotates, and **every** existing `phatt_session` cookie fails verification → the entire user base is logged out on the next page load (#982). The boot log prints `[session] NEXTAUTH_SECRET present …` when it's set and a loud `[session] WARNING …` when it's missing/placeholder. Rotating it on purpose (`openssl rand -base64 32`) still invalidates all sessions until users re-login — only do it when you mean to. |
| `STEAM_API_KEY` | yes for live read/write | `src/lib/valve.ts` | Your Steam Web API key from <https://steamcommunity.com/dev/apikey>. Server-side only — never reaches the client. Without it the read pipeline can't pull predictions / items and the write path 401s. |
| `AUTH_CODE_ENCRYPTION_KEY` | yes for Steam users | `src/lib/crypto.ts` | 32-byte hex (64 hex chars). Encrypts each user's Steam Pick'Em auth code at rest with AES-256-GCM. Rotating it invalidates every stored auth code — users have to repaste at `/help/auth-code`. |
| `WRITE_ENABLED` | optional, default `false` | `src/lib/picks-write.ts` (`isWriteEnabled()`) | **DESTRUCTIVE if `true`.** Gates the Steam upload path. When `false`, every `Lock In to Steam` click skips with `Steam sync disabled by owner`; local picks still save. Set to `true` once you're ready to lock real picks on Valve's servers. |
| `ARCADE_URL` / `ARCADE_SURFACE_KID` / `ARCADE_SURFACE_SECRET` | optional, all three or nothing | `src/lib/arcade-sync.ts`, `src/instrumentation.ts` | PHA-4506: report each PHATT ID-linked player's Hotline progression to the arcade (`https://arcade.phatt.vip`) as the signed `hotline` surface. The secret is the arcade's `SURFACE_SECRETS.hotline[<kid>]`; keep it in the template like `NEXTAUTH_SECRET`. Runs after every PHATT ID sign-in and hourly over all linked players; boot logs `[arcade-sync] PHATT ID progression sweep armed — hourly` or `[arcade-sync] off …`. Each sweep logs `sent / new / already there / waiting on first arcade visit`. Every sync replays the whole history with fixed ids, so it is safe to run any number of times. To stop reporting, unset the three vars; what the arcade already holds stays. |
| `OWNER_STEAM_ID` | optional | `src/lib/owner.ts` | SteamID64 (string, e.g. `7656119xxxxxxxxxx`) of the single owner. Unlocks the `/profile` "Admin · Local players" section and the `/api/players/local*` cleanup endpoints. When unset, the gate fails closed (nobody is owner). |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | optional | `src/lib/notify.ts` | Web Push keys. Pre-generated and paired in the template. Generate a fresh pair with `npx web-push generate-vapid-keys` — rotating invalidates every push subscription (users have to re-opt-in). When either is missing, `/api/push/public-key` returns `{ key: null }` and the UI hides the opt-in. |
| `VAPID_SUBJECT` | optional | `src/lib/notify.ts:39` | Contact URI sent with every push. Defaults to `mailto:admin@phatt.vip` when unset. Required by the Web Push spec; web-push will throw without a value. |
| `NODE_ENV` | optional, default `production` in image | `src/app/api/auth/steam/callback/route.ts:103` | Leave as `production` in the deployed container. Gates the session cookie's `secure` flag (`secure: NODE_ENV === "production"`) — set non-`production` only for local HTTP dev. |
| `CRAWL4AI_URL` | optional, default `http://crawl4ai:11235` | `src/lib/swiss-results.ts:66` | Endpoint for the crawl4ai service that fetches HLTV (bypasses Cloudflare). Override only if the container name/port differs. |
| `CRAWL4AI_API_TOKEN` | optional | `src/lib/team-stats.ts:47`, `scripts/gather-team-stats.ts` | Bearer token for crawl4ai. Read by the gather tooling **and** the live on-read team-stats refresh (`/api/team-stats/refresh`). Both send no usable token when unset (the in-network crawl4ai service does not enforce auth). |
| `TURNSTILE_SECRET_KEY` | optional | `src/lib/captcha.ts:27` | Cloudflare Turnstile secret for the local-signup CAPTCHA. When unset, CAPTCHA enforcement is **skipped** (signups still work, no challenge). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | optional | `src/app/login/local/page.tsx` | Public Turnstile site key for the CAPTCHA widget. Name must match **exactly** (a misspelled var = silent no-widget — see GOTCHAS). |
| `TRUSTED_PROXY_HOPS` | optional, default `1` | `src/app/api/auth/local/route.ts:47` | Number of trusted reverse-proxy hops when deriving the client IP from `X-Forwarded-For` for the local-signup per-IP account limit (#1045). Unset / blank / non-positive → `1` (the single SWAG hop). Raise only if you add another trusted proxy in front of SWAG. |
| `STAGE_LOCKS_JSON` | optional | `src/lib/prelock-reminders.ts` | Per-section pick cutoffs for the pre-lock reminder scheduler, e.g. `{"105":{"name":"Stage I","lockAt":"2026-06-02T10:30:00Z"}}`. When unset, the scheduler is registry-driven (#950): it reads the `lockSchedule` of whichever event is currently effectively live — today that's Cologne's committed `COLOGNE_LOCK_SCHEDULE`, but a future Major's reminders follow its own registry entry automatically, with no re-pointing. |
| `EVENT_ID` | optional, default = clock-derived current event | `src/lib/prelock-reminders.ts:67` | Valve tournament event id (the layout's internal id, **not** the HLTV event id). Read by the in-process reminder scheduler. When unset it pins to the registry's current event via `currentEventId(now)` (#1046 removed the old hardcoded `26` default); set it only to pin one specific event for a pre-go-live dry run. |
| `PRELOCK_REMINDERS_DISABLED` | optional, default off | `src/instrumentation.ts` | Set to `1` to turn OFF the in-process pre-lock reminder scheduler. Since #996 the scheduler is **ON by default** with no env required — the old opt-in (`PRELOCK_REMINDERS_ENABLED=1`) lived only on the container and a template Force-Update silently dropped it. A leftover explicit `PRELOCK_REMINDERS_ENABLED=0` also disables. |

### Common tweaks

- **Enable real Steam writes** → set `WRITE_ENABLED=true` and restart. Watch `Lock In to Steam` pill flip from `Steam sync disabled by owner` to `Add your Steam auth code to sync` (or `Synced to Steam (N picks)` once code is stored).
- **Disable push entirely** → unset `VAPID_PUBLIC_KEY`. UI hides the opt-in; existing subscriptions become dormant (no errors, just no deliveries).
- **Move the DB** → change the `/data` Unraid bind, restart. Run `npx prisma db push` against the new path once.
- **Session lifetime** → all `phatt_session` cookies are 30 days and **sliding** (#982): the splash middleware re-stamps a session once it passes the halfway mark, so anyone who keeps using the app never gets logged out. Steam and local now share one lifetime (previously Steam was a non-sliding 7d, which forced a weekly Steam-2FA re-login that looked like "the container logged me out"). To force everyone to re-auth, rotate `NEXTAUTH_SECRET`. Tune the value in `src/lib/session-core.ts` (`SESSION_TTL_*`).

## HTTP routes

### Pages

| Path | Auth | Source |
|---|---|---|
| `/` | open (dashboard chip changes per session) | `src/app/(app)/page.tsx` |
| `/login` | open | `src/app/login/page.tsx` |
| `/login/local` | open (creates local-only player on submit) | `src/app/login/local/page.tsx` |
| `/login/auth` | open | `src/app/login/auth/page.tsx` |
| `/picks` | open (read-only without session); pickable with session | `src/app/(app)/picks/page.tsx` — Swiss stages render bucketed cards, drag-drop + tap-to-arm, `Lock In to Steam` for steam-linked sessions |
| `/leaderboard` | open | `src/app/(app)/leaderboard/page.tsx` |
| `/leaderboard/compare` | open | `src/app/(app)/leaderboard/compare/page.tsx` |
| `/reveal/[section]` | open (gated by reveal-core — only renders once the stage locks) | `src/app/(app)/reveal/[section]/page.tsx` |
| `/news` | open | `src/app/(app)/news/page.tsx` |
| `/players` | open (directory) | `src/app/(app)/players/page.tsx` |
| `/players/[id]` | open | `src/app/(app)/players/[id]/page.tsx` |
| `/profile` | session-gated | Thin redirect (#1275): signed in → `/players/{you}`, signed out → `/settings`. `src/app/(app)/profile/page.tsx` |
| `/settings` | session-gated | Settings hub (#1275): identity/avatar, notification prefs, invite link, cross-device login, claim-guest-picks, owner local-player admin. Gear cog on your own profile links here. (Help & guides moved out to `/info`, and Your Majors to your profile card — #1283.) `src/app/(app)/settings/page.tsx` |
| `/info` | open | Help & guides hub (#1283): links to How-it-works, FAQ, Steam auth-code, player directory, and PWA install. Desktop INFO nav tab; mobile reaches it from Settings. `src/app/(app)/info/page.tsx` |
| `/notifications` | session-gated | Notifications inbox (#1236): every feed item (reactions, stage locks, recap, broadcasts) with per-item read state + mark-all. `src/app/(app)/notifications/page.tsx` |
| `/admin/analytics` | session + owner | Self-hosted traffic + product dashboard (#1277). 403 / hidden for non-owners. `src/app/(app)/admin/analytics/page.tsx` |
| `/faq` | open | `src/app/(app)/faq/page.tsx` |
| `/how-to-play` | open (rules explainer for newcomers — #987) | `src/app/(app)/how-to-play/page.tsx` |
| `/majors` | open (per-player Major history — #949) | `src/app/(app)/majors/page.tsx` |
| `/pwa` | open (install help) | `src/app/(app)/pwa/page.tsx` |
| `/help/auth-code` | open (instructions for capturing the Steam Pick'Em code) | `src/app/(app)/help/auth-code/page.tsx` |
| `/join/[code]` | open (invite-link landing → onboards to a Steam or local session) | `src/app/join/[code]/page.tsx` |

> Pages under the `(app)` route group share the app shell (nav + splash gate);
> `/login*` and `/join/[code]` sit outside it. The folder is `src/app/(app)/…` even
> though the URL has no `(app)` segment — route groups are path-transparent.

### API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | open | `{status, db}` — used by Docker healthcheck. |
| `GET` | `/api/auth/steam` | open | Kick off Steam OpenID 2.0 → redirects to Steam. |
| `GET` | `/api/auth/steam/callback` | open | OpenID callback. Verifies assertion, upserts Player, issues session cookie. Bigint-safe SteamID64 handling (rule #2). |
| `POST` | `/api/auth/steam/authcode` | session | Capture + AES-256-GCM-encrypt the player's per-user Steam Pick'Em auth code. Body `{ authCode }`. Never echoed back. |
| `GET` / `POST` | `/api/auth/local` | open (POST creates session) | Local-player onboarding. #839 dedup rules in `src/lib/local-auth-core.ts`. |
| `POST` | `/api/auth/local/token` | session (local players only) | Mint/rotate the caller's cross-device login token (`Player.loginToken`). Returns `{ token }`. Lets a local player sign in on another device without Steam (#1210). Surfaced as the "Sign in on another device" panel on `/profile`. |
| `GET` | `/api/auth/token-login?t=…` | open | Validate a local-player `loginToken`, mint a session cookie, redirect home. Unknown/invalid token → back to login. Paired with the token-paste panel on `/login/local` (#1225). |
| `POST` | `/api/auth/local/claim` | session (Steam) + same-origin | Bring a guest/local account's picks onto the signed-in **Steam** account (local→Steam merge, #1232). The Steam callback never merges a pre-existing local player, so picks made as a guest would otherwise be stranded; this claims them. Origin-guarded (403 on bad origin). |
| `POST` | `/api/reactions` | session + same-origin | Drop a **Bleachers** stamp on another player's revealed pick (#1211). Body identifies the pick slot + `targetPlayerId` + `stampId` (validated against `bleachers-core` `STAMPS`). One stamp per sender per **target** pick — the `@@unique([senderId,eventId,sectionId,groupId,slotIndex,targetPlayerId])` upsert makes a repeat a **swap**, not additive spam (the `targetPlayerId` is essential because playoff bracket groups are shared across players — #1262). Sender stays masked until the stage resolves. Playoff matches stay reactable one-at-a-time (the resolved→read-only gate is exempted for playoff sections; Swiss stays whole-stage gated). 403 on bad origin. |
| `POST` | `/api/auth/logout` | same-origin | Clear session cookie, 303 redirect to `/login`. POST-only + Origin/Referer guard (#1045 CSRF); a cross-site GET can no longer force a logout. |
| `GET` | `/api/invite` | session | Mint/return the session player's stable invite code + absolute `/join` URL. |
| `GET` | `/api/picks?sectionId=…` | session | List the session player's stored picks. |
| `POST` | `/api/picks` | session | Upsert a batch of picks for one section. Auto-rejects writes to a stage whose `picks_allowed` flipped off or whose outcomes resolved (409 `stage_locked`). Per-pick layout validation via `validatePickAgainstLayout` (400 with reason). |
| `POST` | `/api/picks/sync` | session | **Read path** — fetch live `GetTournamentPredictions` for the session player, mirror into local `Pick` table. Throttled. Graceful degrade. |
| `POST` | `/api/picks/sync-stage` | session | **Write path** — push the session player's locally-stored picks up to Valve via `UploadTournamentPredictions`. Body `{ sectionId }` for a Swiss stage or `{ playoff: true }` for the bracket (one ordered QF→SF→GF call). Returns a `WriteResult` (`ok` / `skipped` / `degraded` / `escalate`); the UI's `Lock In to Steam` pill copies from that shape. |
| `GET` | `/api/leaderboard` | open | Scores all players (local + synced) against resolved `StageOutcome` rows. Picks hidden until stage lock; coin tier only when `synced && hasViewerPass && hasValveCoin` (rule #4). |
| `POST` | `/api/outcomes/ingest` | session (operational) | Pull stage results from Liquipedia / Valve, write `StageOutcome` rows. Event-gated (#844) — responds `reason: "no-locked-unresolved"` when nothing's resolvable; callers MUST back off. |
| `GET` / `POST` | `/api/standings/refresh` | **open (safe by construction)** | Synchronously warm the live Swiss `SwissStandingsCache` by crawling the committed HLTV event pages. Takes no user input (no SSRF), only writes our public standings cache, and the crawl is rate-limited by the ~1h `SourceState` floor (off-window sections no-op; a cold cache always crawls so a stamped-empty slot self-heals). **It then resolves outcomes from the freshly-warmed cache (`bridgeSwissOutcomes`, #937)** — so a headless poke keeps the leaderboard *scoring* through a stage's final matches, not just the standings table, independent of page traffic. The resolve self-gates on each stage's published lock time (no-op before a stage starts) and writes only terminal, layout-validated, idempotent `StageOutcome` rows; a bridge failure never breaks the warm. Hit it after a deploy during a live stage. See `docs/GOTCHAS.md` → "Live bracket renders blank on a freshly deployed container". |
| `GET` / `POST` | `/api/team-stats/refresh` | **open (safe by construction)** | Synchronously warm the team-dossier `TeamStatsCache` by batch-crawling the committed field's HLTV **profiles** (one crawl4ai request for all 32, up to 3 retry passes for Cloudflare-challenged teams). No user input (no SSRF — only the hard-coded `TEAM_SOURCES` profiles), writes only our public dossier cache, gated by the same ~1h `SourceState` floor + `isWithinAnyMatchWindow`. Hit it after a deploy during a stage so the dossier "Last 5" is live (#921). Mirrors `/api/standings/refresh`. |
| `GET` | `/api/fantasy/refresh` | **open (safe by construction)**; `?force=1` and `?event=&hltvEvent=` are owner only | Run one Fantasy ingest tick (PHA-5454) and report each stage's phase, pool size and stored match count. Takes no input that reaches a URL (it reads only the committed HLTV event pages of stages in play), writes only the `FantasyMatch` cache, and is bounded by an 8-minute `SourceState` floor. Owner: `?force=1` skips the floor; `?event=<valve id>&hltvEvent=<hltv id>` reads one whole HLTV event (backfill, or replaying a finished stage as a test). |
| `POST` | `/api/fantasy/lineup` | session | Save the signed-in manager's five for a stage. Rules are enforced server-side; a live stage accepts one late entry and no edits. |
| `POST` | `/api/fantasy/team` | session | Rename the manager's fantasy team (cleaned, 28 characters). |
| `GET` | `/api/autopilot` | open (read-only) | The Major autopilot's status (PHA-1406): each section's phase (`dark`/`scheduled`/`revealed`/`live`/`decided`), committed lock/window/source, Valve's live seeding + lock flag, resolved slots, and the `findings` a human must act on (`needs-human` / `warn` / `info`). No player data. Point an uptime keyword check at `"needs-human"`. See [AUTOPILOT.md](AUTOPILOT.md). |
| `GET` / `POST` | `/api/odds/refresh` | **open (safe by construction)** | Synchronously warm the playoff-Spotlight `SpotlightOddsCache` by fetching the committed bracket matchups from Polymarket gamma-api moneyline markets (#1066). No user input (no SSRF — only the hard-coded `PLAYOFF_MARKET_SLUGS_BY_EVENT[eventId]` registry in `src/lib/spotlight-odds-core.ts`, keyed by event because pickids collide across Majors), writes only our public odds cache, ~1h `SourceState`-floored. Returns `{ status: "gated" }` while the event's registry is empty. Display-only — never touches scoring. Mirrors `/api/standings/refresh`. |
| `POST` | `/api/avatar` | session | Upload a (client-resized) profile picture for the session player. |
| `POST` | `/api/avatar/clubhouse` | session, same-origin, local players only | Body `{ slug }`: set the session player's avatar to a Clubhouse avatar from the pool in `src/lib/clubhouse-avatars.ts` (PHA-5341). Unknown slugs, foil and paths are refused (400); Steam players are refused (403). New local accounts get a random one at signup, and a boot-time backfill gives one to any local player with no avatar (log line `[clubhouse-avatars] backfill: …`). Uploaded photos are never replaced. |
| `POST` | `/api/news/ingest` | session (operational) | Pull/refresh the committed news feed. Back-off semantics like the other ingest routes. |
| `GET` | `/api/push/public-key` | open | VAPID public key for browser subscribe. Returns `{ key: null }` when push isn't configured. |
| `POST` | `/api/push/subscribe` | session | Store a browser `PushSubscription`. Idempotent on endpoint. |
| `POST` | `/api/push/unsubscribe` | session | Remove a subscription by endpoint. No-op if not ours. |
| `POST` | `/api/push/test` | session | Send a sample pre-lock reminder to the caller's own devices. |
| `GET` / `POST` | `/api/notifications` | session | GET assembles the player's notification feed (reactions on their picks, upcoming stage locks at 24h + 1h, recap availability, broadcasts, and coin-earned pings); POST marks everything seen (stamps `Player.notificationsSeenAt`). #1211/1236. |
| `GET` / `PATCH` | `/api/notifications/prefs` | session | Read / update per-kind in-app + push toggles (`Player.notifPrefs` JSON). #1237/1240. |
| `GET` | `/api/notifications/stream` | session | **SSE** (`text/event-stream`) real-time delivery — replaced the old 45s poll. Emits `init` + `update` on feed-fingerprint change, 25s keepalive, hard 10-min lifetime cap + `cancel` flag so a dropped client can't pin CPU (#1241/1244). |
| `POST` | `/api/stats/collect` | open (same-origin, DNT-aware) | Anonymous analytics beacon (#1277). Writes one `PageView` row; honors Do-Not-Track; per-IP rate-limited; **no PII** (country from `CF-IPCountry`, `visitor` = daily-rotating salted IP+UA hash). Same-origin guarded. |
| `GET` | `/api/players/local` | session + owner | Owner-only list of local-only Players (`isLocal && steamId IS NULL`) with `pickCount` and `lastActivity`. 403 for any other session. |
| `DELETE` | `/api/players/local/:id` | session + owner | Owner-only hard delete of one local Player; Prisma cascade wipes their `Pick` + `PushSubscription` rows. Refuses Steam-linked players (400 `not_local`) and self-delete (400 `self_delete`). |
| `GET` / `POST` | `/api/admin/shadowban` | session + owner | PHA-5779. GET lists every player with how they joined (steam / phatt-id / local, invited-by) and `shadowbannedAt`. POST `{ playerId, on }` hides (shadowbans) or reinstates a player. Also on /settings as **Who counts**. |

## Shadowban (PHA-5779)

Hotline sign-up is open: anyone who reaches `hotline.phatt.vip` can sign in with Steam,
PHATT ID or a local name, no invite needed. A stranger is handled with a shadowban, not a delete:

- **The rule** (`src/lib/shadowban-core.ts`): *the population is everyone not shadowbanned,
  plus the viewer.* A hidden player sees themselves on every board, their picks, reveal and
  coins as normal. Nobody else sees them anywhere (their profile 404s), and their picks
  never feed anything shared: leaderboard placement, rank snapshots, consensus / field stats,
  challenge-coin finishes and tiers, recaps, fantasy tables, team-page community share.
  Their reactions are visible only to them and push nobody.
- **The notice**: a hidden player gets a permanent "Your scores aren't counting yet. Get in
  touch with @phaTT" entry in the bell and a banner on /settings.
- **Toggle it** from /settings → *Who counts* (owner only), or `POST /api/admin/shadowban`.
  Reinstating is lossless: picks were never touched, so they rejoin every board on the next
  read. Hiding also drops the player's frozen `RankSnapshot` rows (derived data).
- **New code that reads more than one player must apply the rule**: `byVisiblePlayer(viewerId)`
  on Pick / RankSnapshot queries, `visiblePlayers(viewerId)` on Player queries,
  `visibleSenders(await shadowbannedIds(), viewerId)` on Reaction queries. Background jobs
  pass no viewer. The owner analytics page deliberately sees everyone.


## One-time setup

**The image self-creates its schema on every boot** — the container `CMD`
(`Dockerfile:74`) runs `prisma db push --skip-generate` before starting the server,
so a fresh SQLite file is migrated automatically. New models (`SourceState`,
`SwissStandingsCache`, `PageView`, `NotificationRead`, …) are part of the Prisma schema and get pushed the same way —
no separate migration step. (This is why a Force Update that introduces a new model
"just works" once the new image boots.)

Caches **warm themselves after a deploy**: the live-results tick runs 30s after boot (standings + outcomes) and the hourly slow lane does team stats, odds and news on its first run (PHA-1406, see [AUTOPILOT.md](AUTOPILOT.md)). To warm immediately by hand:

```bash
# inside the container
node scripts/build-logos.ts                       # warm the team logo manifest
curl http://localhost:3000/api/standings/refresh  # warm live Swiss standings + resolve outcomes during a stage
curl http://localhost:3000/api/team-stats/refresh # warm live team-dossier "Last 5" during a stage
curl http://localhost:3000/api/odds/refresh       # warm playoff Spotlight odds (no-op while PLAYOFF_MARKET_SLUGS is empty)
```

## Smoke after a config flip

```
GET  /api/health                   → 200 {"status":"ok","db":"ok"}
open /picks                        → 3 bucket cards on Stage I (2 / 6 / 2)
open /picks (Steam session)        → Lock In to Steam button visible
                                     pill = "Saved locally" or "Synced to Steam (N picks)"
```

If `Lock In` shows `Steam sync disabled by owner`, `WRITE_ENABLED` isn't set true.
If it shows `Add your Steam auth code to sync`, hit `/help/auth-code` and paste.

## Playoff bracket mechanics (reference)

IEM Cologne 2026 (sections `105`–`110`) ran its full arc — Stages I–III, then the QF/SF/GF
bracket — and is now **complete and archived**; there's no "remaining stages" tracking left to
do for it. The mechanics below are evergreen and apply to whichever event is currently live
(PGL Singapore 2026 is next up — see [NEXT-MAJOR.md](NEXT-MAJOR.md)):

- **Bracket:** the single interactive QF→SF→GF picker (`PlayoffBracketPicker` +
  `playoff-bracket-core.ts`) renders from the committed layout + `StageOutcome` (no crawl).
  QF matchups come from the committed layout; tap a winner and they advance to the GF.
- **Schedule (#1007):** per-game playoff times are committed per event (Cologne's in
  `COLOGNE_PLAYOFF_SCHEDULE`, `lock-schedule-core.ts`) and fold into that event's lock schedule
  via `derivePlayoffLocks`. The whole bracket locks at the first quarterfinal; the `/picks` page
  renders a per-game schedule + countdown below the bracket. (Truthful-by-construction: a section
  with no committed game time stays dark, so removing a time degrades gracefully.)
- **One playoff reminder, not three (#1245):** because the bracket is a single Pick'Em that
  locks all at once, `stageLocksFromSchedule` collapses the playoff sections into a single
  **"Playoffs"** pre-lock cutoff (keyed at the first QF), so an opted-in player gets one
  "Playoffs picks lock in …" warning (24h + 1h) — not a separate Quarterfinals / Semifinals /
  Grand Final ping. Per-round locks remain in the event's lock schedule for the countdown/reveal.
- **Outcomes resolve headlessly (#1273):** `refreshLiveResultsTick` drives `ingestOutcomes`
  (the Valve answer key) on every in-process tick, so QF/SF/GF turn green without an owner trigger —
  trusting Valve's live bracket field (which is dynamically seeded) rather than the committed fixture
  seeds. A `detectStalePlayoffOutcomes` watchdog logs `[live-tick] STALE …` if a match is overdue
  past its scheduled start + 6h. If a winner never turns green while early QFs lag later ones
  ("temporally backwards"), it's the seed-swap / off-roster rejection class — see GOTCHAS.
- **"Awaiting official result" (#1016):** a playoff match whose committed start has passed but
  whose winner hasn't resolved yet shows a heat-tinted ⏳ notice on the live bracket (`awaitingResult`
  in `buildPlayoffBracket` + `LivePlayoffBracket`) — the normal ~1h Valve answer-key lag is *not* a
  bug; it self-heals on the next resolve.

## Verify scripts

Each milestone ships an offline harness under `scripts/verify-*.ts` (no bundler,
no DB, no network). Run the **whole suite** with one command:

```
node scripts/verify-all.mjs
```

This spawns every `scripts/verify-*.ts` under `--experimental-strip-types` and
exits non-zero if any fails (CI-gateable). Each line is a `──── name ────`
banner; the tail prints `ALL GREEN` or the list of failures.

To run a single verify on its own, mirror what the runner does:

```
node --experimental-strip-types --import ./scripts/register-ts-resolve.mjs \
     --no-warnings scripts/verify-m9-4-swiss-bucket.ts
```

### Why the `--import ./scripts/register-ts-resolve.mjs` flag

The app uses `moduleResolution: "bundler"` (tsconfig), so source files import
siblings **without** a file extension (e.g. `import { x } from "./swiss-bucket-core"`).
Node's stock ESM resolver does NOT auto-append `.ts`, so any verify whose import
chain reaches such a *value* import dies with `ERR_MODULE_NOT_FOUND` under bare
`--experimental-strip-types`. `register-ts-resolve.mjs` installs a tiny,
zero-dependency resolver hook (`ts-resolve-hook.mjs`) that retries failed
relative specifiers against `.ts`/`.tsx`/`.js`/`/index.ts` — matching what the
bundler would have found. **Do not** add `.ts` extensions to the source imports:
that breaks `tsc`'s bundler resolution unless `allowImportingTsExtensions` is set.
`verify-all.mjs` passes this flag for you.
