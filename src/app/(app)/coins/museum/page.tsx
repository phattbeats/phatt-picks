/**
 * Museum case preview (PHA-5865). Only served when HOTLINE_PREVIEW=1 (the
 * preview container); 404 everywhere else. Sample coins, no database: the
 * case as a profile shows it, the four tiers side by side, and the mint
 * moment on demand (?mint=<tier>).
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { COIN_TIERS, type ChallengeCoin, type CoinTier } from "@/lib/challenge-coin-core";
import { ChallengeCoinShelf, CoinCase, CoinSlot, caseViewFor, museumItems } from "@/components/heat/ChallengeCoinShelf";
import { CoinMint } from "@/components/heat/CoinMint";
import { museumSlots } from "@/lib/challenge-coin-core";

export const metadata = { title: "Museum case preview · HOTLINE" };
export const dynamic = "force-dynamic";

const FIELD = 120;
const SAMPLE: Record<CoinTier, { finish: number; score: number }> = {
  diamond: { finish: 1, score: 186 },
  gold: { finish: 19, score: 151 },
  silver: { finish: 47, score: 128 },
  bronze: { finish: 96, score: 74 },
};

function sample(tier: CoinTier, eventId = 2, slug = "pgl-singapore-2026", name = "PGL Major Singapore 2026"): ChallengeCoin {
  return {
    eventId,
    slug,
    name,
    tier,
    finish: SAMPLE[tier].finish,
    fieldSize: FIELD,
    score: SAMPLE[tier].score,
    earnedAtMs: Date.now(),
    holder: "phattbeats",
  };
}

export default async function MuseumPreview({ searchParams }: { searchParams: Promise<{ mint?: string }> }) {
  if (process.env.HOTLINE_PREVIEW !== "1") notFound();
  const { mint } = await searchParams;
  const mintTier = COIN_TIERS.find((t) => t === mint) ?? null;

  // A real-shaped profile case: Cologne struck silver, Singapore just struck gold.
  const majors = [
    { eventId: 1, name: "IEM Cologne 2026", live: false },
    { eventId: 2, name: "PGL Major Singapore 2026", live: false },
  ];
  const profileCoins = [sample("silver", 1, "iem-cologne-2026", "IEM Cologne 2026"), sample("gold")];
  // The live-Major view: Cologne struck, Singapore still to mint.
  const liveCase = museumItems(museumSlots([{ ...majors[0] }, { ...majors[1], live: true }], [profileCoins[0]]));
  // One coin per tier.
  const tierItems = museumItems(COIN_TIERS.map((t) => ({ kind: "coin" as const, coin: sample(t) })));

  return (
    <div className="pp-page">
      <section className="chap">
        <div className="chap-h">
          <span className="n">PHA-5865 · preview, not on hotline.phatt.vip</span>
          <h2>Premium museum coin case</h2>
          <p>
            Tap any coin to open it full-screen in 3D: drag to turn, double-tap to flip to the engraving, scroll to zoom.{" "}
            <b>Mint moment:</b>{" "}
            {COIN_TIERS.map((t, i) => (
              <span key={t}>
                {i > 0 && " · "}
                <Link href={`/coins/museum?mint=${t}`} prefetch={false}>{t}</Link>
              </span>
            ))}
          </p>
        </div>
      </section>

      {/* As on a profile, after the Grand Final */}
      <ChallengeCoinShelf coins={profileCoins} isSelf={false} owner="phattbeats" playerId="preview" majors={majors} />

      <section className="chap">
        <div className="chap-h">
          <span className="n">During a Major</span>
          <h2>Before the Grand Final</h2>
        </div>
        <CoinCase slots={4} owner={{ name: "phattbeats", coins: 1 }}>
          {liveCase.map((it, i) => (
            <CoinSlot key={i} coin={it.coin} title={it.title} sub={it.sub} subTier={it.coin?.tier} engraved={it.engraved} caseView={it.coin ? caseViewFor(liveCase, i) : null} />
          ))}
        </CoinCase>
      </section>

      <section className="chap">
        <div className="chap-h">
          <span className="n">The four finishes</span>
          <h2>Bronze patina · brushed silver · mirror gold · holographic diamond</h2>
        </div>
        <CoinCase slots={4} owner={{ name: "One of each", coins: 4 }}>
          {tierItems.map((it, i) => (
            <CoinSlot key={i} coin={it.coin} title={it.title} sub={it.sub} subTier={it.coin?.tier} caseView={caseViewFor(tierItems, i)} delay={i * 1.3} />
          ))}
        </CoinCase>
      </section>

      {mintTier && <CoinMint key={mintTier} coin={sample(mintTier)} playerId="preview" force />}
    </div>
  );
}
