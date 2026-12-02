// Watchdog: looks for bot-farm patterns while earnings are still pending.
//
// No single signal convicts an account (a client can fake anything it
// controls). Signals that are expensive to fake at scale are combined, and the
// decision is explained in plain words for the advertiser dashboard:
//   - accounts funded by the same wallet (visible on chain)
//   - bursts of new accounts registered within a few blocks
//   - identical timing across accounts (receipts arriving in lockstep)
//   - answers too fast for a human, or too perfect
//   - correlated behaviour (identical watch times)
import { searchTxs, eventAttr, pqAccount, type ChainOpts } from "@veilads/core";

export interface ViewerFacts {
  address: string; // evm, lowercase
  bech32: string;
  funder?: string;
  fundedHeight?: number;
  regHeight?: number;
}

export interface ReceiptFacts {
  viewer: string;
  at: number;
  rts: number[];
  correct: number;
  answered: number;
  watchedMs: number;
}

export interface Verdict {
  address: string;
  score: number;
  reasons: string[];
  cluster?: string;
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const stdev = (xs: number[]) => {
  if (xs.length < 2) return Infinity;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

/** Who funded an account first (a bank transfer or a fee grant), from chain events. */
export async function funderOf(bech32: string, o: ChainOpts): Promise<{ funder?: string; height?: number }> {
  const grants = await searchTxs(`set_feegrant.grantee='${bech32}'`, { ...o, limit: 1 }).catch(() => []);
  const transfers = await searchTxs(`transfer.recipient='${bech32}'`, { ...o, limit: 1 }).catch(() => []);
  const firsts: { funder?: string; height: number }[] = [];
  if (grants[0]) firsts.push({ funder: eventAttr(grants[0].events, "set_feegrant", "granter"), height: Number(grants[0].height) });
  if (transfers[0]) {
    const ev = transfers[0].events;
    const sender = eventAttr(ev, "transfer", "sender") ?? eventAttr(ev, "coin_spent", "spender") ?? eventAttr(ev, "message", "sender");
    firsts.push({ funder: sender, height: Number(transfers[0].height) });
  }
  firsts.sort((a, b) => a.height - b.height);
  return firsts[0] ?? {};
}

export async function registrationHeight(bech32: string, o: ChainOpts): Promise<number | undefined> {
  return (await pqAccount(bech32, o)).createdAtHeight;
}

/**
 * Score every viewer. `sponsors` are accountable funders (the VeilAds relayer's
 * rate-limited onboarding grants): funding by them is not a cluster signal.
 */
export function assess(viewers: ViewerFacts[], receipts: ReceiptFacts[], sponsors: Set<string>): Verdict[] {
  const byViewer = new Map<string, ReceiptFacts[]>();
  for (const r of receipts) byViewer.set(r.viewer, [...(byViewer.get(r.viewer) ?? []), r]);

  // clusters by funder
  const clusters = new Map<string, ViewerFacts[]>();
  for (const v of viewers) {
    if (!v.funder || sponsors.has(v.funder)) continue;
    clusters.set(v.funder, [...(clusters.get(v.funder) ?? []), v]);
  }

  const out: Verdict[] = [];
  for (const v of viewers) {
    const rs = byViewer.get(v.address) ?? [];
    if (rs.length < 2) continue; // never judge on a single moment
    const reasons: string[] = [];
    let score = 0;
    const cluster = v.funder && !sponsors.has(v.funder) ? clusters.get(v.funder) ?? [] : [];

    if (cluster.length >= 3) {
      score += 0.35;
      const heights = cluster.map((x) => x.fundedHeight ?? 0);
      const sameBlock = new Set(heights).size === 1;
      reasons.push(`${cluster.length} accounts funded by one wallet ${short(v.funder!)}${sameBlock ? " in a single transaction" : ""}`);
      const regs = cluster.map((x) => x.regHeight).filter((h): h is number => !!h);
      if (regs.length >= 3 && Math.max(...regs) - Math.min(...regs) <= 150) {
        score += 0.2;
        reasons.push(`${regs.length} accounts registered within ${Math.max(...regs) - Math.min(...regs) + 1} blocks`);
      }
      // lockstep: receipts of cluster members arriving within 1.5 s of each other
      const mine = rs.map((r) => r.at);
      const others = cluster.filter((x) => x.address !== v.address).flatMap((x) => (byViewer.get(x.address) ?? []).map((r) => r.at));
      const aligned = mine.filter((t) => others.some((o) => Math.abs(o - t) < 1500)).length;
      if (mine.length >= 2 && aligned / mine.length >= 0.6) {
        score += 0.25;
        reasons.push(`views in lockstep with other accounts of the same wallet (${aligned}/${mine.length} within 1.5 s)`);
      }
    }

    const rts = rs.flatMap((r) => r.rts);
    const fast = rts.filter((t) => t < 350).length;
    if (rts.length >= 2 && fast / rts.length >= 0.5) {
      score += 0.3;
      reasons.push(`answers in ${Math.round(median(rts))} ms on median (people need ~600 ms or more)`);
    }
    const answered = rs.reduce((a, r) => a + r.answered, 0);
    const correct = rs.reduce((a, r) => a + r.correct, 0);
    if (answered >= 6 && correct === answered && stdev(rts) < 80) {
      score += 0.25;
      reasons.push(`${answered}/${answered} correct with robotic timing (±${Math.round(stdev(rts))} ms)`);
    }
    const watched = rs.map((r) => r.watchedMs);
    if (watched.length >= 3 && stdev(watched) < 5) {
      score += 0.15;
      reasons.push(`identical watch time on every ad (±${Math.round(stdev(watched))} ms)`);
    }
    if (score > 0) out.push({ address: v.address, score: Math.min(1, score), reasons, cluster: cluster.length >= 3 ? v.funder : undefined });
  }
  return out;
}

const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-4)}`;
export const FLAG_THRESHOLD = 0.6;
