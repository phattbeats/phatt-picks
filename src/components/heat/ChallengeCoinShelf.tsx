/**
 * The museum coin case (PHA-5865; replaces the felt shelf of #1278). Every
 * player's profile shows a premium display case: dark walnut frame, black
 * velvet bed (or the felt colour they unlocked, PHA-4477), a glass lid with a
 * spotlight pooling on each coin, and an engraved brass nameplate with the
 * player's name and coin count.
 *
 * One slot per registered Major, oldest first like a collection grows: the
 * struck coin, the live Major's well ("strikes at the Grand Final"), a Major
 * they sat out, then empty wells engraved "Next Major" to finish the row.
 * Tapping a coin opens it full-screen in 3D (CoinInspector), lifted out of
 * this same case.
 *
 * Server component. Styles: src/app/styles/sg-coins.css (.cc-*). Paint and
 * box-shadow only, no blur / backdrop-filter (#1269).
 */

import Link from "next/link";
import {
  coinArtSrc,
  coinSerial,
  finishLabel,
  museumSlots,
  type ChallengeCoin,
  type MuseumSlot,
} from "@/lib/challenge-coin-core";
import type { CaseView } from "@/components/heat/CoinInspector";
import type { FeltDef } from "@/lib/progression-core";
import { InspectableCoin } from "@/components/heat/CoinInspector";
import { CoinMint } from "@/components/heat/CoinMint";

export { finishLabel };

/** Display name without the long "CS2 Major Championship" tail. */
export function coinShortName(name: string): string {
  return name.replace(/\s+CS2 Major Championship$/i, "");
}

/** The metal · serial line under a struck coin. */
function coinSub(c: ChallengeCoin): string {
  return [c.tier, coinSerial(c.finish, c.fieldSize) ?? finishLabel(c.finish, c.fieldSize)].filter(Boolean).join(" · ");
}

/**
 * One velvet well. With a `coin` it holds the struck, inspectable coin;
 * without one it's the bare recess, optionally engraved (`engraved`).
 */
export function CoinSlot({
  coin = null,
  title,
  sub,
  subTier,
  engraved = null,
  delay = 0,
  caseView = null,
}: {
  coin?: ChallengeCoin | null;
  /** The slot's brass tag; a slot without one is a bare well. */
  title?: string | null;
  sub?: string | null;
  /** Colours the tag's second line in the coin's metal. */
  subTier?: ChallengeCoin["tier"];
  /** Cut into the velvet of an empty well, e.g. "Next Major". */
  engraved?: string | null;
  delay?: number;
  caseView?: CaseView | null;
}) {
  return (
    <div className={`cc-slot${coin ? ` has ${coin.tier}` : " empty"}`}>
      <span className="cc-spot" aria-hidden="true" />
      {coin ? (
        <div className="cc-coin">
          <InspectableCoin coin={coin} size={240} delay={delay} caseView={caseView} finish />
        </div>
      ) : (
        engraved && <span className="cc-engraved">{engraved}</span>
      )}
      {title && (
        <div className="cc-plate">
          <span className="cc-plate-nm">{title}</span>
          {coin?.holder && <span className="cc-plate-who">{coin.holder}</span>}
          {sub && <span className={`cc-plate-sub${subTier ? ` ${subTier}` : ""}`}>{sub}</span>}
        </div>
      )}
    </div>
  );
}

/** One slot of a case: a coin with its tag, a tag over a bare well, or a bare well. */
export interface CaseItem {
  coin?: ChallengeCoin | null;
  title?: string | null;
  sub?: string | null;
  engraved?: string | null;
}

/** Pad to whole rows of four. */
export function fillRows(items: CaseItem[]): CaseItem[] {
  const n = Math.max(4, Math.ceil(items.length / 4) * 4);
  return [...items, ...Array.from({ length: n - items.length }, () => ({ engraved: "Next Major" }))];
}

/** The inspector's view of the row slot `i` sits in. */
export function caseViewFor(items: CaseItem[], i: number, felt: FeltDef | null = null): CaseView {
  const start = Math.floor(i / 4) * 4;
  return {
    index: i - start,
    felt: felt && felt.key !== "navy" ? felt.tile : null,
    slots: items.slice(start, start + 4).map((it) => ({
      art: it.coin ? coinArtSrc(it.coin.slug, it.coin.tier) : null,
      plate: it.title
        ? { title: it.title, who: it.coin?.holder ?? null, sub: it.sub ?? null }
        : it.engraved
          ? { title: it.engraved, who: null, sub: null }
          : null,
    })),
  };
}

/** Museum slots → case items (tags, engravings). */
export function museumItems(slots: readonly MuseumSlot[]): CaseItem[] {
  return slots.map((s): CaseItem => {
    switch (s.kind) {
      case "coin":
        return { coin: s.coin, title: coinShortName(s.coin.name), sub: coinSub(s.coin) };
      case "minting":
        return { title: coinShortName(s.name), sub: "Strikes at the Grand Final", engraved: "Minting" };
      case "missed":
        return { title: coinShortName(s.name), sub: "Not played", engraved: null };
      case "next":
        return { engraved: "Next Major" };
    }
  });
}

/**
 * The case: walnut frame, velvet bed, glass lid with spotlights, brass
 * nameplate. Children = slots.
 */
export function CoinCase({
  slots,
  felt = null,
  owner = null,
  children,
}: {
  slots: number;
  /** The owner's felt (PHA-4477 unlock) colours the velvet; null = black velvet. */
  felt?: FeltDef | null;
  /** Engraved on the brass nameplate; omit for a case with no plate. */
  owner?: { name: string; coins: number } | null;
  children: React.ReactNode;
}) {
  const cols = Math.max(1, Math.min(slots, 4));
  const custom = felt && felt.key !== "navy" ? felt : null;
  return (
    <div
      className={`cc-case${custom ? ` felt-${custom.key}` : ""}`}
      style={{
        ["--cols" as string]: cols,
        ["--cols-m" as string]: Math.min(cols, 2),
        ...(custom ? { ["--felt" as string]: `${custom.bed} url(${custom.tile})` } : {}),
      } as React.CSSProperties}
    >
      <div className="cc-frame">
        <div className="cc-bed">{children}</div>
        <span className="cc-glass" aria-hidden="true" />
      </div>
      {owner && (
        <div className="cc-nameplate">
          <span className="cc-nameplate-nm">{owner.name}</span>
          <span className="cc-nameplate-n">
            {owner.coins} coin{owner.coins !== 1 ? "s" : ""}
          </span>
        </div>
      )}
    </div>
  );
}

export function ChallengeCoinShelf({
  coins,
  isSelf,
  owner,
  majors,
  playerId,
  felt = null,
  forceMint = false,
}: {
  coins: ChallengeCoin[];
  isSelf: boolean;
  /** The player's display name, on the brass plate. */
  owner: string;
  /** Every registered Major, oldest first; `live` = still to strike. */
  majors: { eventId: number; name: string; live: boolean }[];
  /** Keys the once-per-player mint moment. */
  playerId: string;
  /** The owner's felt (PHA-4477); null = black velvet. */
  felt?: FeltDef | null;
  /** Replay the mint moment even if it has played (preview only). */
  forceMint?: boolean;
}) {
  if (coins.length === 0 && !isSelf) return null;

  const items = museumItems(museumSlots(majors, coins));
  // The newest struck coin is the one the mint moment presents.
  const newest = [...coins].sort((a, b) => b.earnedAtMs - a.earnedAtMs)[0] ?? null;

  return (
    <section className="chap cc-sect" data-tip="profile-coins">
      <div className="chap-h row2">
        <div>
          <h2>Coin case</h2>
        </div>
        <span className="cc-head-r">
          {coins.length > 0 && <span className="eyebrow">{coins.length} struck · tap to inspect</span>}
          <Link href="/coins" prefetch={false} className="eyebrow">Coin holders →</Link>
        </span>
      </div>
      <CoinCase slots={4} felt={felt} owner={{ name: owner, coins: coins.length }}>
        {items.map((it, i) => (
          <CoinSlot
            key={it.coin ? it.coin.eventId : `slot-${i}`}
            coin={it.coin}
            title={it.title}
            sub={it.sub}
            subTier={it.coin?.tier}
            engraved={it.engraved}
            delay={i * 1.3}
            caseView={it.coin ? caseViewFor(items, i, felt) : null}
          />
        ))}
      </CoinCase>
      {isSelf && newest && <CoinMint coin={newest} playerId={playerId} force={forceMint} />}
    </section>
  );
}
