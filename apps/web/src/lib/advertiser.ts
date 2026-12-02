// Advertiser side of the browser: keys, campaign launch, aggregates.
// The advertiser's keys are made and kept in this browser, like the viewer's.
import {
  accountFromMnemonic,
  answerKeyHash,
  balanceUqor,
  canonicalAnswerKey,
  canonicalMeta,
  ensureRegistered,
  metaHash,
  newMnemonic,
  publicClient,
  PURPOSE,
  randomSalt,
  resolveRecipient,
  sealJson,
  sendThroughWindow,
  veilAdsMarketAbi,
  type AnswerKey,
  type CampaignConfig,
  type CampaignMeta,
  type Hex,
  type RecipientCard,
  type VeilAccount,
} from "@veilads/core";
import { encodeFunctionData, parseEventLogs } from "viem";
import { API, CHAIN, getJson, networkInfo, postJson, tracked } from "./api";
import { createStore } from "./store";
import { loadVault, saveVault, wipeVault } from "./vault";

interface Saved {
  mnemonic: string;
  name: string;
  campaigns: number[];
  registered: boolean;
}

export interface AdvState {
  ready: boolean;
  account?: VeilAccount;
  name: string;
  campaigns: number[];
  registered: boolean;
  qor: number;
  step?: string;
}

export const adv = createStore<AdvState>({ ready: false, name: "", campaigns: [], registered: false, qor: 0 });
const pub = publicClient(CHAIN.evmRpc);
const save = () => {
  const s = adv.get();
  if (s.account) void saveVault("advertiser", { mnemonic: s.account.mnemonic, name: s.name, campaigns: s.campaigns, registered: s.registered } satisfies Saved);
};

export async function initAdvertiser() {
  const s = await loadVault<Saved>("advertiser");
  if (s?.mnemonic) {
    adv.set({ account: accountFromMnemonic(s.mnemonic), name: s.name, campaigns: s.campaigns, registered: s.registered });
    void refreshBalance();
  }
  adv.set({ ready: true });
}

export async function refreshBalance() {
  const a = adv.get().account;
  if (a) adv.set({ qor: Number(await balanceUqor(a.address, CHAIN).catch(() => 0n)) / 1e6 });
}

/** A fresh advertiser account; in judge mode the relayer tops it up with test QOR. */
export async function createAdvertiser(name: string, sponsored: boolean) {
  const account = accountFromMnemonic(newMnemonic());
  adv.set({ account, name, campaigns: [], registered: false, step: "Creating your keys…" });
  save();
  if (sponsored) {
    adv.set({ step: "Getting sample QOR from the judge-mode sponsor…" });
    await postJson(`${API.relayer}/v1/fund-advertiser`, { address: account.address });
    for (let i = 0; i < 40 && (await balanceUqor(account.address, CHAIN)) === 0n; i++) await new Promise((r) => setTimeout(r, 1200));
  }
  await registerAdvertiser();
}

export async function registerAdvertiser() {
  const a = adv.get().account!;
  adv.set({ step: "Registering your post-quantum keys…" });
  await ensureRegistered(a, { rest: CHAIN.rest, chainId: CHAIN.chainId, withKem: false });
  adv.set({ registered: true, step: undefined });
  save();
  await refreshBalance();
}

export function resetAdvertiser() {
  wipeVault("advertiser");
  adv.set({ account: undefined, name: "", campaigns: [], registered: false, qor: 0 });
}

export interface Draft {
  brand: string;
  title: string;
  description: string;
  cta: string;
  url: string;
  color: string;
  video: string;
  poster?: string;
  weights: Record<string, number>;
  escrowQor: number;
  dailyQor: number;
  maxPriceMqor: number;
  freqCap: number;
  questions: { q: string; options: string[]; correct: number }[];
}

export async function uploadCreative(file: File): Promise<string> {
  const r = await tracked(`${API.relay}/v1/creatives`, { method: "POST", headers: { "content-type": file.type || "video/mp4" }, body: file });
  const j = (await r.json()) as { url?: string; error?: string };
  if (!r.ok || !j.url) throw new Error(j.error ?? "upload failed");
  return j.url.startsWith("/v1") ? `${API.relay}${j.url}` : j.url.replace(/^\/v1/, `${API.relay}/v1`);
}

const vecFrom = (w: Record<string, number>) => {
  // keep the taxonomy order
  return import("@veilads/core").then(({ vectorFrom }) => vectorFrom(w));
};

/**
 * Launch: answers are sealed to the Oracle, targeting and price to the
 * advertiser's own agent; only fingerprints and escrow go on chain.
 */
export async function launchCampaign(d: Draft, onStep: (s: string, tx?: string) => void): Promise<number> {
  const a = adv.get().account!;
  const info = await networkInfo();
  onStep("Assigning your bidding agent");
  const { agent, agentBech32 } = await postJson<{ agent: Hex; agentBech32: string }>(`${API.bidder}/v1/agents/provision`, { advertiser: a.address });

  onStep("Checking recipient cards against the chain");
  const card = async (addr: string) => (await getJson<{ card: RecipientCard }>(`${API.relay}/v1/cards/${addr}`)).card;
  const [oracleR, agentR] = await Promise.all([
    resolveRecipient(info.oracleBech32, await card(info.oracleBech32), { rest: CHAIN.rest, chainId: CHAIN.chainId }),
    resolveRecipient(agentBech32, await card(agentBech32), { rest: CHAIN.rest, chainId: CHAIN.chainId }),
  ]);

  const ref = randomSalt().slice(0, 34) as Hex;
  const meta: CampaignMeta = { v: 1, ref, brand: d.brand, title: d.title, description: d.description, video: d.video, poster: d.poster, color: d.color, cta: d.cta };
  const key: AnswerKey = { v: 1, ref, answers: d.questions.map((q, i) => ({ questionId: i, correct: q.correct })), salt: randomSalt() };
  const metaJson = canonicalMeta(meta);
  const keyJson = canonicalAnswerKey(key);

  onStep("Opening a scoped EVM window and funding escrow");
  const escrow = BigInt(Math.round(d.escrowQor * 1e6)) * 10n ** 12n;
  const daily = BigInt(Math.round(d.dailyQor * 1e6)) * 10n ** 12n;
  const { windowTx, receipts } = await sendThroughWindow(
    a,
    [{ to: info.market, value: escrow, gas: 400_000n, data: encodeFunctionData({ abi: veilAdsMarketAbi, functionName: "createCampaign", args: [agent, daily, answerKeyHash(keyJson), metaHash(metaJson)] }) }],
    { rest: CHAIN.rest, chainId: CHAIN.chainId, evmRpc: CHAIN.evmRpc, onWindow: (tx) => onStep("EVM window opened (scoped to the market contract)", tx.txhash) },
  );
  void windowTx;
  const rc = receipts[0];
  if (rc.status !== "success") throw new Error("campaign transaction reverted");
  const ev = parseEventLogs({ abi: veilAdsMarketAbi, logs: rc.logs, eventName: "CampaignCreated" })[0];
  const id = Number(ev.args.id);
  onStep(`Campaign #${id} funded`, rc.transactionHash);

  onStep("Sealing the answer key to the Oracle and the targeting to your agent");
  const config: CampaignConfig = {
    v: 1,
    campaignId: id,
    ref,
    targeting: await vecFrom(d.weights),
    maxPrice: (BigInt(Math.round(d.maxPriceMqor * 1000)) * 10n ** 12n).toString(),
    freqCap: d.freqCap,
    creative: { id: `c${id}`, brand: d.brand, title: d.title, video: d.video, poster: d.poster, cta: d.cta, url: d.url, color: d.color },
    questions: d.questions.map((q, i) => ({ id: i, q: q.q, options: q.options })),
  };
  await postJson(`${API.relay}/v1/public/campaign/${id}`, meta, "PUT");
  await postJson(`${API.relay}/v1/envelopes/${info.oracleBech32}/answerkey-${id}`, { purpose: PURPOSE.answerKey, envelope: sealJson([oracleR], PURPOSE.answerKey, JSON.parse(keyJson), { aad: `campaign:${id}` }) }, "PUT");
  await postJson(`${API.relay}/v1/envelopes/${agentBech32}/config-${id}`, { purpose: PURPOSE.campaignConfig, envelope: sealJson([agentR], PURPOSE.campaignConfig, config, { aad: `campaign:${id}` }) }, "PUT");
  adv.set((s) => ({ campaigns: [...s.campaigns, id] }));
  save();
  void refreshBalance();
  onStep("Live. Your agent is sealing bids to viewers.");
  return id;
}

export interface CampaignStats {
  campaignId: number;
  verifiedViews: number;
  pendingViews: number;
  rejectedViews: number;
  spend: string;
  escrow: string;
  effectiveCostPerView: string;
  auctions: number;
  wins: number;
  winRate: number;
  answered: number;
  brandRecall: number | null;
  fraud: { viewsRejected: number; accountsFlagged: number; refunded: string };
}

export const campaignStats = (id: number) => getJson<CampaignStats>(`${API.oracle}/v1/campaigns/${id}/stats`);
export const campaignMeta = (id: number) => getJson<CampaignMeta>(`${API.relay}/v1/public/campaign/${id}`);
export async function allCampaigns(): Promise<{ id: number; meta: CampaignMeta }[]> {
  const { items } = await getJson<{ items: { key: string; value: CampaignMeta }[] }>(`${API.relay}/v1/public?prefix=campaign/`);
  return items.map((x) => ({ id: Number(x.key.split("/")[1]), meta: x.value })).sort((a, b) => a.id - b.id);
}
export async function campaignOnChain(id: number) {
  const info = await networkInfo();
  return pub.readContract({ address: info.market, abi: veilAdsMarketAbi, functionName: "campaign", args: [BigInt(id)] });
}
