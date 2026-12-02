// The auction that runs inside the viewer's browser.
//
//   score    = maxPrice x relevance(profile, targeting)    relevance in [0, 1]
//   winner   = highest score among eligible bids (frequency cap, budget, not dismissed)
//   price    = runnerUpScore / winnerRelevance, capped at the winner's own maxPrice
//              (generalised second price); with no runner-up, the reserve price.
//
// The device is untrusted, so the price it claims is checked by the Oracle
// against the committed bids: never more than the winner's committed maxPrice.
import { TOPIC_COUNT, type Vector } from "./taxonomy.ts";

/** Fixed-point scale for relevance so that prices stay exact bigints. */
export const REL_SCALE = 1_000_000n;

/** Cosine similarity of two non-negative vectors, in [0, 1]. */
export function relevance(profile: readonly number[], targeting: readonly number[]): number {
  let dot = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < TOPIC_COUNT; i++) {
    const p = Math.max(0, profile[i] ?? 0);
    const t = Math.max(0, targeting[i] ?? 0);
    dot += p * t;
    a += p * p;
    b += t * t;
  }
  if (a === 0 || b === 0) return 0;
  return Math.min(1, dot / Math.sqrt(a * b));
}

/** Relevance as an integer in [0, REL_SCALE] (what receipts carry). */
export function relevanceFixed(profile: Vector, targeting: Vector): bigint {
  return BigInt(Math.round(relevance(profile, targeting) * Number(REL_SCALE)));
}

export interface AuctionBid {
  campaignId: number;
  maxPrice: bigint; // wei per view
  targeting: Vector;
}

export interface AuctionEntry<B extends AuctionBid> {
  bid: B;
  rel: bigint; // fixed-point relevance
  score: bigint; // maxPrice x rel (scaled by REL_SCALE)
}

export interface AuctionResult<B extends AuctionBid> {
  winner: AuctionEntry<B>;
  runnerUp?: AuctionEntry<B>;
  /** Clearing price in wei. */
  price: bigint;
  /** Every eligible entry, best first. */
  ranked: AuctionEntry<B>[];
}

/**
 * Run a GSP auction over already-eligible bids. `minRelevance` drops ads that
 * are clearly off-topic for this viewer so the feed stays relevant.
 */
export function runAuction<B extends AuctionBid>(
  bids: readonly B[],
  profile: Vector,
  opts: { reserve: bigint; minRelevance?: number },
): AuctionResult<B> | undefined {
  const minRel = BigInt(Math.round((opts.minRelevance ?? 0) * Number(REL_SCALE)));
  const ranked = bids
    .map((bid) => {
      const rel = relevanceFixed(profile, bid.targeting);
      return { bid, rel, score: bid.maxPrice * rel };
    })
    .filter((e) => e.rel > 0n && e.rel >= minRel && e.bid.maxPrice >= opts.reserve)
    .sort((x, y) => (y.score > x.score ? 1 : y.score < x.score ? -1 : x.bid.campaignId - y.bid.campaignId));
  if (!ranked.length) return undefined;
  const [winner, runnerUp] = ranked;
  return { winner, runnerUp, price: clearingPrice(winner, runnerUp, opts.reserve), ranked };
}

/** GSP price: what the winner needed to beat the runner-up, capped at its maxPrice. */
export function clearingPrice(
  winner: { bid: { maxPrice: bigint }; rel: bigint },
  runnerUp: { score: bigint } | undefined,
  reserve: bigint,
): bigint {
  let price = reserve;
  if (runnerUp && winner.rel > 0n) {
    const needed = (runnerUp.score + winner.rel - 1n) / winner.rel; // ceil
    if (needed > price) price = needed;
  }
  return price > winner.bid.maxPrice ? winner.bid.maxPrice : price;
}

// ------------------------------------------------------------------ earnings

/** Viewer share of the clearing price, in basis points. */
export const VIEWER_SHARE_BPS = 7000n;
/** Attention multiplier range, in basis points (0.5x to 1.4x). */
export const MULT_MIN_BPS = 5000n;
export const MULT_MAX_BPS = 14000n;

/**
 * Split of one verified view. The advertiser pays `clearing x min(1, m)`
 * (weaker attention costs less), the viewer earns `clearing x 70% x m`,
 * the protocol keeps the rest (at most 30% of what the advertiser pays).
 */
export function splitView(clearing: bigint, multiplierBps: bigint): { debit: bigint; credit: bigint } {
  const m = multiplierBps < MULT_MIN_BPS ? MULT_MIN_BPS : multiplierBps > MULT_MAX_BPS ? MULT_MAX_BPS : multiplierBps;
  const debit = m < 10_000n ? (clearing * m) / 10_000n : clearing;
  const credit = (clearing * VIEWER_SHARE_BPS * m) / 100_000_000n;
  return { debit, credit: credit > debit ? debit : credit };
}
