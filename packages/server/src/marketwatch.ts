// Follows VeilAdsMarket campaigns from on-chain events (CampaignCreated,
// CampaignAgentSet, CampaignPaused…) and refreshes escrow/state on demand.
import { publicClient, readCampaign, veilAdsMarketAbi, type Hex } from "@veilads/core";
import { parseEventLogs, type PublicClient } from "viem";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./index.ts";

export interface CampaignState {
  id: number;
  advertiser: Hex;
  agent: Hex;
  escrow: bigint;
  spent: bigint;
  dailyBudget: bigint;
  spentToday: bigint;
  day: bigint;
  paused: boolean;
  answerKeyHash: Hex;
  metaHash: Hex;
  verifiedViews: bigint;
  refunded: bigint;
  createdAt: number;
}

export class MarketWatch {
  readonly pub: PublicClient;
  campaigns = new Map<number, CampaignState>();
  private fromBlock: bigint;
  private listeners: ((c: CampaignState, kind: "new" | "update") => void)[] = [];

  constructor(
    readonly market: Hex,
    evmRpc?: string,
  ) {
    this.pub = publicClient(evmRpc);
    let start = 0n;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments/diana.json"), "utf8"));
      if (d.VeilAdsMarket?.toLowerCase() === market.toLowerCase() && d.deployBlock) start = BigInt(d.deployBlock);
    } catch {
      /* no deployment file: scan from 0 is too slow, use recent blocks */
    }
    this.fromBlock = start;
  }

  onCampaign(fn: (c: CampaignState, kind: "new" | "update") => void) {
    this.listeners.push(fn);
  }

  async refresh(id: number, kind: "new" | "update" = "update"): Promise<CampaignState> {
    const c = await readCampaign(this.pub, this.market, BigInt(id));
    const s: CampaignState = {
      id,
      advertiser: c.advertiser,
      agent: c.agent,
      escrow: c.escrow,
      spent: c.spent,
      dailyBudget: c.dailyBudget,
      spentToday: c.spentToday,
      day: c.day,
      paused: c.pausedAt !== 0n,
      answerKeyHash: c.answerKeyHash,
      metaHash: c.metaHash,
      verifiedViews: c.verifiedViews,
      refunded: c.refunded,
      createdAt: Number(c.createdAt),
    };
    const isNew = !this.campaigns.has(id);
    this.campaigns.set(id, s);
    for (const l of this.listeners) l(s, isNew ? "new" : kind);
    return s;
  }

  /** Poll new events; returns ids that changed. */
  async poll(): Promise<number[]> {
    const head = await this.pub.getBlockNumber();
    if (this.fromBlock === 0n) this.fromBlock = head > 50_000n ? head - 50_000n : 0n;
    const changed = new Set<number>();
    while (this.fromBlock <= head) {
      const to = this.fromBlock + 9_999n < head ? this.fromBlock + 9_999n : head;
      const logs = await this.pub.getLogs({ address: this.market, fromBlock: this.fromBlock, toBlock: to });
      const parsed = parseEventLogs({ abi: veilAdsMarketAbi, logs, strict: false });
      for (const l of parsed) {
        const args = l.args as { id?: bigint };
        if (
          ["CampaignCreated", "CampaignFunded", "CampaignPaused", "CampaignAgentSet", "CampaignBudgetSet", "CampaignWithdrawn", "CampaignDebited", "CampaignRefunded"].includes(
            l.eventName ?? "",
          ) &&
          args.id !== undefined
        )
          changed.add(Number(args.id));
      }
      this.fromBlock = to + 1n;
    }
    for (const id of changed) await this.refresh(id);
    return [...changed];
  }

  start(intervalMs = 4000, onError?: (e: unknown) => void) {
    const tick = async () => {
      try {
        await this.poll();
      } catch (e) {
        onError?.(e);
      }
      setTimeout(tick, intervalMs);
    };
    void tick();
  }
}
