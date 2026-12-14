/**
 * Playoffs Wrapped — POC deck builder (#1274).
 *
 * Stage Wrapped (#1051/1052/1054) hands the player a Spotify-Wrapped-style
 * recap when a *Swiss* stage resolves. The Playoffs are different in shape — not
 * sixteen-team Swiss math but a single-elim bracket that ends with one team
 * lifting the trophy — so they deserve their own recap: the climax of the whole
 * Pick'Em. This module is the pure, framework-free spine of that deck. It reuses
 * the exact `WrappedSlide[]` model the existing shell (`StageWrapped.tsx`)
 * already renders, so the POC needs zero new UI — only a new source of slides.
 *
 * The recap is the *finale*, so the gate is strict: it produces an EMPTY deck
 * (the no-op the shell already understands) until the Grand Final has a winner.
 * Mid-tournament — exactly where Cologne sits as this is authored — there is no
 * champion to crown yet, so nothing fires. Once the GF resolves, the deck tells
 * the story: the champion, their road through the bracket, the bracket-buster,
 * and — for a signed-in viewer — how their own bracket called it.
 *
 * Pure + total: missing facts mean "we don't have that beat", never a throw and
 * never a fabricated team or result. `scripts/verify-playoff-wrapped.ts`
 * exercises every branch offline.
 */

import type { WrappedPhoto, WrappedSlide, WrappedTeamLogo } from "./stage-wrapped-core";
import type { StageWrappedRankMove } from "./stage-wrapped-content";
import { regionMetaForPickid } from "./regions-core";
import { SINGAPORE_TEAM_STATS } from "./team-stats-singapore";
import { pinnedFacePhoto } from "./team-stats-core";

/** Per-slide auto-advance for the recap (floored by the shell to MIN_AUTO_ADVANCE_MS). */
const AUTO_MS = 6000;

/* ------------------------------------------------------------------------- *
 * The "dank HLTV photo" twist (#1274).
 *
 * Brandon: "the twist for this wrapped is we include DANK photos from HLTV."
 * These are the real photographer stills from the IEM Cologne Major 2026 sets,
 * curated from the official HLTV galleries and placed per slide (Brandon picked
 * the "license + wire these in" route, 2026-06-20). Each lives under
 * /public/wrapped and carries an HLTV credit; see public/wrapped/CREDITS.md for
 * the per-file source + the rights note. Filenames are stable handles so a
 * future major just drops its own set in.
 * ------------------------------------------------------------------------- */
export const COLOGNE_PHOTOS = {
  /** Cover — the packed LANXESS arena, "thirty-two walked in". */
  cover: {
    src: "/wrapped/major-cover.jpg",
    alt: "The packed LANXESS Arena crowd at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 45%",
  },
  /** The Cathedral — the main stage, wide. */
  cathedral: {
    src: "/wrapped/major-cathedral.jpg",
    alt: "The IEM Cologne Major 2026 main stage, the Cathedral of Counter-Strike",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 42%",
  },
  /** donk / Spirit's Swiss dominance — moody hero portrait. */
  donk: {
    src: "/wrapped/major-donk.jpg",
    alt: "A Team Spirit player on stage at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 30%",
  },
  /** woxic's clinch — a player draped in the Turkish flag. */
  woxic: {
    src: "/wrapped/major-woxic.jpg",
    alt: "An Aurora player draped in the Turkish flag at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 35%",
  },
  /** The Cinderellas — arms-up celebration to the crowd. */
  cinderella: {
    src: "/wrapped/major-cinderella.jpg",
    alt: "A player celebrating with arms raised to the crowd at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 35%",
  },
  /**
   * magixx 1v4 — the hand-to-face disbelief reaction (the QF vs G2 on Mirage).
   * Stand-in reaction still from the HLTV set; swap to the exact magixx frame if
   * we get it (same filename → zero code change).
   */
  magixx: {
    src: "/wrapped/magixx-1v4.jpg",
    alt: "A player, hand to his face in disbelief, at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 30%",
  },
  /** Champion — the trophy. */
  champion: {
    src: "/wrapped/major-champion.jpg",
    alt: "The IEM Cologne Major 2026 champions' trophy on stage",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 45%",
  },
  /** The Last Eight / nations — the crowd, hands up. */
  nations: {
    src: "/wrapped/major-nations.jpg",
    alt: "Fans in the stands at the IEM Cologne Major 2026",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 45%",
  },
  /** Thank you from -phaTT — the fans. */
  thanks: {
    src: "/wrapped/major-thanks.jpg",
    alt: "The IEM Cologne Major 2026 crowd packed into the arena",
    credit: "IEM Cologne Major 2026 · HLTV",
    focus: "50% 45%",
  },
} satisfies Record<string, WrappedPhoto>;

/**
 * Visual assets the builder can't compute itself: a team-logo resolver
 * (pickId → cascade tiers + name, from the playoff bracket's teamMap + logo
 * manifest) and the brand marks. Optional so the builder still yields a valid
 * text-only deck offline; the verify exercises both paths. Mirrors
 * `StageWrappedAssets` so the wiring layer can share one resolver.
 */
export interface PlayoffWrappedAssets {
  resolveTeamLogo?: (pickId: number) => WrappedTeamLogo | null;
  /** Major mark, e.g. "/watch/iem-cologne.png". */
  majorLogoSrc?: string;
  /** Game mark, e.g. "/watch/counter-strike.png". */
  gameLogoSrc?: string;
}

/** One leg of the champion's bracket run, in QF → SF → GF order. */
export interface PlayoffRunLeg {
  /** The team the champion beat on this leg. */
  beatPickId: number;
  round: "QF" | "SF" | "GF";
  /** Optional series score for the caption, e.g. "2-0". */
  score?: string | null;
}

/** The single bracket result that wrecked the most brackets (authored or derived). */
export interface PlayoffBracketBuster {
  /** Short eyebrow override; defaults to "BRACKET BUSTER". */
  eyebrow?: string;
  headline: string;
  body?: string;
  /** The upset winner (and, optionally, who they buried) — for the logo row. */
  winnerPickId: number;
  loserPickId?: number | null;
  /** Caption under the figure, e.g. "9z 2-1 Vitality". */
  figureCaption?: string | null;
  figure?: string | null;
}

/**
 * An authored, already-happened playoff beat — the "historic moments" Brandon
 * asked for, each carrying a dank documentary photo. These are curated (not
 * derived) so the recap has real story even mid-bracket, before there's a
 * champion to crown.
 */
export interface PlayoffMoment {
  id: string;
  eyebrow: string;
  headline: string;
  body?: string;
  figure?: string;
  figureCaption?: string;
  /** Team pickids whose logos illustrate the beat (0–3). */
  logoPickIds?: number[];
  /** Grand Final beats sit AFTER the champion + run slides so they never spoil the crowning (PHA-5862). */
  afterChampion?: boolean;
  /** The dank photo for this beat (cathedral / arena / a player moment). */
  photo?: WrappedPhoto;
  /** A looping highlight clip for the beat (#1274 — the magixx 1v4). When
   *  set it takes the band; `photo` doubles as its poster/fallback. */
  video?: { src: string; poster?: string; alt?: string; credit?: string };
  /** A cut-out player portrait for the beat (#1274 — donk, woxic). */
  portrait?: { src: string; alt?: string };
}

/**
 * The historic Cologne Playoff beats that have ALREADY happened — curated, real,
 * and photo-led. The wiring layer passes these into the deck so the recap shows
 * story now (Cologne is mid-bracket as this is authored), not an empty card that
 * waits for the Grand Final. Add/replace beats as the bracket plays out; the
 * exact live results land here (or get derived) when the matches resolve.
 */
export const COLOGNE_PLAYOFF_MOMENTS: readonly PlayoffMoment[] = [
  {
    id: "po-m-cathedral",
    eyebrow: "THE CATHEDRAL",
    headline: "Welcome to the Cathedral of Counter-Strike.",
    body: "Thirty-two of the best teams in the world came to Cologne to fight through three Swiss stages for one of eight Playoff tickets — into the loudest building in Counter-Strike, the one every player wants to win in.",
    photo: COLOGNE_PHOTOS.cathedral,
  },
  {
    id: "po-m-donk",
    eyebrow: "THE BEST IN THE WORLD",
    headline: "donk turned the Swiss into a highlight reel.",
    body: "Spirit barely conceded a round on the way through Cologne — a clean 3-0 over NaVi, Aurora and 9z, with donk, the Major MVP at sixteen, posting one of the most dominant individual runs the Major has seen. For a stretch, the rest of the field was playing for second.",
    logoPickIds: [81],
    portrait: { src: "/wrapped/cutouts/player-81.webp", alt: "donk" },
  },
  {
    id: "po-m-woxic",
    eyebrow: "A NATION'S RETURN",
    headline: "woxic's 1v4 sent Turkey to the bracket.",
    figure: "1v4",
    figureCaption: "Aurora clinch on Dust2, Stage 3",
    body: "With the Playoff berth on the line, woxic stood up in a 1v4 on Dust2 and won it — sealing Aurora's first run to a Major playoff stage since Copenhagen 2024, and the Turkish core back among the last eight.",
    logoPickIds: [134],
    portrait: { src: "/wrapped/cutouts/player-woxic.webp", alt: "woxic" },
  },
  {
    id: "po-m-cinderellas",
    eyebrow: "THE CINDERELLAS",
    headline: "The two lowest seeds crashed the bracket.",
    figure: "#13 · #15",
    figureCaption: "9z and BetBoom booked Playoff tickets",
    body: "9z (#13) knocked out top-seeded Vitality to make it on a negative round diff, and BetBoom (#15) swept title contender Falcons. Nobody had this bracket — and now they're in the Cathedral.",
    logoPickIds: [112, 137],
    // 9z's luchov as the hero — the bigger upset (downed the #1 seed); both
    // Cinderella teams' logos still show in the row below.
    portrait: { src: "/wrapped/cutouts/player-112.webp", alt: "luchov, 9z" },
    photo: COLOGNE_PHOTOS.cinderella,
  },
  {
    // #1274 (Brandon): "reserve a spot for magixx 1v4 with a pic of his hand
    // on his head in disbelief." Spirit = pickid 81. Wired to a hand-to-face
    // disbelief still from the HLTV set (COLOGNE_PHOTOS.magixx); swap to the
    // exact magixx frame anytime — same filename, zero code change.
    id: "po-m-magixx-1v4",
    eyebrow: "HISTORIC MOMENT",
    headline: "magixx, one man against four — and still standing.",
    figure: "1v4",
    figureCaption: "Spirit past G2, Mirage · the Quarterfinal",
    body: "Last man alive in the Quarterfinal, the round already written off, magixx held one angle and emptied a single AK spray through four G2 players — then froze, hand on his head, not quite believing it himself. Graffiti-worthy. Valve made his face their profile picture. The Cathedral lost its mind.",
    logoPickIds: [81, 59],
    photo: COLOGNE_PHOTOS.magixx,
    // The 30s clip loops in the slide (Brandon, #1274). Muted h264 mp4 under
    // /public/wrapped; the magixx still is its poster/fallback. Source +
    // licensing in public/wrapped/CREDITS.md.
    video: {
      src: "/wrapped/magixx-1v4.mp4",
      poster: COLOGNE_PHOTOS.magixx.src,
      alt: "magixx's 1v4 on Mirage against G2, the IEM Cologne Major 2026 Quarterfinal",
      credit: "magixx 1v4 · IEM Cologne Major 2026",
    },
  },
] as const;

/**
 * A one-slide tribute to a team that made the Cologne last eight. The "big
 * finish" deck (#1274, Brandon: "every team should have at least one slide")
 * gives each of the eight its own card — the global spread of the field is half
 * the story. Copy is grounded in each team's real Cologne run (the Spotlight
 * narratives), so nothing here is invented.
 */
export interface PlayoffTeamTribute {
  pickId: number;
  /** Mono eyebrow tag, mirrors the team's Spotlight tag (e.g. "THE LAST DANCE"). */
  tag: string;
  /** One-line tribute, grounded in the team's real run. */
  blurb: string;
}

/**
 * The eight that walked into the Cathedral, each with a card in the finale deck.
 * Order is a deliberate flow (marquees → rebuilds → Cinderellas), not seeding.
 * Names render through the logo resolver; the region chip on each slide is what
 * makes the "every flag in the building" thread land.
 */
export const COLOGNE_PLAYOFF_TEAMS: readonly PlayoffTeamTribute[] = [
  { pickId: 81, tag: "THE BEST IN THE WORLD", blurb: "donk — a Major MVP at sixteen — and sh1ro behind him. The most feared roster alive walked in barely dropping a round." },
  { pickId: 89, tag: "THE BURDEN OF FIRST", blurb: "ZywOo and apEX. The world #1, the standard the whole scene measures itself against, carrying the weight of the favourite." },
  { pickId: 139, tag: "THE MISSING CROWN", blurb: "NiKo, m0NESY and karrigan — a roster built for one thing: the trophy its biggest star has never lifted." },
  { pickId: 85, tag: "THE LAST DANCE", blurb: "FalleN's last ride, the AWP now molodoy's. Brazil's godfather chasing one more Major as the torch passes in real time." },
  { pickId: 59, tag: "THE REBUILD", blurb: "huNter and a fearless young core — HeavyGod and MATYS — the rebuilt G2 nobody had pegged for the last eight." },
  { pickId: 134, tag: "A NATION'S RETURN", blurb: "XANTARES, MAJ3R, and woxic's 1v4 on Dust2. Turkish Counter-Strike back among the last eight for the first time since Copenhagen." },
  { pickId: 137, tag: "THE LONG WAY BACK", blurb: "Boombl4, a Major-winning captain, dragging an all-Russian young core back to the bracket the hard way." },
  { pickId: 112, tag: "BEYOND BRAZIL", blurb: "luchov and dgt's ace on Overpass. Argentina, Uruguay and Chile — the first South American playoff team without a Brazilian core." },
] as const;

/**
 * Everything about the Major Wrapped deck that belongs to ONE event (PHA-5275):
 * the city/venue copy, the photo set, the curated moments and the team
 * tributes. The builder is event-agnostic; Cologne's set is the original
 * authored deck, Singapore's ships truthful-but-plain (no photos or tributes
 * until its bracket plays out and they're curated) rather than borrowing
 * Cologne's.
 */
export interface PlayoffWrappedEdition {
  eventId: number;
  /** Badge/eyebrow city, e.g. "COLOGNE". */
  city: string;
  /** Prose name, e.g. "the Cologne Major". */
  majorPhrase: string;
  /** Full event name for captions + the brand mark alt, e.g. "IEM Cologne 2026". */
  majorName: string;
  /** Where the bracket is played, e.g. "the Cathedral of Counter-Strike". */
  venue: string;
  /** Mid-bracket cover headline. */
  liveHeadline: string;
  /** "The Last Eight" bridge headline + body. */
  nationsHeadline: string;
  nationsBody: string;
  /** Post-credits stinger body (the next Major). */
  stingerBody: string;
  photos: Partial<Record<"cover" | "champion" | "nations" | "thanks" | "cinderella", WrappedPhoto>>;
  moments: readonly PlayoffMoment[];
  /** Authored tributes; empty → one plain card per seeded QF team (`facts.fieldPickIds`). */
  teams: readonly PlayoffTeamTribute[];
  /** Cut-out player portrait for a team, or null when the event has none. */
  portraitFor: (pickId: number) => string | null;
  /**
   * Bump ONLY when players who already saw this deck should see it again, once
   * (PHA-5862: Singapore's plain deck opened before its stories, photos and
   * closing slides shipped). Unset → 1. Never bump for a typo fix.
   */
  contentVersion?: number;
  /**
   * The -phaTT thank-you, when the edition writes its own (PHA-5862: Singapore
   * closes the year, so it thanks for the year and the Major). Omitted → the
   * original Cologne wording. `signedOut` must carry the sign-in nudge.
   */
  thanks?: { headline: string; signedIn: string; signedOut: string };
  /** "Next year" hype beat after the thank-you (PHA-5862). Omitted → no slide. */
  nextYear?: { eyebrow: string; headline: string; figure: string; figureCaption: string; body: string };
  /**
   * Install-the-app + turn-on-notifications beat (PHA-5862): the QR for someone
   * watching on a desktop, a link for someone already on their phone, and the
   * alerts settings one tap away. Omitted → no slide.
   */
  install?: {
    eyebrow: string;
    headline: string;
    body: string;
    qr: { src: string; alt: string; caption: string };
    cta: { href: string; label: string };
    notifyCta: { href: string; label: string };
  };
}

/** The original IEM Cologne 2026 deck. */
export const COLOGNE_EDITION: PlayoffWrappedEdition = {
  eventId: 26,
  city: "COLOGNE",
  majorPhrase: "the Cologne Major",
  majorName: "IEM Cologne 2026",
  venue: "the Cathedral of Counter-Strike",
  liveHeadline: "Thirty-two walked in. The Cathedral is loud.",
  nationsHeadline: "Thirty-two came. Eight made the Cathedral.",
  nationsBody:
    "Brazil and Argentina, France and Turkey, Russia and Kazakhstan, the rebuilt and the unheralded — the eight that walked out of the gauntlet came from every corner of the world. One bracket, one server, the planet watching the same rounds at once. This is what Counter-Strike does.",
  stingerBody:
    "Next stop: PGL Major Singapore 2026. New bracket, new Cinderellas, new history — same room, same game, same world. See you there. 🌏",
  photos: COLOGNE_PHOTOS,
  moments: COLOGNE_PLAYOFF_MOMENTS,
  teams: COLOGNE_PLAYOFF_TEAMS,
  portraitFor: (pickId) => `/wrapped/cutouts/player-${pickId}.webp`,
};

/** A Singapore team's cut-out: its pinned face (PHA-5359), else the top-rated player's (PHA-5253), or null. */
function singaporePortrait(pickId: number): string | null {
  const pinned = pinnedFacePhoto(pickId);
  if (pinned) return pinned;
  const players = SINGAPORE_TEAM_STATS[pickId]?.roster ?? [];
  const best = [...players].filter((p) => p.photo).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0];
  return best?.photo ?? null;
}


/* ------------------------------------------------------------------------- *
 * PGL Major Singapore 2026 — the authored deck (PHA-5862).
 *
 * Every line below is sourced; the per-claim URLs live in
 * docs/SINGAPORE-WRAPPED-SOURCES.md (HLTV, Liquipedia, Dust2.us, DFRAG,
 * GosuGamers). Nothing here is invented: where a source was thin the claim was
 * softened or dropped. Grand Final beats are `afterChampion` so the deck crowns
 * FURIA before it talks about FalleN's wait or the MVP.
 * ------------------------------------------------------------------------- */
/** Singapore stills from the official HLTV galleries (PHA-5862). Rights + per-file source: public/wrapped/CREDITS.md. */
export const SINGAPORE_PHOTOS = {
  cover: { src: "/wrapped/sg-cover.jpg", alt: "The packed Singapore Indoor Stadium at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 45%" },
  venue: { src: "/wrapped/sg-venue.jpg", alt: "The Singapore Indoor Stadium bowl during the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 45%" },
  flag: { src: "/wrapped/sg-flag.jpg", alt: "The Singapore flag flying outside the venue", credit: "PGL Major Singapore 2026 · HLTV", focus: "60% 35%" },
  thanks: { src: "/wrapped/sg-thanks.jpg", alt: "Phone lights across the dark arena at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 50%" },
  champion: { src: "/wrapped/sg-champion.jpg", alt: "FURIA lift the trophy under confetti at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 30%" },
  fallen: { src: "/wrapped/sg-fallen.jpg", alt: "FalleN lifts the PGL Major Singapore 2026 trophy", credit: "PGL Major Singapore 2026 · HLTV", focus: "45% 30%" },
  nations: { src: "/wrapped/sg-nations.jpg", alt: "Fans on their feet in the stands at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 45%" },
  theone: { src: "/wrapped/sg-theone.jpg", alt: "The One celebrate on stage, arms raised, at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "60% 35%" },
  nip: { src: "/wrapped/sg-nip.jpg", alt: "A NiP player, hands on his face in disbelief, at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "55% 35%" },
  niko: { src: "/wrapped/sg-niko.jpg", alt: "NiKo, hands on his head, at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 35%" },
  molodoy: { src: "/wrapped/sg-molodoy.jpg", alt: "molodoy walks out at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 30%" },
  pyro: { src: "/wrapped/sg-pyro.jpg", alt: "Pyrotechnics over the stage at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 45%" },
  crowd: { src: "/wrapped/sg-crowd.jpg", alt: "Fans pointing at the stage at the PGL Major Singapore 2026", credit: "PGL Major Singapore 2026 · HLTV", focus: "50% 45%" },
} satisfies Record<string, WrappedPhoto>;

export const SINGAPORE_PLAYOFF_MOMENTS: readonly PlayoffMoment[] = [
  {
    id: "sg-m-flyquest",
    photo: SINGAPORE_PHOTOS.flag,
    eyebrow: "THE HOME REGION",
    headline: "FlyQuest went 3-0 and nobody saw it coming.",
    figure: "3-0",
    figureCaption: "FlyQuest, unbeaten through Stage 1",
    body: "The first Major in Southeast Asia opened with the Australians going through Stage 1 without a loss. jks won a 1v4 on Dust2 to keep it alive. For four days, the region had a Cinderella.",
    logoPickIds: [132],
  },
  {
    id: "sg-m-giants-fall",
    photo: SINGAPORE_PHOTOS.venue,
    eyebrow: "GONE BY DAY THREE",
    headline: "s1mple and FaZe were out before Stage 1 ended.",
    figure: "0-3",
    figureCaption: "GOSH, winless in Stage 1",
    body: "s1mple's Major lasted three matches. FaZe followed at 1-3, their worst Major finish since Rio 2022. Thirty-two walked in, and some big names walked straight back out.",
    logoPickIds: [150, 61],
  },
  {
    id: "sg-m-mongolz",
    photo: SINGAPORE_PHOTOS.crowd,
    eyebrow: "ASIA'S LAST STAND",
    headline: "One round from Stage 3. Then double overtime.",
    figure: "19-17",
    figureCaption: "NAVI over The MongolZ, Nuke, Stage 2 decider",
    body: "The MongolZ won the first map and had series point on Nuke. NAVI forced overtime, won it in the second one, then took the decider to end the last Asian run at the first Major in Southeast Asia. The team that survived that night played the Grand Final.",
    logoPickIds: [12, 122],
  },
  {
    id: "sg-m-falcons-out",
    photo: SINGAPORE_PHOTOS.niko,
    eyebrow: "THE CROWN SLIPS",
    headline: "The reigning champions won one series.",
    figure: "1-3",
    figureCaption: "Falcons, out in Stage 3",
    body: "Six months after lifting the trophy in Cologne, Falcons lost to The One, were swept by NiP, and went out to Aurora. Singapore was always going to crown someone new.",
    logoPickIds: [139, 134],
  },
  {
    id: "sg-m-nip-3ot",
    eyebrow: "CINDERELLA FROM STAGE ONE",
    headline: "Three stages. Triple overtime. NiP made the bracket.",
    figure: "22-18",
    figureCaption: "NiP over Legacy, Mirage, Stage 3 decider",
    body: "No other team in Singapore cleared all three Swiss stages. NiP did it the hard way: lost the first map, took the second, and won the last four rounds of a 40-round Mirage. Their first Major playoff since 2022.",
    logoPickIds: [1, 126],
    // The self-hosted NiP cut that already ships for the playoff storylines
    // (PHA-5782): the four straight rounds in triple overtime. Muted loop.
    video: {
      src: "/hype/nip.mp4",
      poster: SINGAPORE_PHOTOS.nip.src,
      alt: "NiP win four straight rounds in triple overtime against Legacy, PGL Major Singapore 2026 Stage 3",
      credit: "NiP vs Legacy · PGL Major Singapore 2026",
    },
  },
  {
    id: "sg-m-the-one-vitality",
    photo: SINGAPORE_PHOTOS.theone,
    eyebrow: "BRACKET BUSTER",
    headline: "The One sent the favorite home in two maps.",
    figure: "2-0",
    figureCaption: "The One over Vitality, Cache 13-11, Inferno 13-7",
    body: "A roster that spent much of the year without an organisation walked into the quarterfinal against Vitality and never gave a map away. They ended it with a last-second retake on Inferno.",
    logoPickIds: [149, 89],
  },
  {
    id: "sg-m-1v5",
    photo: SINGAPORE_PHOTOS.pyro,
    eyebrow: "HISTORIC MOMENT",
    headline: "Two 1v5 clutches in one playoff bracket.",
    figure: "1v5 ×2",
    figureCaption: "stavn on Anubis, b1t on Cache",
    body: "stavn won a round alone against all five of G2 in the quarterfinal. Three days later b1t did it in the Grand Final, taking three and running the clock until the bomb went off. By HLTV's count, Major playoffs had not seen one since 2015. Both of them lost the series.",
    logoPickIds: [1, 12],
  },
  {
    id: "sg-m-fallen",
    photo: SINGAPORE_PHOTOS.fallen,
    afterChampion: true,
    eyebrow: "THE PROFESSOR",
    headline: "FalleN waited 3,808 days for his third Major.",
    figure: "3,808",
    figureCaption: "days since ESL One Cologne 2016, a record gap",
    body: "He had planned to retire after Singapore, then put it off. Two weeks later he lifted the trophy. \"It's my third Major. And what I learned is that it's about the people.\"",
    logoPickIds: [85],
  },
  {
    id: "sg-m-molodoy",
    photo: SINGAPORE_PHOTOS.molodoy,
    afterChampion: true,
    eyebrow: "MOST VALUABLE PLAYER",
    headline: "molodoy played the final at a 1.52.",
    figure: "1.44",
    figureCaption: "event rating, third-highest of any Major MVP",
    body: "He opened the final with a Glock triple and finished it 77-40. Only donk and s1mple have rated higher as Major MVPs. \"My first dream was to win this Major. Now I need to find a new dream.\"",
    logoPickIds: [85],
  },
] as const;

/** The eight that made the Singapore Indoor Stadium, in finishing order. */
export const SINGAPORE_PLAYOFF_TEAMS: readonly PlayoffTeamTribute[] = [
  { pickId: 85, tag: "THE LONG TERM ARRIVED", blurb: "Six series, six wins, and a first Major for the organisation after losing the Cologne final. FalleN lifts it 3,808 days after his last one, with molodoy the MVP." },
  { pickId: 12, tag: "THE LONG ROAD", blurb: "Started in Stage 2, survived two 2-2 deciders including a 19-17 double overtime Nuke, then beat FUT and G2 without dropping a map. Nobody travelled further to reach the final." },
  { pickId: 59, tag: "THE CURSE BREAKERS", blurb: "Beat Vitality, ended a seven-series losing streak to Spirit, and reached the semifinal. Then they won the third-place match over The One to finish on the podium." },
  { pickId: 149, tag: "THE GIANT KILLERS", blurb: "Without an organisation for much of the year, they beat Aurora, Falcons and MOUZ, then Vitality 2-0 in the quarterfinal. Only FURIA had an answer for them." },
  { pickId: 81, tag: "LAST ONES IN", blurb: "Took the final playoff spot from a map down, then led FURIA 1-0 and forced overtime on Dust2 before it slipped away." },
  { pickId: 89, tag: "THE FAVORITE FALLS", blurb: "The favourites lost to G2 on day one of Stage 3, recovered to 3-1, and then went out 0-2 to The One in the quarterfinal." },
  { pickId: 1, tag: "CINDERELLA FROM STAGE ONE", blurb: "The only team to clear all three Swiss stages, sealed 22-18 in triple overtime, for a first Major playoff since 2022. They went out to G2, but not before stavn won a 1v5 on the arena stage." },
  { pickId: 145, tag: "UNBEATEN UNTIL THE STAGE", blurb: "Six series and six wins through two Swiss stages, beating MOUZ, G2 and Spirit on the way. Then they met NAVI and lost two close maps, 10-13 and 11-13." },
] as const;

/** PGL Major Singapore 2026 — its own authored deck; nothing of Cologne's leaks in. */
export const SINGAPORE_EDITION: PlayoffWrappedEdition = {
  eventId: 27,
  city: "SINGAPORE",
  majorPhrase: "the Singapore Major",
  majorName: "PGL Major Singapore 2026",
  venue: "the Singapore Indoor Stadium",
  liveHeadline: "Thirty-two walked in. Singapore is loud.",
  nationsHeadline: "Thirty-two came. Eight made the bracket.",
  nationsBody:
    "Brazil and Ukraine, France and Sweden, Russia and Türkiye: eight teams walked out of three Swiss gauntlets, from every corner of the world, into one bracket at the Singapore Indoor Stadium. One server, the planet watching the same rounds at once. This is what Counter-Strike does.",
  // The organiser (FiReSPORTS) confirmed Buenos Aires in January 2026 and HLTV
  // carried the dates on 2026-12-13, so the stinger names it (PHA-5862 gate).
  stingerBody:
    "Next stop: Buenos Aires. The FiReMAJOR starts May 31, 2027, with the Grand Final on June 20. New bracket, new Cinderellas, new history. Same game, same world. See you there. 🌎",
  photos: { cover: SINGAPORE_PHOTOS.cover, champion: SINGAPORE_PHOTOS.champion, nations: SINGAPORE_PHOTOS.nations, thanks: SINGAPORE_PHOTOS.thanks, cinderella: SINGAPORE_PHOTOS.theone },
  moments: SINGAPORE_PLAYOFF_MOMENTS,
  teams: SINGAPORE_PLAYOFF_TEAMS,
  portraitFor: singaporePortrait,
  // 2 = the finished deck. The plain deck (version 1) auto-opened for some
  // players when the Grand Final resolved; they get this one once.
  contentVersion: 2,
  // PHA-5862 (Brandon, 2026-12-13): the deck has to thank players for the year
  // and the Major, get them excited for Hotline in 2027, and send them to
  // install the app and turn notifications on. Hotline ran both 2026 Majors
  // (Cologne, event 26; Singapore, event 27), so "two Majors" is the app's year.
  thanks: {
    headline: "Thank you for a great year.",
    signedIn:
      "Two Majors, Cologne to Singapore. Every pick you made, every reaction you dropped, every late night watching strangers from across the world play the game we all love: thank you. Counter-Strike puts the whole planet in one room, and you spent 2026 in it with us. From all of us at phaTT: we love this game, and we love you. ♥",
    signedOut:
      "Two Majors, Cologne to Singapore. Every pick, every reaction, every 3am refresh to catch a clutch from the other side of the world: that's what made 2026. Counter-Strike puts the whole planet in one room, and you were in it. Sign in next time and we'll keep your card. From all of us at phaTT: thank you. We love this game, and we love this community. ♥",
  },
  nextYear: {
    eyebrow: "HOTLINE · 2027",
    headline: "Next year gets louder.",
    figure: "2027",
    figureCaption: "the Majors come back around, and so does Hotline",
    body: "New Majors, new brackets, new Cinderellas nobody saw coming. Your picks, the live board, your coins and the next Wrapped will all be here when the first match goes live. This year was the warm-up.",
  },
  install: {
    eyebrow: "STAY ON THE LINE",
    headline: "Put Hotline in your pocket.",
    body: "Install the app and turn on notifications, and you hear it first: before picks lock, when your results land, when your coin is minted. On iPhone, alerts only work from the installed app.",
    qr: {
      src: "/wrapped/qr-hotline-install.svg",
      alt: "QR code for the Hotline install guide at hotline.phatt.vip/pwa",
      caption: "Scan on your phone · hotline.phatt.vip/pwa",
    },
    cta: { href: "/pwa", label: "Install Hotline →" },
    notifyCta: { href: "/settings#alerts", label: "Turn on notifications →" },
  },
};

const EDITIONS: Readonly<Record<number, PlayoffWrappedEdition>> = {
  [COLOGNE_EDITION.eventId]: COLOGNE_EDITION,
  [SINGAPORE_EDITION.eventId]: SINGAPORE_EDITION,
};

/** The Wrapped edition for an event, or null when none is authored (no deck, never a borrowed one). */
export function playoffWrappedEditionFor(eventId: number): PlayoffWrappedEdition | null {
  return EDITIONS[eventId] ?? null;
}

/**
 * The hard, resolved facts of the bracket so far. The wiring layer (a sibling
 * of `stage-wrapped-launch.ts`) derives these from the committed playoff
 * sections + the live answer key; this module only assembles them into slides.
 */
export interface PlayoffWrappedFacts {
  /** Authored historic beats to fold in (already-happened, photo-led). */
  moments?: readonly PlayoffMoment[];
  /** The Grand Final winner's pickid — null until the GF is decided (the gate). */
  championPickId: number | null;
  championName?: string | null;
  /** The team that lost the Grand Final, for the "lifted the trophy over X" beat. */
  runnerUpPickId?: number | null;
  runnerUpName?: string | null;
  /** Series score of the Grand Final, e.g. "3-1". */
  finalScore?: string | null;
  /** The champion's path, QF → GF. Drives the "THE RUN" slide when present. */
  championPath?: PlayoffRunLeg[];
  /** The marquee upset of the bracket, when there is one. */
  bracketBuster?: PlayoffBracketBuster | null;
  /** Total bracket matches (QF+SF+GF) and how many are decided — for honesty copy. */
  totalMatches: number;
  decidedMatches: number;
  /** The seeded QF teams, for an edition with no authored tributes. */
  fieldPickIds?: readonly number[];
}

/** The viewer's bracket performance, assembled by the caller from picks + outcomes. */
export interface PlayoffWrappedPersonal {
  displayName?: string | null;
  avatar?: { src: string | null; label: string } | null;
  /** Bracket matches the viewer called correctly. */
  bracketHits: number;
  /** Bracket matches the viewer picked that have since resolved. */
  bracketResolved: number;
  /** Who the viewer crowned champion (their Grand Final pick), or null. */
  championPickId: number | null;
  championName?: string | null;
  /** Final leaderboard rank after the playoffs, 1-based, or null if unranked. */
  rankAfter?: number | null;
  rankMove?: StageWrappedRankMove | null;
  /** Reaction stamps the viewer dropped on the bracket (The Bleachers), if any. */
  reactionsPlaced?: number | null;
  /**
   * False for a signed-in viewer who made no picks this Major: they still get
   * the signed-in thank-you (and a fantasy recap if they played that), but no
   * score, best-call or placement slides. Unset means "has picks".
   */
  hasPicks?: boolean;
  /**
   * The viewer's whole Major (PHA-5862): every Swiss stage plus the bracket.
   * When set, the deck leads the personal block with this line, folds the
   * bracket ratio into it, and the placement slide reads "#3 of 41".
   */
  major?: PlayoffWrappedMajorLine | null;
  /** How many players entered the Major (the leaderboard the rank is out of). */
  fieldSize?: number | null;
  /** The viewer's boldest right call of the whole Major, or null with none. */
  bestCall?: PlayoffWrappedBestCall | null;
  /** The viewer's fantasy season, or null when they never set a lineup. */
  fantasy?: PlayoffWrappedFantasy | null;
}

/** The viewer's Pick'Em totals over the whole Major. */
export interface PlayoffWrappedMajorLine {
  points: number;
  /** Correct calls / calls that resolved, over every stage and the bracket. */
  correct: number;
  resolved: number;
}

/** The viewer's lowest-consensus correct call across the whole Major. */
export interface PlayoffWrappedBestCall {
  pickId: number;
  teamName: string;
  /** Where it happened, e.g. "Stage I" / "the Quarterfinals". */
  stageLabel: string;
  /** Swiss bucket tag ("3:0" / "3:1 / 3:2" / "0:3"); null for a bracket match. */
  tag: string | null;
  /** Share of the field who made the same call, and the head counts behind it. */
  pct: number;
  count: number;
  total: number;
}

/** The viewer's fantasy season, from the same scoring the fantasy board shows. */
export interface PlayoffWrappedFantasy {
  teamName?: string | null;
  points: number;
  /** Overall rank among managers (ties share a rank) and how many played. */
  rank: number;
  managers: number;
  stagesEntered: number;
  stagesTotal: number;
  /** Their highest-scoring stage. */
  bestStage?: { name: string; points: number; rank: number | null } | null;
  /** Their single highest-scoring player in any one stage. */
  star?: { name: string; teamPickId: number | null; points: number; stageName: string; captain: boolean } | null;
}

/** True when there's a Playoffs Wrapped story to tell — a crowned champion OR at
 * least one authored historic moment (so the recap shows already-happened beats
 * mid-bracket, not just the finale). */
export function playoffWrappedHasContent(facts: Pick<PlayoffWrappedFacts, "championPickId" | "moments">): boolean {
  const hasChampion = facts.championPickId != null && facts.championPickId !== 0;
  return hasChampion || (facts.moments?.length ?? 0) > 0;
}

/** Whether the Grand Final has crowned a champion (the finale slides gate on this). */
function hasChampion(facts: Pick<PlayoffWrappedFacts, "championPickId">): boolean {
  return facts.championPickId != null && facts.championPickId !== 0;
}

const ROUND_WORD: Record<PlayoffRunLeg["round"], string> = {
  QF: "the Quarterfinal",
  SF: "the Semifinal",
  GF: "the Grand Final",
};

/** Resolve a team's display name from facts/personal, falling back to "#<id>". */
function nameFor(pickId: number, assets: PlayoffWrappedAssets, fallback?: string | null): string {
  return assets.resolveTeamLogo?.(pickId)?.name ?? fallback ?? `#${pickId}`;
}

/**
 * Build the ordered Playoffs Wrapped deck.
 *
 * - No champion yet (`championPickId` null/0) → `[]` (the no-op; the shell shows
 *   its honest "nothing to wrap yet" card and the launcher never auto-opens).
 * - `personal === null` (signed-out / no bracket) → cover + champion + run +
 *   buster + sign-in outro, with no personal slides.
 * - `personal` supplied → also the viewer's bracket score, their crowned
 *   champion (with a "YOU CALLED THE CHAMPION" reward when it matched), and rank.
 */
export function buildPlayoffWrappedDeck(
  facts: PlayoffWrappedFacts,
  personal: PlayoffWrappedPersonal | null,
  assets: PlayoffWrappedAssets = {},
  edition: PlayoffWrappedEdition = COLOGNE_EDITION,
): WrappedSlide[] {
  const ed = edition;
  if (!playoffWrappedHasContent(facts)) return [];
  const decided = hasChampion(facts);
  const champId = facts.championPickId ?? 0;

  const slides: WrappedSlide[] = [];
  const eyebrow = `${ed.city} MAJOR · WRAPPED`;

  const logo = (pickId: number | null | undefined): WrappedTeamLogo[] | undefined => {
    if (pickId == null || pickId === 0 || !assets.resolveTeamLogo) return undefined;
    const l = assets.resolveTeamLogo(pickId);
    return l ? [l] : undefined;
  };
  const logoRow = (...pickIds: Array<number | null | undefined>): WrappedTeamLogo[] | undefined => {
    if (!assets.resolveTeamLogo) return undefined;
    const row = pickIds
      .filter((id): id is number => id != null && id !== 0)
      .map((id) => assets.resolveTeamLogo!(id))
      .filter((l): l is WrappedTeamLogo => l != null);
    return row.length ? row : undefined;
  };

  const portrait = (pickId: number, alt: string) => {
    const src = ed.portraitFor(pickId);
    return src ? { src, alt } : undefined;
  };

  const majorBrand = assets.majorLogoSrc
    ? { src: assets.majorLogoSrc, alt: ed.majorName, invert: false }
    : undefined;
  const gameBrand = assets.gameLogoSrc
    ? { src: assets.gameLogoSrc, alt: "Counter-Strike 2", invert: false }
    : majorBrand;

  const championName = decided ? nameFor(champId, assets, facts.championName) : "";

  // 1 — Cover. This is the *Major* Wrapped (Brandon: "32 teams walked in, 1
  // walked out") — the whole Major run, three Swiss gauntlets and the
  // bracket, not just the Playoffs. Copy + closer adapt to whether the Final has
  // crowned a champion: mid-tournament it's a "so far" recap of the moments that
  // already made history; once decided it's the finale. Cathedral photo leads.
  slides.push({
    id: "po-intro",
    kind: "intro",
    eyebrow,
    headline: decided ? "Thirty-two walked in. One walked out." : ed.liveHeadline,
    body: decided
      ? `Three Swiss gauntlets, a single-elimination bracket, and ${ed.venue} named its champion. Before you see how you called it — here's how ${ed.majorPhrase} went down.`
      : `${capitalize(ed.majorPhrase)} is underway — thirty-two teams, three Swiss stages, and it's already made history. Here's the run so far.`,
    brandLogo: majorBrand,
    photo: ed.photos.cover,
    stageBadge: { numeral: "MAJOR", label: ed.city, sub: "WRAPPED" },
    autoAdvanceMs: AUTO_MS,
  });

  // 2 — Authored historic beats (already happened, photo-led).
  const pushMoment = (m: PlayoffMoment) =>
    slides.push({
      id: m.id,
      kind: "moment",
      eyebrow: m.eyebrow,
      headline: m.headline,
      figure: m.figure,
      figureCaption: m.figureCaption,
      body: m.body,
      teamLogos: logoRow(...(m.logoPickIds ?? [])),
      photo: m.photo,
      video: m.video,
      portrait: m.portrait,
      autoAdvanceMs: AUTO_MS,
    });
  // Grand Final beats wait until after the crowning (only when there is one).
  const lateMoments = decided ? (facts.moments ?? []).filter((m) => m.afterChampion) : [];
  for (const m of facts.moments ?? []) if (!lateMoments.includes(m)) pushMoment(m);

  // 3 — The champion (only once the Grand Final is decided).
  if (decided) {
    const overRunnerUp =
      facts.runnerUpPickId && facts.runnerUpPickId !== 0
        ? ` over ${nameFor(facts.runnerUpPickId, assets, facts.runnerUpName)}`
        : "";
    const finalScore = facts.finalScore?.trim();
    slides.push({
      id: "po-champion",
      kind: "moment",
      eyebrow: `CHAMPION OF ${ed.city}`,
      headline: `${championName} lifted the trophy.`,
      figure: "🏆",
      figureCaption: finalScore
        ? `Grand Final${overRunnerUp} · ${finalScore}`
        : overRunnerUp
          ? `Grand Final${overRunnerUp}`.trim()
          : `Champions of ${ed.majorName}`,
      body: `Eight teams entered the single-elim bracket. ${championName} ran the table${overRunnerUp} to be the last team standing in ${ed.venue}.`,
      teamLogos: logo(champId),
      // The champion's marquee player as the hero (#1274) — the playoff field
      // all have a /wrapped/cutouts/player-<pickid>.webp portrait; falls back to the
      // trophy still if absent.
      portrait: portrait(champId, championName),
      photo: ed.photos.champion,
      autoAdvanceMs: AUTO_MS,
    });
  }

  // 4 — The champion's run (only when we have the path).
  const path = decided ? facts.championPath ?? [] : [];
  if (path.length > 0) {
    const legs = path
      .map((leg) => {
        const beat = nameFor(leg.beatPickId, assets);
        const sc = leg.score?.trim() ? ` ${leg.score.trim()}` : "";
        return `${ROUND_WORD[leg.round]}: ${beat}${sc}`;
      })
      .join(" · ");
    slides.push({
      id: "po-run",
      kind: "moment",
      eyebrow: "THE RUN",
      headline: `${championName}'s road to the trophy`,
      figure: `${path.length}-0`,
      figureCaption: "in bracket series on the way to the title",
      body: legs,
      teamLogos: logoRow(...path.map((l) => l.beatPickId)),
      autoAdvanceMs: AUTO_MS,
    });
  }

  for (const m of lateMoments) pushMoment(m);

  // 4 — The bracket-buster (only when authored/derived).
  if (facts.bracketBuster) {
    const b = facts.bracketBuster;
    slides.push({
      id: "po-buster",
      kind: "moment",
      eyebrow: b.eyebrow ?? "BRACKET BUSTER",
      headline: b.headline,
      figure: b.figure ?? undefined,
      figureCaption: b.figureCaption ?? undefined,
      body: b.body,
      teamLogos: logoRow(b.winnerPickId, b.loserPickId),
      autoAdvanceMs: AUTO_MS,
    });
  }

  // 5 — The field: every team that made the Cathedral gets a card (Brandon:
  // "every team should have at least one slide"). A "nations" bridge leads it so
  // the global spread of the eight reads as the story it is, then one tribute
  // per team. Evergreen — shows the moment the playoff field is set, finale or
  // mid-bracket — so the recap always carries the room.
  slides.push({
    id: "po-nations",
    kind: "moment",
    eyebrow: "THE LAST EIGHT",
    headline: ed.nationsHeadline,
    figure: "32 → 8",
    figureCaption: "three Swiss gauntlets, eight survivors",
    body: ed.nationsBody,
    photo: ed.photos.nations,
    autoAdvanceMs: AUTO_MS,
  });
  const tributes: readonly PlayoffTeamTribute[] =
    ed.teams.length > 0
      ? ed.teams
      : (facts.fieldPickIds ?? []).map((pickId) => ({ pickId, tag: "THE LAST EIGHT", blurb: "" }));
  for (const t of tributes) {
    const region = regionMetaForPickid(t.pickId);
    slides.push({
      id: `po-team-${t.pickId}`,
      kind: "moment",
      eyebrow: t.tag,
      headline: nameFor(t.pickId, assets),
      figureCaption: region ? region.label : undefined,
      body: t.blurb || undefined,
      // The team's marquee player as the slide picture (#1274) — cut-out
      // HLTV portrait at /wrapped/cutouts/player-<pickId>.webp; hides itself if absent.
      portrait: portrait(t.pickId, nameFor(t.pickId, assets)),
      teamLogos: logo(t.pickId),
      autoAdvanceMs: AUTO_MS,
    });
  }

  // 6+ — Personal slides (signed-in viewer).
  if (personal) {
    const name = personal.displayName?.trim();
    const hasPicks = personal.hasPicks !== false;
    const major = hasPicks ? personal.major ?? null : null;

    if (major) {
      // The whole Major in one line (PHA-5862); the bracket ratio rides along
      // so the deck does not spend a second slide on it.
      const bracket =
        personal.bracketResolved > 0
          ? ` In the bracket you called ${personal.bracketHits} of ${personal.bracketResolved}.`
          : "";
      slides.push({
        id: "po-your-major",
        kind: "stat",
        eyebrow: "YOUR MAJOR",
        headline: name ? `${name}, your Major.` : "Your Major.",
        figure: `${major.points}`,
        figureCaption: major.points === 1 ? "point" : "points",
        body: `${major.correct} of ${major.resolved} calls landed across the Swiss stages and the bracket.${bracket}`,
        avatar: personal.avatar ?? undefined,
        autoAdvanceMs: AUTO_MS,
      });
    } else if (hasPicks) {
      slides.push({
        id: "po-your-bracket",
        kind: "stat",
        eyebrow: "YOUR BRACKET",
        headline: name ? `${name}, your bracket.` : "Your bracket.",
        figure: `${personal.bracketHits}/${personal.bracketResolved}`,
        figureCaption: "bracket calls landed",
        avatar: personal.avatar ?? undefined,
        autoAdvanceMs: AUTO_MS,
      });
    }

    // Your best call — the right read the fewest other players made.
    if (hasPicks && personal.bestCall) {
      const bc = personal.bestCall;
      const others = bc.count - 1;
      const who =
        bc.total <= 1
          ? "You were the only one who filled that slot."
          : others <= 0
            ? `Nobody else out of ${bc.total} players made that call.`
            : `Only ${bc.count} of ${bc.total} players made that call.`;
      slides.push({
        id: "po-best-call",
        kind: "moment",
        eyebrow: "YOUR BEST CALL",
        headline: bc.tag ? `${bc.teamName} (${bc.tag})` : `${bc.teamName} to win`,
        figure: `${bc.pct}%`,
        figureCaption: "of the field had it",
        body: `Your sharpest read of the Major, from ${bc.stageLabel}. ${who}`,
        teamLogos: logo(bc.pickId),
        autoAdvanceMs: AUTO_MS,
      });
    }

    // Your champion — a settled verdict once the Final is in, a live call before.
    if (hasPicks && personal.championPickId && personal.championPickId !== 0) {
      const yourChampName = nameFor(personal.championPickId, assets, personal.championName);
      const matched = decided && personal.championPickId === champId;
      slides.push({
        id: "po-your-champion",
        kind: "moment",
        eyebrow: "YOUR CHAMPION",
        headline: matched
          ? `You crowned ${yourChampName}.`
          : decided
            ? `You had ${yourChampName}.`
            : `Your pick to lift it: ${yourChampName}.`,
        figure: matched ? "✓" : undefined,
        body: matched
          ? `You called it right — ${yourChampName} lifted the trophy exactly like you said.`
          : decided
            ? `Your title pick was ${yourChampName}; the bracket crowned ${championName}. Next Major.`
            : `You've got ${yourChampName} to win it all. They're still alive in the bracket — hold your breath.`,
        teamLogos: logo(personal.championPickId),
        calledIt: matched
          ? { label: "YOU CALLED THE CHAMPION", sub: "You saw the vision." }
          : undefined,
        autoAdvanceMs: AUTO_MS,
      });
    }

    // The Bleachers — your reactions on the bracket (only when you dropped any).
    if (personal.reactionsPlaced && personal.reactionsPlaced > 0) {
      slides.push({
        id: "po-bleachers",
        kind: "stat",
        eyebrow: "THE BLEACHERS",
        headline: "You were in the building.",
        figure: `${personal.reactionsPlaced}`,
        figureCaption: personal.reactionsPlaced === 1 ? "reaction dropped on the bracket" : "reactions dropped on the bracket",
        body: decided
          ? "Your stamps landed on the picks you backed — unmasked now that the bracket's resolved."
          : "Your stamps are on the picks you backed — they unmask as each match resolves.",
        autoAdvanceMs: AUTO_MS,
      });
    }

    // Where you landed.
    if (hasPicks) slides.push(rankSlide(eyebrow, personal, decided));

    // Your fantasy season (only for a viewer who set at least one lineup).
    if (personal.fantasy) slides.push(fantasySlide(personal.fantasy, logo));
  }

  // Closer, part 1 — the heartfelt thank-you from -phaTT (Brandon: "a very
  // heartfelt thank you from -phaTT ... love for the community of cs and the
  // unity of all the different countries in the world participating and the
  // fans"). For a signed-out viewer it carries a soft nudge to sign in next
  // time; signed-in keeps it pure gratitude.
  slides.push({
    id: "po-thanks",
    kind: "outro",
    eyebrow: "FROM -phaTT",
    headline: ed.thanks?.headline ?? "Thank you for being here.",
    body: ed.thanks
      ? (personal ? ed.thanks.signedIn : ed.thanks.signedOut)
      : !personal
      ? "Every pick, every reaction, every 3am refresh to catch a clutch from the other side of the world — that's what makes this. Counter-Strike puts the whole planet in one room, and you were in it. Sign in next time and we'll keep your card. From all of us at phaTT: thank you. We love this game, and we love this community. ♥"
      : "Every pick you made, every reaction you dropped, every late night you spent watching strangers from across the world play the game we all love — thank you. Counter-Strike puts the whole planet in one room, and you spent this Major in it with us. From all of us at phaTT: we love this game, and we love you. ♥",
    photo: ed.photos.thanks,
    stageBadge: { numeral: "♥", label: "FROM", sub: "phaTT" },
  });

  // PHA-5862 — what's next, then how to stay in the loop. Both sit between the
  // thank-you and the stinger so the deck still ends "will return" → coin. They
  // wait for the viewer (no auto-advance): one is a pitch, the other has a QR to
  // scan and two links to tap.
  if (ed.nextYear) {
    slides.push({
      id: "po-next-year",
      kind: "moment",
      eyebrow: ed.nextYear.eyebrow,
      headline: ed.nextYear.headline,
      figure: ed.nextYear.figure,
      figureCaption: ed.nextYear.figureCaption,
      body: ed.nextYear.body,
      brandLogo: { src: "/brand/lockup-on-dark.png", alt: "Hotline" },
    });
  }
  if (ed.install) {
    slides.push({
      id: "po-install",
      kind: "moment",
      eyebrow: ed.install.eyebrow,
      headline: ed.install.headline,
      body: ed.install.body,
      qr: ed.install.qr,
      cta: ed.install.cta,
      secondaryCta: ed.install.notifyCta,
    });
  }

  // Closer, part 2 — the post-credits stinger (Brandon: "a cheeky see you at the
  // next one hint sort of like a marvel movie 'will return' type shit"). The
  // genuine last beat: the next Major is PGL Singapore 2026.
  slides.push({
    id: "po-stinger",
    kind: "outro",
    eyebrow: "POST-CREDITS",
    headline: "Hotline will return.",
    body: ed.stingerBody,
    brandLogo: gameBrand,
    stageBadge: { numeral: "?", label: "NEXT", sub: "MAJOR" },
  });

  // The challenge-coin CTA is the VERY LAST beat (Brandon: "make sure the
  // challenge coin is after everything else"). A Major mints a collectible coin
  // (#1278) the moment the Grand Final crowns a champion — so the recap signs
  // off by sending them to their shelf; the one-tap CTA closes the deck en route.
  slides.push({
    id: "po-coin",
    kind: "moment",
    eyebrow: "YOUR CHALLENGE COIN",
    headline: `You earned the ${capitalize(ed.city.toLowerCase())} coin.`,
    body: `Playing the Major mints you a collectible challenge coin — its tier set by where you finished. ${capitalize(ed.city.toLowerCase())}'s is on your shelf now. Go give it a spin.`,
    brandLogo: majorBrand,
    cta: { href: "/profile", label: "See your coin →" },
    autoAdvanceMs: AUTO_MS,
  });

  return slides;
}

/** "Where you landed" — leaderboard rank + movement. Mirrors the stage deck;
 *  copy says "final" once the bracket's decided, "current" while it's live. */
function rankSlide(eyebrow: string, p: PlayoffWrappedPersonal, decided: boolean): WrappedSlide {
  const where = decided ? "final" : "current";
  const move = p.rankMove;
  let figure = "—";
  let caption = `Your ${where} spot on the board.`;
  if (move && move.direction !== "new" && move.delta != null) {
    const n = Math.abs(move.delta);
    if (move.direction === "up") {
      figure = `▲${n}`;
      caption = p.rankAfter != null ? `Up to ${p.rankAfter} on the ${where} board` : "You climbed the board";
    } else if (move.direction === "down") {
      figure = `▼${n}`;
      caption = p.rankAfter != null ? `Down to ${p.rankAfter} on the ${where} board` : "You slipped this run";
    } else {
      figure = "—";
      caption = p.rankAfter != null ? `Held at ${p.rankAfter}` : "You held your ground";
    }
  } else if (p.rankAfter != null) {
    figure = `#${p.rankAfter}`;
    caption = `Your ${where} spot on the board`;
  }
  // Whole-Major placement (PHA-5862): the rank is the story, out of the field.
  let body: string | undefined;
  if (p.major && p.rankAfter != null) {
    figure = `#${p.rankAfter}`;
    const field = p.fieldSize != null && p.fieldSize > 0 ? p.fieldSize : null;
    caption = field ? `of ${field} ${field === 1 ? "player" : "players"} on the ${where} board` : `on the ${where} board`;
    body =
      p.rankAfter === 1
        ? "Top of the board. Nobody called this Major better than you."
        : p.rankAfter <= 3
          ? "A podium finish. That is a Major to be proud of."
          : field && p.rankAfter <= Math.ceil(field / 2)
            ? "Top half of the board. The next one is yours to take."
            : "The board resets at the next Major. So do you.";
  }
  return {
    id: "po-rank",
    kind: "standings",
    eyebrow,
    headline: decided ? "Where you finished." : "Where you stand.",
    figure,
    figureCaption: caption,
    body,
    autoAdvanceMs: AUTO_MS,
  };
}

/** "Your fantasy team" — overall rank, points, best stage and top scorer. */
function fantasySlide(
  f: PlayoffWrappedFantasy,
  logo: (pickId: number | null | undefined) => WrappedTeamLogo[] | undefined,
): WrappedSlide {
  const team = f.teamName?.trim();
  const parts: string[] = [];
  parts.push(
    f.stagesEntered >= f.stagesTotal
      ? `${f.points} points across all ${f.stagesTotal} stages.`
      : `${f.points} points from ${f.stagesEntered} of ${f.stagesTotal} stages.`,
  );
  if (f.bestStage && f.stagesEntered > 1) {
    const r = f.bestStage.rank != null ? `, #${f.bestStage.rank} that stage` : "";
    parts.push(`Your best was ${f.bestStage.name}: ${f.bestStage.points} points${r}.`);
  }
  if (f.star && f.star.points > 0) {
    parts.push(
      `Top scorer: ${f.star.name}, ${f.star.points} points in ${f.star.stageName}${f.star.captain ? " as your captain" : ""}.`,
    );
  }
  return {
    id: "po-fantasy",
    kind: "stat",
    eyebrow: "YOUR FANTASY TEAM",
    headline: team ? team : "Your fantasy season.",
    figure: `#${f.rank}`,
    figureCaption: `of ${f.managers} ${f.managers === 1 ? "manager" : "managers"}`,
    body: parts.join(" "),
    teamLogos: logo(f.star?.teamPickId),
    autoAdvanceMs: AUTO_MS,
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
