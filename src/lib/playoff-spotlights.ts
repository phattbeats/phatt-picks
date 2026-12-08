/**
 * Playoff Spotlights (#1043), the eight teams that survive Swiss are no
 * longer a row of stats. They're a narrative: who they were before Cologne and
 * what they became across Stage 1 → 3. The Spotlight replaces the clinical [i]
 * dossier on the *playoffs* picks page with a story, an event highlight, and a
 * live market line, while the roster / last-5 "tape" stays one tap below.
 *
 * STATUS: all eight playoff qualifiers are authored (see the "All eight playoff
 * teams are now authored" note near the bottom of SPOTLIGHTS). This file is the
 * single place an editor fills per team.
 *
 * HOW EACH OF THE EIGHT IS WRITTEN (the authoring template, Brandon asked):
 *   1. TRIGGER. A team is written the moment it clinches a playoff berth, using
 *      what actually happened at THIS event. No prophecy, no fabricated prose
 *      for un-clinched teams (they stay dossier-only until then).
 *   2. SOURCES. before/during come from the team's real run: HLTV results +
 *      ranking (already in team-stats-core) and the ESL highlight feed. tag and
 *      seedLine restate the verifiable record (e.g. "Advanced 3-0 from Stage 3").
 *   3. VOICE. Gravitas, not a recap (Brandon). Lead with the BIG human storyline,
 *      the career arc and the stakes, not just the scoreline: a legend's last
 *      year (FalleN), a redemption, a Cinderella run from Stage 1. BEFORE = who
 *      they were and what is on the line; NOW = what this run means against that
 *      weight. Two short phone-sized beats, every claim true and sourceable, no
 *      hype we can't back up. No em dashes (use ".", ",", ":").
 *   4. HIGHLIGHT. One official @ESLCSHighlights match reel for that team, trimmed
 *      to a 30-60s window via start/end (no re-hosting). Caption says what + when.
 *   5. ODDS are NOT committed here. They're fetched live (1h refresh) per matchup
 *      once the opponent is set; until then the modal shows "coming soon".
 */

/** A single viewable highlight from THIS event. */
export interface SpotlightHighlight {
  /**
   * Embed strategy. `youtube` is the default, ESL/IEM post per-match highlight
   * reels on YouTube during the event; an iframe (lazy, poster-first) is the one
   * reliable, zero-storage, mobile-clean option. `gif`/`mp4` left open for a
   * self-hosted short loop if we ever cut our own.
   */
  kind: "youtube" | "twitch-clip" | "gif" | "mp4";
  /** YouTube video id / Twitch clip slug / asset path, by `kind`. */
  src: string;
  /** Optional start offset in seconds (YouTube), to land on the play itself. */
  start?: number;
  /**
   * Optional end offset in seconds (YouTube). Paired with `start`, this trims a
   * full ESL match-highlights reel down to a single 30-60s run WITHOUT
   * re-hosting anything, the iframe just stops at `end`. This is how we get a
   * "30s-1m clip" out of a licensed source for free (Brandon, #1043).
   */
  end?: number;
  /** Poster/thumbnail shown before tap (keeps the modal light on mobile). */
  poster?: string;
  /** One line under the clip: what you're watching + where in the run. */
  caption: string;
}

/** The story. Short, this reads on a phone, mid-pick. */
export interface SpotlightNarrative {
  /** All-caps hook, ~2-4 words. e.g. "THE FRENCH JUGGERNAUT". */
  tag: string;
  /** One line on how they got here. e.g. "Seeded #2 · 3-0 through Stage 1". */
  seedLine: string;
  /** Who they were walking in. 1-2 sentences. */
  before: string;
  /** What this event has made them. 1-2 sentences. */
  during: string;
  /**
   * PHA-5782 storyline (Singapore on). When present the modal shows these four
   * as one continuous storyline instead of BEFORE / NOW: the whole season, this
   * Major, the news and rumors around the squad, and what the community is
   * saying, in that order, with no section labels (Brandon: one section). Pregame-show
   * voice, every claim sourced; rumors labelled as rumors.
   */
  beats?: {
    season: string;
    major: string;
    wire: string;
    crowd: string;
  };
}

export interface TeamSpotlight {
  pickid: number;
  narrative: SpotlightNarrative;
  highlight?: SpotlightHighlight;
  /**
   * PHA-5782: our own ~14s fast-cut hype edit (public/hype/*.mp4, cut by
   * scripts/hype/cut-reel.sh from the official highlights). Self-hosted so a
   * muted inline <video> autoplays on iOS, which a YouTube embed never does.
   */
  reel?: string;
}

/**
 * Authored drafts for likely qualifiers, per event (PHA-5275): pickids are
 * per-layout, so Cologne's FURIA (85) must never caption another Major's 85. A team without an
 * entry falls back to the dossier-only view (no fabricated story), so this map
 * can fill in as the bracket seeds without shipping placeholder prose.
 */
const COLOGNE_SPOTLIGHTS: Record<number, TeamSpotlight> = {
  // FURIA, pickid 85. FIRST REAL ENTRY (Brandon, 2026-06-13: "first team is
  // FURIA. good practice."). Narrative + highlight are sourced from this event,
  // not sample prose. FURIA clinched playoffs with a clean 3-0 Stage 3 Swiss run
  // (beat B8, MOUZ, then BB Team), verified via HLTV + the ESL highlight feed.
  85: {
    pickid: 85,
    narrative: {
      tag: "THE LAST DANCE",
      seedLine: "Advanced 3-0 from Stage 3 · B8, MOUZ, BB Team",
      before:
        "Gabriel 'FalleN' Toledo built Brazilian Counter-Strike from nothing and won the Major twice at its 2016 peak. At 34 he has named this his final year as a player. Cologne is one of the last times the godfather takes the Major stage that made him a legend.",
      during:
        "The old king is not going quietly, and he is not alone. FalleN steers while the AWP now belongs to molodoy, the 21-year-old pride of Kazakhstan and reigning Rookie of the Year, with KSCERATO and yuurih grinding beside them. A clean 3-0, and the torch passing from a legend to his heir in real time.",
    },
    // The official ESL per-match highlights reel for the clinch (BB Team vs
    // FURIA, "WINNER TO PLAYOFFS"), trimmed to a ~55s window so the modal plays
    // a short clip, not a 6-minute VOD. start/end do the "stripping" for free,
    // no re-hosting, licensed source. Editor can nudge the window to the exact
    // round; the reel is wall-to-wall action so any window lands on a play.
    highlight: {
      kind: "youtube",
      src: "-VGUL80yL00", // @ESLCSHighlights, verified via oEmbed 2026-06-13
      start: 8, // skip the branded intro card
      end: 63, // ~55s clip
      caption: "FURIA close BB Team to advance 3-0, Stage 3 (ESL highlights)",
    },
  },
  // Team Spirit, pickid 81. SECOND REAL ENTRY (Brandon, 2026-06-14: "SPIRIT is
  // also one of the 3-0 picks, make that so we know the pipeline works"). Clean
  // 3-0 Stage 3 Swiss run (beat NaVi, Aurora, 9z), verified via HLTV + the ESL
  // highlight feed; storyline-first per the template (donk, best player alive).
  81: {
    pickid: 81,
    narrative: {
      tag: "THE BEST IN THE WORLD",
      seedLine: "Advanced 3-0 from Stage 3 · NaVi, Aurora, 9z",
      before:
        "Team Spirit are built around donk, the phenom who won a Major MVP at 16 and has been called the best player alive ever since. Beside him stands sh1ro, a former Major champion and one of the deadliest AWPers of his generation.",
      during:
        "At Cologne the hype has looked modest. donk put up one of the most dominant individual runs the Major has seen on a clean 3-0 over NaVi, Aurora, and 9z, Spirit barely conceding a round. Right now the rest of the bracket is playing for second.",
    },
    // Official ESL per-match reel for the 9z clinch ("CRAZY GAME!"), trimmed to a
    // ~55s window via start/end (no re-hosting), same recipe as FURIA.
    highlight: {
      kind: "youtube",
      src: "G0PbejF_8VA", // @ESLCSHighlights, verified via oEmbed 2026-06-14
      start: 8,
      end: 63,
      caption: "Spirit close 9z to advance 3-0, Stage 3 (ESL highlights)",
    },
  },
  // Aurora, pickid 134. THIRD REAL ENTRY (#1065, authored 2026-06-14 the day
  // they clinched). Advanced 3-1 from the Stage 3 Swiss (beat Monte, G2, 9z; one
  // loss to Spirit), sealed by woxic's 1v4 on Dust2 in the decider, verified via
  // HLTV (event 8301, news 44902) + the ESL highlight feed. Storyline-first per
  // the template: Turkish CS finally back among the last eight.
  134: {
    pickid: 134,
    narrative: {
      tag: "A NATION'S RETURN",
      seedLine: "Advanced 3-1 from Stage 3 · Monte, G2, 9z",
      before:
        "Aurora carry Turkish Counter-Strike on their backs. XANTARES has been the face of the scene for a decade, the most explosive entry rifler of his generation, and for all of it a deep Major run has stayed just out of reach. MAJ3R, the veteran in-game leader, has spent a career trying to take a Turkish core to a stage like this.",
      during:
        "At Cologne they crossed through. A 3-1 over Monte, G2, and 9z, sealed when woxic stood up in a 1v4 on Dust2 with the berth on the line and won it. Their first run to a Major playoff stage since Copenhagen 2024, the Turkish core back among the last eight.",
    },
    highlight: {
      kind: "youtube",
      src: "eAWapDuMuas", // @ESLCSHighlights, oEmbed-verified 2026-06-14
      start: 8,
      end: 63,
      caption: "Aurora close 9z to advance 3-1, Stage 3 (ESL highlights)",
    },
  },
  // Vitality, pickid 89. FOURTH REAL ENTRY (#1065, authored 2026-06-14). The
  // world #1 advanced 3-1 from Stage 3 (beat FUT, MOUZ, BetBoom; an upset loss to
  // 9z along the way), clinched on a clean 2-0 over BetBoom with ZywOo at 1.66,
  // verified via HLTV (event 8301, news 44903) + the ESL feed.
  89: {
    pickid: 89,
    narrative: {
      tag: "THE BURDEN OF FIRST",
      seedLine: "Advanced 3-1 from Stage 3 · FUT, MOUZ, BetBoom",
      before:
        "Vitality came to Cologne ranked number one in the world, built around ZywOo, the AWPer most of the scene calls the best player alive. apEX leads them, the captain who rebuilt his career around that talent. When you are the favorite, anything short of a deep run reads as failure, and they know it.",
      during:
        "Stage 3 made them earn it. An upset loss to 9z, then two three-map grinds past FUT and MOUZ, before a clean 2-0 over BetBoom to advance with ZywOo posting a 1.66 in the clincher. Not the procession the ranking implies, but the world number one is through to the bracket where it means to settle things.",
    },
    highlight: {
      kind: "youtube",
      src: "hQ__kpIsFdI", // @ESLCSHighlights, oEmbed-verified 2026-06-14
      start: 8,
      end: 63,
      caption: "Vitality close BetBoom to advance 3-1, Stage 3 (ESL highlights)",
    },
  },
  // Falcons, pickid 139. FIFTH REAL ENTRY (#1065, authored 2026-06-14).
  // Advanced 3-1 from Stage 3 (beat G2, Monte, NAVI; one loss to BetBoom), the
  // NAVI win on the final Swiss day the clinch, verified via HLTV (event 8301,
  // news 44910/44911) + the ESL feed. Storyline-first: the superteam chasing the
  // one trophy its biggest star has never won.
  139: {
    pickid: 139,
    narrative: {
      tag: "THE MISSING CROWN",
      seedLine: "Advanced 3-1 from Stage 3 · G2, Monte, NAVI",
      before:
        "Falcons were assembled to win a Major. NiKo is one of the finest riflers the game has produced and, for all of it, has never lifted the trophy. m0NESY is the prodigy AWP chasing his first. karrigan, the in-game leader who has stood on that stage and won it, was brought in to take them back.",
      during:
        "Stage 3 went the distance. A 3-1 through G2 and Monte, then a 2-1 over NAVI on the final Swiss day to reach the LANXESS Arena. NiKo has already named the ambition out loud, that this group is built to repeat what karrigan once did. The bracket is where that gets tested.",
    },
    highlight: {
      kind: "youtube",
      src: "t3-h7KOVqOM", // @ESLCSHighlights, oEmbed-verified 2026-06-14
      start: 8,
      end: 63,
      caption: "Falcons close NAVI to advance 3-1, Stage 3 (ESL highlights)",
    },
  },
  // 9z, pickid 112. SIXTH REAL ENTRY (#1198 wave 2, authored 2026-06-15 on
  // clinch). Advanced 3-2 from Stage 3 (beat PARIVISION, Vitality, The MongolZ;
  // losses to Spirit and Aurora), the MongolZ win a win or go home decider that
  // dgt closed with an ace on Overpass. Verified via HLTV (event 8301, clinch
  // match 2394993) + the ESL feed. Storyline-first: the first South American
  // team without a Brazilian core to reach a Major playoff.
  112: {
    pickid: 112,
    narrative: {
      tag: "BEYOND BRAZIL",
      seedLine: "Advanced 3-2 from Stage 3 · PARIVISION, Vitality, The MongolZ",
      before:
        "For twenty years South American Counter-Strike has meant Brazil. 9z carry the other half of the continent, an Argentine organization with a roster drawn from Argentina, Uruguay and Chile, the Spanish speaking scene that had never broken through at a Major.",
      during:
        "At Cologne they broke through. 9z upset the world number one Vitality in the Swiss, then won a do or die decider against The MongolZ, dgt closing it with an ace on Overpass. It is the first time a South American team without a Brazilian core has reached a Major playoff, and luchov, the 25 year old who carried them all event, has them in the last eight.",
    },
    // Official ESL per-match reel for the MongolZ clinch ("LAST CHANCE!"),
    // trimmed to a ~55s window via start/end, same recipe as the rest.
    highlight: {
      kind: "youtube",
      src: "keOcraGlS54", // @ESLCSHighlights, oEmbed-verified 2026-06-15
      start: 8,
      end: 63,
      caption: "9z close The MongolZ to advance 3-2, Stage 3 (ESL highlights)",
    },
  },
  // BetBoom, pickid 137. SEVENTH REAL ENTRY (#1198 wave 2, authored
  // 2026-06-15 on clinch). Advanced 3-2 from Stage 3 (beat The MongolZ, Falcons,
  // FUT; losses to FURIA and Vitality), the FUT sweep a 2-2 elimination decider.
  // Verified via HLTV (event 8301, clinch match 2394994) + the ESL feed.
  // Note: S1ren is BetBoom's registered fifth, but loanee fl4mus (ex-Virtus.pro)
  // stood in across all five Stage 3 matches; the dossier shows the registered
  // roster HLTV lists. Storyline-first: the Major-winning captain's road back.
  137: {
    pickid: 137,
    narrative: {
      tag: "THE LONG WAY BACK",
      seedLine: "Advanced 3-2 from Stage 3 · The MongolZ, Falcons, FUT",
      before:
        "Boombl4 once stood at the very top. In 2021 he was the in game leader who captained Natus Vincere to the Stockholm Major, the organization's first, on a roster whose star s1mple was the tournament MVP. Then he was released, and spent years in the tier below the one he had ruled.",
      during:
        "At Cologne the captain found his way back. At the head of an all Russian lineup built on players in their early twenties, BetBoom beat The MongolZ and Falcons, survived losses to FURIA and Vitality, then swept FUT in a win or go home decider to reach the bracket. The man who once lifted the trophy is back among the last eight.",
    },
    // Official ESL per-match reel for the FUT clinch ("LAST CHANCE!"), trimmed
    // to a ~55s window via start/end, same recipe as the rest.
    highlight: {
      kind: "youtube",
      src: "MhC0VgllurE", // @ESLCSHighlights, oEmbed-verified 2026-06-15
      start: 8,
      end: 63,
      caption: "BetBoom sweep FUT to advance 3-2, Stage 3 (ESL highlights)",
    },
  },
  // G2, pickid 59. EIGHTH REAL ENTRY (#1198 wave 2, authored 2026-06-15 on
  // clinch). Advanced 3-2 from Stage 3 (beat FUT, Legacy, NAVI; losses to
  // Falcons and Aurora), the NAVI win a 2-2 decider that went the full distance
  // (overtime on Inferno, then Mirage). Verified via HLTV (event 8301, clinch
  // match 2394995) + the ESL feed. Storyline-first: the superteam dismantled and
  // rebuilt around youth, back in a Major playoff.
  59: {
    pickid: 59,
    narrative: {
      tag: "THE REBUILD",
      seedLine: "Advanced 3-2 from Stage 3 · FUT, Legacy, NAVI",
      before:
        "A year ago G2 were a superteam built around NiKo and m0NESY, and it did not work. Both stars left for Falcons in 2025, and the organization said so plainly, that it had tried to build a future with them and failed. What was left was huNter, the lone holdover from the old core, and a young, cheaper lineup nobody expected to contend.",
      during:
        "That young G2 has arrived. Through the Stage 3 gauntlet they survived an elimination match with Legacy, then beat NAVI in a 2-2 decider that went the full distance, an overtime escape on Inferno before closing Mirage. HeavyGod, already an MVP this year at BLAST Open London, and MATYS carried a rebuilt roster into the last eight.",
    },
    // Official ESL per-match reel for the NAVI clinch ("LAST SPOT FOR
    // PLAYOFFS!"), trimmed to a ~55s window via start/end, same recipe.
    highlight: {
      kind: "youtube",
      src: "oVt4EwPR4Qo", // @ESLCSHighlights, oEmbed-verified 2026-06-15
      start: 8,
      end: 63,
      caption: "G2 close NAVI to advance 3-2, Stage 3 (ESL highlights)",
    },
  },
  // All eight playoff teams are now authored (FURIA, Spirit, Aurora, Vitality,
  // Falcons, 9z, BetBoom, G2). A pickid with no entry still renders the
  // dossier-only fallback (roster + last 5), never a placeholder story.
};

/**
 * PGL Singapore 2026 (event 27), PHA-5782. The eight quarterfinalists in
 * bracket order (Dec 10: G2-NiP, FUT-NAVI; Dec 11: Vitality-The One,
 * FURIA-Spirit). Four beats each, pregame-show voice. Every claim was sourced
 * on 2026-12-07 (HLTV, Dust2.us, GosuGamers, Strafe, pley.gg, cs2news, team
 * sites), rumors are labelled, and odds are as quoted that week. Reels are the
 * official PGL Counter-Strike Highlights cuts (oEmbed-verified), trimmed to the
 * series-winning rounds. Windows were placed from preview frames, so they may
 * be off by 5-10s.
 */
const SINGAPORE_SPOTLIGHTS: Record<number, TeamSpotlight> = {
  59: {
    pickid: 59,
    narrative: {
      tag: "THE UNLIKELY RUN",
      seedLine: "3-0 in Stage 2 · 3-1 in Stage 3",
      before: "A team outside the top 10 coming off a disappointing season, with a new AWPer and a seven-series losing streak against Spirit.",
      during: "Six series wins from seven, including an upset of Vitality and the win that finally ended the Spirit curse.",
      beats: {
        season: "G2 rebuilt on the fly. NertZ arrived in a March swap that sent malbsMd to Liquid. After a Cologne quarterfinal loss to Spirit they benched SunPayus and brought in r1nkle from NiP for a more aggressive AWP. They kept knocking on the playoff door all year and kept getting turned away.",
        major: "Stage 2 was a 3-0 sweep without a dropped map. Then they opened Stage 3 by taking down Vitality. Legacy fell in overtime on Inferno. Then came Spirit, the team that had beaten them seven straight series. G2 won Nuke 16-14 in overtime, came back from 11-7 down on Ancient and took it 13-11. The curse is dead.",
        wire: "No roster changes. huNter-, NertZ, HeavyGod, MATYS and r1nkle are the five. SunPayus officially left on September 29. Rumor: he is reportedly close to joining FUT on the other side of this bracket.",
        crowd: "After Stage 2 the headlines said G2 could not keep it up. They kept it up. Their Polymarket odds to reach the final jumped 15 points in a week, the biggest climb of any contender, and the books make them favorites over NiP.",
      },
    },
    highlight: { kind: "youtube", src: "beTQMNNb-cE", start: 2618, end: 2648, caption: "G2 take the last round of Ancient 13-11 to beat Spirit and reach the playoffs" },
    reel: "/hype/g2.mp4",
  },
  1: {
    pickid: 1,
    narrative: {
      tag: "CINDERELLA FROM STAGE ONE",
      seedLine: "3-0 in Stage 1 · 3-1 in Stage 2 · 3-2 in Stage 3",
      before: "A rebuilt side outside the world top ten, with a captain on loan and no Major playoff appearance since 2022.",
      during: "The only team in Singapore to clear all three Swiss stages, and the run ended with a 22-18 triple overtime win on Mirage.",
      beats: {
        season: "NiP tore it down over the summer. cairne was benched, Snappi stepped away, Krimbo came in on loan from BIG to call it, and adamb came home from OG in September. The new five won 1win Private Club Season 1 straight away.",
        major: "Three stages. Eleven series. They went 3-0 in Stage 1, beat NAVI in Stage 2 and swept the reigning champions Falcons in Stage 3. Then came the win-or-go-home decider against Legacy, the team that had beaten them twice this year. NiP lost Inferno, took Ancient and won Mirage 22-18 in triple overtime. xKacpersky dropped 36 kills on that map and 65 across the series.",
        wire: "Krimbo's loan from BIG runs through the end of 2026, and no permanent deal has been announced. adamb signed in September and the rest of the roster is settled. No transfer rumors around the five right now.",
        crowd: "Dust2.us calls it a Cinderella run, and coach Xizt could not hide his joy after Legacy. The market still leans G2, at about 1.52 to 2.35. The old Ninjas faithful are back for the club's first Major playoff run of the CS2 era.",
      },
    },
    highlight: { kind: "youtube", src: "hC7p5I0Scs0", start: 4115, end: 4143, caption: "NiP win four straight rounds in triple overtime to break Legacy" },
    reel: "/hype/nip.mp4",
  },
  145: {
    pickid: 145,
    narrative: {
      tag: "THE UNBEATEN DARK HORSE",
      seedLine: "3-0 in Stage 2 · 3-0 in Stage 3",
      before: "The former NAVI Junior core, with a PGL Bucharest trophy and an Esports World Cup final already on the 2026 shelf.",
      during: "The only team in Singapore without a series loss. Six straight wins and the organization's first ever Major playoff.",
      beats: {
        season: "FUT took their first tier-one CS2 trophy in April, crushing Astralis 3-1 in the PGL Bucharest final. In August they marched all the way to the Esports World Cup final and fell 3-1 to Spirit. The ceiling was already proven.",
        major: "Perfect. Stage 2 went FlyQuest, 100 Thieves and Astralis, with dem0n dropping 36 kills on Astralis. Stage 3 went MOUZ, G2 and Spirit, and Spirit were the only team to even take a map. Six series, zero losses.",
        wire: "FUT extended dem0n, dziugss and coach coolio on August 26. Analyst BanKs claimed NAVI offered dziugss and dem0n spots and both reportedly said no, which NAVI never confirmed. Now FUT draw NAVI in the quarterfinal.",
        crowd: "HLTV calls FUT the dark horse of the event and most previews pick them over NAVI. The books cannot split it, around 1.80 against 1.90. The academy against the parent club. Thorin has already said NAVI may regret letting dziugss get away.",
      },
    },
    highlight: { kind: "youtube", src: "T6GQ1VmGHXQ", start: 2840, end: 2868, caption: "FUT close out Anubis 13-9 against Spirit to punch the playoff ticket" },
    reel: "/hype/fut.mp4",
  },
  12: {
    pickid: 12,
    narrative: {
      tag: "SURVIVORS ON THE BRINK",
      seedLine: "3-2 in Stage 2 · 3-2 in Stage 3",
      before: "The IEM Atlanta champions, fresh off a top three in Beijing, hounded by questions about whether this core can win big again.",
      during: "Two straight elimination escapes, a double overtime Nuke against The MongolZ and a sweep of Aurora with everything on the line.",
      beats: {
        season: "NAVI swept GamerLegion 3-0 in May to win IEM Atlanta, and w0nderful took his first career MVP. Then came the slide. Out to G2 at the Cologne Major, 9th to 16th at the Esports World Cup, an early BLAST Open exit. They answered with a top three at IEM Beijing.",
        major: "NAVI live on the edge. Stage 2 came down to a 19-17 double overtime Nuke against The MongolZ. Stage 3 went the same way. They beat Legacy, lost to FURIA, lost to Vitality in overtime of the deciding map, then swept BB and Aurora to survive. makazze was MVP against Aurora.",
        wire: "Rumor: chopper says NAVI plan two roster changes, and insider harumi claims iM's exit is already decided. Draft5 reports NAVI and Legacy are both chasing MIBR's insani. NAVI and iM have confirmed none of it.",
        crowd: "The mood is anxious. Analysts have doubted this core for months, and the rumors landed right before the quarterfinal. The books have them as slight underdogs to FUT, their own former academy team. b1t told HLTV the team always knew its potential was much higher.",
      },
    },
    highlight: { kind: "youtube", src: "o-WfBO-bdAM", start: 2985, end: 3013, caption: "NAVI finish Aurora on Mirage and book a playoff spot" },
    reel: "/hype/navi.mp4",
  },
  89: {
    pickid: 89,
    narrative: {
      tag: "THE TROPHY MACHINE",
      seedLine: "3-1 in Stage 3",
      before: "The most decorated team of 2026, playing through stand-ins and new babies all autumn.",
      during: "G2 beat them in the opener, then they won three straight series to reach the playoffs as the bookmakers' favorite.",
      beats: {
        season: "Five titles before the summer: IEM Krakow, PGL Cluj-Napoca, BLAST Open Rotterdam, IEM Rio and BLAST Rivals Season 1. ZywOo took the Krakow MVP with his best ever big-event rating. Falcons knocked them out of the Cologne quarterfinal, and they answered with StarSeries Fall and a 3-0 ESL Pro League final over MOUZ.",
        major: "G2 took them down in the opener. Vitality did not blink. They beat Astralis, outlasted NAVI 16-12 in overtime on the deciding map, then crushed NiP 13-6 and 13-5. ZywOo went 40-15 in that series.",
        wire: "apEX and mezii are back from paternity leave, after jL stood in at BLAST Open Porto and PGL Masters Bucharest. Those stand-in games changed Vitality's registered roster, so apEX is playing this Major without a player sticker. \"I couldn't ask them to play with another stand-in for my sticker,\" he said. No transfer rumors.",
        crowd: "The favorite. The books have them around 1.13 against The One, and Dust2.us calls them a clear title favorite. The one crack anyone can find is that G2 already beat them in Singapore.",
      },
    },
    highlight: { kind: "youtube", src: "reF_Xoutyqs", start: 1722, end: 1752, caption: "Vitality finish NiP 13-5 on Nuke to clinch a playoff spot" },
    reel: "/hype/vitality.mp4",
  },
  149: {
    pickid: 149,
    narrative: {
      tag: "ROLLS-ROYCE ON THE LINE",
      seedLine: "3-1 in Stage 3",
      before: "The all-Russian lineup 1win picked up from TDK in August, ranked 15th by HLTV and playing under a neutral name.",
      during: "A giant-killing run past Aurora, the reigning champions Falcons and MOUZ turned a mid-table seed into a quarterfinalist.",
      beats: {
        season: "On August 1, 1win benched its whole roster and signed nafany's TDK squad of Ax1Le, fame, BELCHONOKK and ArtFr0st, coached by groove. As TDK they had won the ESL Challenger League Europe Finals. In 1win colors they beat G2, Legacy and Spirit at ESL Pro League and won the Moscow Cyber Games.",
        major: "They swept Aurora, then swept the reigning Major champions Falcons. FURIA stopped them. They came back to beat MOUZ, with Ax1Le at a 2.24 rating on Cache, and held on on Dust2 as MOUZ clawed from 9-3 down to 12-11.",
        wire: "They play as The One because Singapore law bars promoting gambling operators it has not licensed. The roster is unchanged. ArtFr0st is on loan from BetBoom and BELCHONOKK on loan from PARIVISION. No transfer rumors.",
        crowd: "Everyone is talking about the car. The 1win owner promised every player a Rolls-Royce if they win the Major, and the BC.Game CEO matched it and added jewellery. One prediction model gives them a 24% chance against Vitality. The underdog role fits.",
      },
    },
    highlight: { kind: "youtube", src: "VJI0dPiYc7o", start: 2660, end: 2688, caption: "The One hold off the MOUZ comeback on Dust2 and seal the playoffs" },
    reel: "/hype/the-one.mp4",
  },
  85: {
    pickid: 85,
    narrative: {
      tag: "THE WORLD NO. 1",
      seedLine: "3-0 in Stage 3",
      before: "The HLTV No. 1 team on a three-trophy autumn heater, still carrying the scar of a 3-0 loss in the Cologne Major final.",
      during: "The first team through Stage 3 without a series loss, and in a lot of books the Major favorite.",
      beats: {
        season: "FURIA lost two of 2026's biggest finals, to Vitality at IEM Krakow and to Falcons 3-0 in the Cologne Major final. Then the fall turned gold: the Thunderpick World Championship, PGL Masters Bucharest, and a 3-0 sweep of Spirit at BLAST Rivals. That run made them the world No. 1.",
        major: "Clean. They beat NiP 13-11 on both Ancient and Inferno. They dropped Ancient to NAVI, then took Inferno and buried them 13-2 on Mirage. Then they rolled The One 13-1 on Cache and 13-6 on Dust2, with molodoy going 21-6 on Cache.",
        wire: "FalleN is staying. On November 30 he reversed his retirement plans and said he will keep playing in 2027. molodoy told HLTV the team was stunned when he told them at practice on day one in Singapore. No transfer rumors around this five.",
        crowd: "FURIA are favored in the quarterfinal, around 1.72 against 2.00, and about 63 percent of HLTV fans pick them. The quarterfinal looks a lot like a grand final played three rounds early.",
      },
    },
    highlight: { kind: "youtube", src: "bMwJJVGtTbE", start: 1940, end: 1970, caption: "FURIA close out Dust2 13-6 against The One to finish Stage 3 at 3-0" },
    reel: "/hype/furia.mp4",
  },
  81: {
    pickid: 81,
    narrative: {
      tag: "DONK NEVER DIES",
      seedLine: "3-2 in Stage 3 · last team in",
      before: "Three-time 2026 champions led by donk, MVP of all three, but swept by FURIA in the last final they played.",
      during: "Two straight series losses had them one map from home. Then donk dragged them past MOUZ to take the last playoff spot.",
      beats: {
        season: "Spirit beat Falcons 3-0 to win PGL Astana in May. Then they won the Esports World Cup over FUT and BLAST Open Porto over MOUZ, and donk was MVP of all three. The scars are real too. They lost the IEM Rio final to Vitality, the Cologne Major semifinal to Falcons and the BLAST Rivals final to FURIA.",
        major: "They started 2-0 over Astralis and Nemiga. Then FUT beat them and G2 swept them, snapping Spirit's seven-series streak over G2. In the decider against MOUZ they lost Ancient, then won Mirage and Dust2. donk finished 61-38 with a 1.56 rating.",
        wire: "Rumor: Inner Circle owner Alexander Slobozhenko said in late October that Spirit turned down a 10 million dollar offer for donk from an unnamed club. Spirit have not commented, but their marketing head had already said the club rejected more than five approaches for him.",
        crowd: "Underdogs, around 2.00 against FURIA. Dust2.us says Spirit's stumbles in Stage 3 turned a possible grand final into a quarterfinal. Spirit fans point to the 3-2 head-to-head this year. FURIA fans point to November's 3-0.",
      },
    },
    highlight: { kind: "youtube", src: "0n_S4ey_ENM", start: 2935, end: 2965, caption: "Spirit close out Dust2 against MOUZ to take the final playoff spot" },
    reel: "/hype/spirit.mp4",
  },
};

/** eventId → pickid → authored spotlight. Singapore (27): all eight quarterfinalists (PHA-5782). */
const SPOTLIGHTS: Readonly<Record<number, Record<number, TeamSpotlight>>> = {
  26: COLOGNE_SPOTLIGHTS,
  27: SINGAPORE_SPOTLIGHTS,
};

/** The team's spotlight draft for this event, or null if none authored (→ dossier fallback). */
export function spotlightForPickid(eventId: number, pickid: number): TeamSpotlight | null {
  return SPOTLIGHTS[eventId]?.[pickid] ?? null;
}

/**
 * Pickids of every team with an authored spotlight, in insertion order (#1043
 * follow-up). The playoffs page drives its "Qualified for Playoffs" anticipation
 * strip off this before Valve seeds the bracket: as the pipeline authors each
 * newly-clinched team, that team appears in the strip automatically. Once the
 * bracket seeds and real picker tiles exist, the strip yields to them.
 */
export function authoredSpotlightPickids(eventId: number): number[] {
  return Object.keys(SPOTLIGHTS[eventId] ?? {}).map(Number);
}

/**
 * Per-team accent color (#1043 follow-up, Brandon: each spotlight wears the
 * team's own color, not the house orange). Keyed by logo slug so it resolves for
 * every playoff team whether or not a narrative is authored yet. Each hue keeps
 * the team's recognizable color but is tuned to clear WCAG AA (>= 4.5:1) as text
 * against the lightest panel surface (`--surf-3` #35291f), since the accent is
 * used for readable text, not just fills. verify-team-accent enforces this so a
 * future color cannot regress contrast. Monochrome orgs (g2, furi) get a light
 * neutral. Unknown slug yields null, and the modal keeps the house `--heat`.
 */
const TEAM_ACCENT: Record<string, string> = {
  navi: "#f4d11e",
  liq: "#4c95e6",
  g2: "#aeb4bd",
  astr: "#ff5575",
  big: "#4a96e8",
  tyl: "#e96d72",
  mibr: "#f2c200",
  spir: "#ec6c70",
  furi: "#d9d9d9",
  nrg: "#e96c6c",
  vita: "#f2c511",
  hero: "#e76b70",
  pain: "#ea686e",
  shrk: "#1f9be0",
  mouz: "#f36368",
  nine: "#15d3a8",
  gl: "#3da74c",
  mont: "#e27171",
  mngz: "#5094f0",
  lgcy: "#2ec26a",
  lynn: "#ea6b6b",
  fq: "#1faf5a",
  aura: "#9880ff",
  b8: "#f2c500",
  bb: "#ffd400",
  fal: "#16c172",
  m80: "#5798f1",
  pari: "#f2841f",
  fut: "#eb7272",
  gaim: "#a87bf3",
  sinn: "#dd7469",
  thun: "#facb00",
};

/** The team's accent color (hex), or null to fall back to the house `--heat`. */
export function teamAccent(team: { logo: string }): string | null {
  return TEAM_ACCENT[team.logo] ?? null;
}

/** Build the YouTube privacy-enhanced embed URL for a highlight. */
export function youtubeEmbedUrl(h: SpotlightHighlight): string | null {
  if (h.kind !== "youtube") return null;
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
  });
  if (h.start) params.set("start", String(h.start));
  // `end` trims the reel to a short clip (the iframe stops playing at `end`).
  if (h.end) params.set("end", String(h.end));
  return `https://www.youtube-nocookie.com/embed/${h.src}?${params.toString()}`;
}

/** Poster frame for a YouTube highlight (used before the iframe mounts). */
export function youtubePoster(h: SpotlightHighlight): string | null {
  if (h.poster) return h.poster;
  if (h.kind !== "youtube") return null;
  return `https://i.ytimg.com/vi/${h.src}/hqdefault.jpg`;
}
