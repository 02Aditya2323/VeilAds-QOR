// The viewer's device: keys, the on-device profile, sealed bids, the local
// auction, receipts and payouts. The profile never leaves this module except as
// a salted hash (the dispute commitment).
import {
  accountFromMnemonic,
  accountInfo,
  claimMessage,
  clamp01,
  ensureRegistered,
  mldsaSign,
  newMnemonic,
  newReceiptId,
  openJson,
  parseBidCore,
  pqAccount,
  profileCommitment,
  publicClient,
  PURPOSE,
  randomSalt,
  resolveRecipient,
  rotateKem,
  runAuction,
  sealJson,
  signReceipt,
  topicIndex,
  verifyOpening,
  veilAdsMarketAbi,
  viewerBalances,
  zeroVector,
  makeCard,
  type AttentionAnswer,
  type BidCore,
  type Hex,
  type QualitySignals,
  type RecipientCard,
  type SealRecipient,
  type VeilAccount,
  type ViewReceipt,
} from "@veilads/core";
import { API, CHAIN, getJson, networkInfo, postJson } from "./api";
import { createStore } from "./store";
import { loadVault, saveVault, wipeVault } from "./vault";

export interface OpenedBid {
  campaignId: number;
  core: BidCore;
  coreStr: string;
  proof: Hex[];
  root: Hex;
  sha: string;
  size: number;
  receivedAt: number;
}

export interface ViewRecord {
  seq: number;
  kind: "view" | "recall";
  campaignId?: number;
  brand?: string;
  color?: string;
  poster?: string;
  title?: string;
  at: number;
  receiptId: Hex;
  verified?: boolean;
  reasons?: string[];
  credit?: string;
  epoch?: number | null;
  txhash?: string;
  correct?: boolean | null;
}

export interface RegState {
  step: "idle" | "grant" | "pq" | "kem" | "card" | "done" | "error";
  grantTx?: string;
  pqTx?: string;
  kemTx?: string;
  error?: string;
}

export interface AttentionView {
  multiplierBps: number;
  streak: number;
  bestStreak: number;
  accuracy: number;
  answered: number;
  correct: number;
}

export interface ChainView {
  claimable: bigint;
  pending: bigint;
  bond: bigint;
  nextUnlockAt: number;
  nonce: bigint;
  flagged: boolean;
  earnedToday: bigint;
  lifetimeEarned: bigint;
  lifetimeClaimed: bigint;
  bondReleased: boolean;
  bondTarget: bigint;
  dailyCap: bigint;
  holding: number;
  bondReleaseDelay: number;
  bondSince: number;
  loadedAt: number;
}

interface Persisted {
  v: 1;
  mnemonic: string;
  kemIndex: number;
  profile: number[];
  onboarded: boolean;
  seq: number;
  history: ViewRecord[];
  freq: Record<string, number>;
  dismissed: number[];
  claims: { at: number; amount: string; txhash: string }[];
  commitments: { at: number; salt: Hex; commitment: Hex; profile: number[] }[];
  reg: RegState;
  attention: AttentionView;
  judge: boolean;
  createdAt: number;
}

export interface ViewerState extends Persisted {
  phase: "loading" | "welcome" | "onboarding" | "ready";
  account?: VeilAccount;
  bids: Record<number, OpenedBid>;
  envelopesSeen: string[];
  envelopeStats: { count: number; bytes: number; failed: number };
  campaignState: Record<number, { escrow: bigint; paused: boolean; at: number }>;
  chain?: ChainView;
  lastBidFetch: number;
  sessionEarned: bigint;
}

const fresh = (): Persisted => ({
  v: 1,
  mnemonic: "",
  kemIndex: 0,
  profile: zeroVector(0.08),
  onboarded: false,
  seq: 0,
  history: [],
  freq: {},
  dismissed: [],
  claims: [],
  commitments: [],
  reg: { step: "idle" },
  attention: { multiplierBps: 10_000, streak: 0, bestStreak: 0, accuracy: 0.6, answered: 0, correct: 0 },
  judge: false,
  createdAt: Date.now(),
});

export const viewer = createStore<ViewerState>({
  ...fresh(),
  phase: "loading",
  bids: {},
  envelopesSeen: [],
  envelopeStats: { count: 0, bytes: 0, failed: 0 },
  campaignState: {},
  lastBidFetch: 0,
  sessionEarned: 0n,
});

const PERSIST_KEYS: (keyof Persisted)[] = [
  "v",
  "mnemonic",
  "kemIndex",
  "profile",
  "onboarded",
  "seq",
  "history",
  "freq",
  "dismissed",
  "claims",
  "commitments",
  "reg",
  "attention",
  "judge",
  "createdAt",
];

let saveTimer: ReturnType<typeof setTimeout> | undefined;
export function persist(now = false) {
  const write = () => {
    const s = viewer.get();
    if (!s.mnemonic) return;
    const out: Record<string, unknown> = {};
    for (const k of PERSIST_KEYS) out[k] = s[k];
    void saveVault("viewer", out);
  };
  clearTimeout(saveTimer);
  if (now) write();
  else saveTimer = setTimeout(write, 300);
}

const acct = () => {
  const a = viewer.get().account;
  if (!a) throw new Error("no account on this device yet");
  return a;
};

const pub = publicClient(CHAIN.evmRpc);
const dayKey = () => new Date().toISOString().slice(0, 10);

// --------------------------------------------------------------- lifecycle

let started = false;
export async function initViewer() {
  if (started) return;
  started = true;
  const saved = await loadVault<Persisted>("viewer");
  if (!saved?.mnemonic) {
    viewer.set({ phase: "welcome" });
    return;
  }
  const account = accountFromMnemonic(saved.mnemonic);
  viewer.set({ ...fresh(), ...saved, account, phase: saved.onboarded ? "ready" : "onboarding" });
  if (saved.reg.step !== "done") void register();
  startLoops();
}

export async function createVault(judge = false) {
  const mnemonic = newMnemonic();
  const account = accountFromMnemonic(mnemonic);
  viewer.set({ ...fresh(), mnemonic, account, judge, phase: "onboarding", createdAt: Date.now() });
  persist(true);
  void register();
  startLoops();
}

export async function restoreVault(mnemonic: string) {
  const account = accountFromMnemonic(mnemonic);
  viewer.set({ ...fresh(), mnemonic: account.mnemonic, account, phase: "onboarding", createdAt: Date.now() });
  persist(true);
  void register();
  startLoops();
}

export function finishOnboarding() {
  viewer.set({ onboarded: true, phase: "ready" });
  rotateCommitment(true);
  persist(true);
}

export function wipeEverything() {
  wipeVault("viewer");
  viewer.set({ ...fresh(), phase: "welcome", account: undefined, bids: {}, envelopesSeen: [], chain: undefined, sessionEarned: 0n });
}

/** Wipe the interest profile only (keys and earnings stay). */
export function wipeProfile() {
  viewer.set({ profile: zeroVector(0.08), dismissed: [] });
  rotateCommitment(true);
  persist();
}

// ------------------------------------------------------------ registration

let registering = false;
export async function register() {
  if (registering) return;
  registering = true;
  const a = acct();
  const setReg = (r: Partial<RegState>) => {
    viewer.set((s) => ({ reg: { ...s.reg, ...r } }));
    persist();
  };
  try {
    const o = { rest: CHAIN.rest, chainId: CHAIN.chainId };
    const pq = await pqAccount(a.address, o);
    let granter: string | undefined;
    if (!pq.found) {
      setReg({ step: "grant", error: undefined });
      const exists = await accountInfo(a.address, o);
      if (!exists) {
        const res = await postJson<{ txhash: string; mode: string; granter: string }>(`${API.relayer}/v1/onboard`, { address: a.address });
        setReg({ grantTx: res.txhash });
        if (res.mode === "feegrant") granter = res.granter;
        for (let i = 0; i < 60 && !(await accountInfo(a.address, o)); i++) await new Promise((r) => setTimeout(r, 1000));
      } else {
        const res = await postJson<{ txhash: string; mode: string; granter: string }>(`${API.relayer}/v1/onboard`, { address: a.address }).catch(() => undefined);
        if (res?.mode === "feegrant") granter = res.granter;
      }
    }
    if (!granter) {
      const info = await getJson<{ granter?: string; mode?: string }>(`${API.relayer}/v1/status`).catch(() => undefined);
      if (info?.mode === "feegrant") granter = (info as { relayer?: string }).relayer;
    }
    setReg({ step: "pq" });
    const r = await ensureRegistered(a, {
      ...o,
      kemIndex: viewer.get().kemIndex,
      feeGranter: granter ? (await import("@veilads/core")).toBech32(granter) : undefined,
      onStep: (s, tx) => {
        if (s === "pq") setReg({ step: "kem", pqTx: tx?.txhash ?? viewer.get().reg.pqTx });
        if (s === "kem") setReg({ step: "card", kemTx: tx?.txhash ?? viewer.get().reg.kemTx });
      },
    });
    await publishCard(r.card);
    setReg({ step: "done" });
    void refreshBids();
  } catch (e) {
    setReg({ step: "error", error: friendly(e) });
  } finally {
    registering = false;
  }
}

async function publishCard(card: RecipientCard) {
  await postJson(`${API.relay}/v1/cards/${acct().address}`, { card }, "PUT");
}

function friendly(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  if (/429|too many/i.test(m)) return "The sponsor is busy. Try again in a minute.";
  if (/budget/i.test(m)) return "Today's free sign-ups are used up.";
  if (/fetch|network|Failed to/i.test(m)) return "Can't reach the network right now.";
  return m.length > 140 ? `${m.slice(0, 140)}…` : m;
}

/** Key rotation: a new ML-KEM-1024 key; agents see the new card and re-seal. */
export async function rotateKeys() {
  const a = acct();
  const next = viewer.get().kemIndex + 1;
  const status = await getJson<{ relayer: string; onboardMode: string }>(`${API.relayer}/v1/status`).catch(() => undefined);
  const r = await rotateKem(a, next, { rest: CHAIN.rest, chainId: CHAIN.chainId, feeGranter: status?.onboardMode === "feegrant" ? (await import("@veilads/core")).toBech32(status.relayer) : undefined });
  await publishCard(r.card);
  viewer.set({ kemIndex: next });
  persist(true);
  return r.tx.txhash;
}

// ------------------------------------------------------------------ bids

let fetchingBids = false;
export async function refreshBids() {
  const s = viewer.get();
  if (!s.account || fetchingBids) return;
  fetchingBids = true;
  try {
    const { envelopes } = await getJson<{ envelopes: { slot: string; envelope: string; size: number; sha256: string; updatedAt: number }[] }>(
      `${API.relay}/v1/envelopes/${s.account.evm}?purpose=${PURPOSE.bid}`,
    );
    const seen = new Set(viewer.get().envelopesSeen);
    const bids = { ...viewer.get().bids };
    let failed = 0;
    let bytes = 0;
    for (const e of envelopes) {
      bytes += e.size;
      if (seen.has(e.sha256)) continue;
      seen.add(e.sha256);
      try {
        // Opened HERE, in the browser, with keys that never leave this device.
        const { value } = openJson<{ core: string; proof: Hex[]; root: Hex }>(e.envelope, PURPOSE.bid, s.account, {
          aad: s.account.evm.toLowerCase(),
          kemIndex: viewer.get().kemIndex,
          chainId: CHAIN.chainId,
        });
        if (!verifyOpening(value)) throw new Error("opening does not match its root");
        const core = parseBidCore(value.core);
        if (core.viewer.toLowerCase() !== s.account.evm.toLowerCase()) throw new Error("not for me");
        const prev = bids[core.campaignId];
        if (!prev || prev.core.issuedAt <= core.issuedAt) {
          bids[core.campaignId] = { campaignId: core.campaignId, core, coreStr: value.core, proof: value.proof, root: value.root, sha: e.sha256, size: e.size, receivedAt: Date.now() };
        }
      } catch {
        failed++;
      }
    }
    viewer.set({ bids, envelopesSeen: [...seen], envelopeStats: { count: envelopes.length, bytes, failed }, lastBidFetch: Date.now() });
    void refreshCampaigns();
  } catch {
    /* offline: keep what we have */
  } finally {
    fetchingBids = false;
  }
}

async function refreshCampaigns() {
  const info = await networkInfo().catch(() => undefined);
  if (!info) return;
  const ids = Object.keys(viewer.get().bids).map(Number);
  const out = { ...viewer.get().campaignState };
  await Promise.all(
    ids.map(async (id) => {
      if (out[id] && Date.now() - out[id].at < 20_000) return;
      try {
        const c = await pub.readContract({ address: info.market, abi: veilAdsMarketAbi, functionName: "campaign", args: [BigInt(id)] });
        out[id] = { escrow: c.escrow, paused: c.pausedAt !== 0n, at: Date.now() };
      } catch {
        /* keep the old value */
      }
    }),
  );
  viewer.set({ campaignState: out });
}

// --------------------------------------------------------------- auction

export interface Slot {
  key: string;
  bid: OpenedBid;
  runnerUp?: OpenedBid;
  relW: bigint;
  relR: bigint;
  price: bigint;
  reserve: bigint;
  eligible: number[];
  question?: { id: number; q: string; options: string[] };
}

let reserveWei = 500_000_000_000_000n;
void networkInfo().then((i) => (reserveWei = BigInt(i.reserve))).catch(() => undefined);

/**
 * Bids that may run now. `exclude`: campaigns shown in the last few reels
 * (keeps the feed varied); `queued`: ads already lined up but not yet
 * watched, counted against the frequency cap before their receipts exist.
 */
export function eligibleBids(exclude: number[] = [], queued: Record<number, number> = {}): OpenedBid[] {
  const s = viewer.get();
  const now = Date.now();
  const today = dayKey();
  return Object.values(s.bids).filter((b) => {
    const st = s.campaignState[b.campaignId];
    return (
      now < b.core.expiresAt &&
      !s.dismissed.includes(b.campaignId) &&
      (s.freq[`${today}:${b.campaignId}`] ?? 0) + (queued[b.campaignId] ?? 0) < b.core.freqCap &&
      (!st || (!st.paused && st.escrow >= BigInt(b.core.maxPrice))) &&
      !exclude.includes(b.campaignId)
    );
  });
}

/** Run the auction locally over every eligible sealed bid. */
export function pickAd(recent: number[] = [], queued: Record<number, number> = {}): Slot | null {
  // Prefer campaigns not seen in the last few reels; relax step by step.
  let pool = eligibleBids(recent, queued);
  for (let k = recent.length - 1; !pool.length && k >= 0; k--) pool = eligibleBids(recent.slice(0, k), queued);
  if (!pool.length) return null;
  const profile = viewer.get().profile;
  const res = runAuction(
    pool.map((b) => ({ campaignId: b.campaignId, maxPrice: BigInt(b.core.maxPrice), targeting: b.core.targeting, b })),
    profile,
    { reserve: reserveWei, minRelevance: 0.02 },
  );
  if (!res) return null;
  const w = res.winner.bid.b;
  const r = res.runnerUp?.bid.b;
  const qs = w.core.questions;
  const question = qs.length && Math.random() < 0.8 ? qs[Math.floor(Math.random() * qs.length)] : undefined;
  return {
    key: `${w.campaignId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    bid: w,
    runnerUp: r,
    relW: res.winner.rel,
    relR: res.runnerUp?.rel ?? 0n,
    price: res.price,
    reserve: reserveWei,
    eligible: res.ranked.map((x) => x.bid.campaignId),
    question,
  };
}

// --------------------------------------------------------------- profile

/** Move the on-device profile toward (or away from) an ad's targeting. */
export function nudgeProfile(targeting: number[], amount: number) {
  const p = [...viewer.get().profile];
  for (let i = 0; i < p.length; i++) {
    const t = targeting[i] ?? 0;
    if (t <= 0) continue;
    p[i] = clamp01(amount > 0 ? p[i] + amount * t * (1 - p[i]) : p[i] + amount * t * p[i]);
  }
  viewer.set({ profile: p });
  persist();
}

export function setTopic(id: string, value: number) {
  const p = [...viewer.get().profile];
  p[topicIndex(id)] = clamp01(value);
  viewer.set({ profile: p });
  persist();
}

/** The only trace of the profile that ever exists outside memory: a salted hash, kept here for disputes. */
export function rotateCommitment(force = false) {
  const s = viewer.get();
  const last = s.commitments[0];
  if (!force && last && Date.now() - last.at < 10 * 60_000) return last.commitment;
  const salt = randomSalt();
  const c = { at: Date.now(), salt, commitment: profileCommitment(s.profile, salt), profile: [...s.profile] };
  viewer.set({ commitments: [c, ...s.commitments].slice(0, 20) });
  persist();
  return c.commitment;
}

export function dismiss(campaignId: number) {
  viewer.set((s) => ({ dismissed: [...new Set([...s.dismissed, campaignId])] }));
  persist();
}

// -------------------------------------------------------------- receipts

let oracleRecipient: Promise<SealRecipient> | undefined;
function oracle(): Promise<SealRecipient> {
  oracleRecipient ??= (async () => {
    const info = await networkInfo();
    const { card } = await getJson<{ card: RecipientCard }>(`${API.relay}/v1/cards/${info.oracleBech32}`);
    // Verify the Oracle's card against its keys on chain before sealing anything to it.
    return resolveRecipient(info.oracleBech32, card, { rest: CHAIN.rest, chainId: CHAIN.chainId });
  })().catch((e) => {
    oracleRecipient = undefined;
    throw e;
  });
  return oracleRecipient;
}

export interface OracleResult {
  kind: "view" | "attention";
  verified?: boolean;
  reasons?: string[];
  results?: { questionId?: number; targetSeq?: number; correct: boolean }[];
  credit?: string;
  attention?: { multiplierBps: number; streak: number; accuracy: number };
}

async function sealAndSend(receipt: ViewReceipt | Parameters<typeof signReceipt>[1]): Promise<OracleResult> {
  const a = acct();
  const info = await networkInfo();
  const signed = signReceipt(a, receipt, CHAIN.chainId);
  const envelope = sealJson([await oracle()], PURPOSE.receipt, signed, { aad: info.oracle.toLowerCase(), chainId: CHAIN.chainId });
  return postJson<OracleResult>(`${API.oracle}/v1/receipts`, { envelope });
}

function applyAttention(res: OracleResult, answered: number, correct: number) {
  if (!res.attention) return;
  viewer.set((s) => ({
    attention: {
      multiplierBps: res.attention!.multiplierBps,
      streak: res.attention!.streak,
      bestStreak: Math.max(s.attention.bestStreak, res.attention!.streak),
      accuracy: res.attention!.accuracy,
      answered: s.attention.answered + answered,
      correct: s.attention.correct + correct,
    },
  }));
}

export async function submitView(slot: Slot, quality: QualitySignals, startedAt: number, answer?: { choice: number; rtMs: number }): Promise<OracleResult> {
  const a = acct();
  const seq = viewer.get().seq + 1;
  viewer.set({ seq });
  const answers: AttentionAnswer[] =
    answer && slot.question ? [{ kind: "question", campaignId: slot.bid.campaignId, questionId: slot.question.id, choice: answer.choice, rtMs: Math.round(answer.rtMs) }] : [];
  const receipt: ViewReceipt = {
    v: 1,
    type: "view",
    id: newReceiptId(),
    viewer: a.evm,
    seq,
    startedAt,
    endedAt: Date.now(),
    winner: { core: slot.bid.coreStr, proof: slot.bid.proof, root: slot.bid.root, rel: slot.relW.toString() },
    runnerUp: slot.runnerUp ? { core: slot.runnerUp.coreStr, proof: slot.runnerUp.proof, root: slot.runnerUp.root, rel: slot.relR.toString() } : undefined,
    eligible: slot.eligible,
    price: slot.price.toString(),
    reserve: slot.reserve.toString(),
    quality,
    answers,
    profileCommitment: rotateCommitment(),
  };
  const key = `${dayKey()}:${slot.bid.campaignId}`;
  viewer.set((s) => ({ freq: { ...s.freq, [key]: (s.freq[key] ?? 0) + 1 } }));
  const record: ViewRecord = {
    seq,
    kind: "view",
    campaignId: slot.bid.campaignId,
    brand: slot.bid.core.creative.brand,
    color: slot.bid.core.creative.color,
    poster: slot.bid.core.creative.poster,
    title: slot.bid.core.creative.title,
    at: Date.now(),
    receiptId: receipt.id,
  };
  try {
    const res = await sealAndSend(receipt);
    record.verified = !!res.verified;
    record.reasons = res.reasons;
    record.credit = res.credit ?? "0";
    record.correct = res.results?.[0]?.correct ?? null;
    applyAttention(res, answers.length, res.results?.filter((r) => r.correct).length ?? 0);
    if (record.verified) viewer.set((s) => ({ sessionEarned: s.sessionEarned + BigInt(record.credit ?? "0") }));
    return res;
  } catch (e) {
    record.verified = false;
    record.reasons = [(e as Error).message];
    throw e;
  } finally {
    viewer.set((s) => ({ history: [record, ...s.history].slice(0, 300) }));
    persist();
  }
}

// ----------------------------------------------------------- recall cards

export interface RecallCard {
  key: string;
  prompt: string;
  targetSeq: number;
  options: { campaignId: number; brand: string; color: string; poster?: string; title: string }[];
  correct: number;
}

export function makeRecallCard(): RecallCard | null {
  const s = viewer.get();
  const views = s.history.filter((h) => h.kind === "view" && h.campaignId !== undefined);
  if (views.length < 2) return null;
  const back = views.length >= 3 && Math.random() < 0.6 ? 2 : 1;
  const target = views[back - 1];
  const pool = Object.values(s.bids).filter((b) => b.campaignId !== target.campaignId);
  if (!pool.length) return null;
  const others = pool.sort(() => Math.random() - 0.5).slice(0, 2);
  const opts = [
    { campaignId: target.campaignId!, brand: target.brand!, color: target.color!, poster: target.poster, title: target.title ?? "" },
    ...others.map((b) => ({ campaignId: b.campaignId, brand: b.core.creative.brand, color: b.core.creative.color, poster: b.core.creative.poster, title: b.core.creative.title })),
  ].sort(() => Math.random() - 0.5);
  return {
    key: `recall-${Date.now()}`,
    prompt: back === 1 ? "Tap the brand you just watched" : "Which of these did you see 2 reels ago?",
    targetSeq: target.seq,
    options: opts,
    correct: opts.findIndex((o) => o.campaignId === target.campaignId),
  };
}

export async function submitRecall(card: RecallCard, chosen: number, rtMs: number): Promise<OracleResult> {
  const a = acct();
  const seq = viewer.get().seq + 1;
  viewer.set({ seq });
  const receipt = {
    v: 1 as const,
    type: "attention" as const,
    id: newReceiptId(),
    viewer: a.evm,
    seq,
    at: Date.now(),
    answers: [{ kind: "recall" as const, options: card.options.map((o) => o.campaignId), targetSeq: card.targetSeq, chosen: card.options[chosen].campaignId, rtMs: Math.round(rtMs) }],
  };
  const res = await sealAndSend(receipt);
  const ok = res.results?.[0]?.correct ?? chosen === card.correct;
  applyAttention(res, 1, ok ? 1 : 0);
  viewer.set((s) => ({ history: [{ seq, kind: "recall" as const, at: Date.now(), receiptId: receipt.id, correct: ok }, ...s.history].slice(0, 300) }));
  persist();
  return res;
}

// ----------------------------------------------------------------- chain

export async function refreshChain() {
  const a = viewer.get().account;
  if (!a) return;
  try {
    const info = await networkInfo();
    const [b, v, p] = await Promise.all([
      viewerBalances(pub, info.market, a.evm),
      pub.readContract({ address: info.market, abi: veilAdsMarketAbi, functionName: "viewerInfo", args: [a.evm] }),
      pub.readContract({ address: info.market, abi: veilAdsMarketAbi, functionName: "params" }),
    ]);
    const today = BigInt(Math.floor(Date.now() / 86_400_000));
    viewer.set({
      chain: {
        ...b,
        earnedToday: v.day === today ? v.earnedToday : 0n,
        lifetimeEarned: v.lifetimeEarned,
        lifetimeClaimed: v.lifetimeClaimed,
        bondReleased: v.bondReleased,
        bondSince: Number(v.bondSince),
        bondTarget: p[2],
        dailyCap: p[4],
        holding: Number(p[0]),
        bondReleaseDelay: Number(p[1]),
        loadedAt: Date.now(),
      },
    });
  } catch {
    /* RPC hiccup */
  }
}

/** Settlement status of my receipts (which batch, which tx). */
export async function refreshReceiptStatus() {
  const s = viewer.get();
  const open = s.history.filter((h) => h.kind === "view" && h.verified && !h.txhash).slice(0, 100);
  if (!open.length) return;
  try {
    const { receipts } = await postJson<{ receipts: Record<string, { epoch: number | null; txhash?: string; verified: boolean; credit: string }> }>(
      `${API.oracle}/v1/receipts/status`,
      { ids: open.map((h) => h.receiptId) },
    );
    viewer.set((st) => ({
      history: st.history.map((h) => {
        const r = receipts[h.receiptId];
        if (!r) return h;
        return { ...h, epoch: r.epoch, txhash: r.txhash ?? h.txhash, verified: r.verified, credit: r.credit };
      }),
    }));
    persist();
  } catch {
    /* later */
  }
}

export async function cashOut(): Promise<{ txhash: string; amount: bigint }> {
  const a = acct();
  const info = await networkInfo();
  const b = await viewerBalances(pub, info.market, a.evm);
  if (b.claimable <= 0n) throw new Error("Nothing unlocked yet");
  // Authorised by MY ML-DSA-87 key, checked on chain by pqcVerify. The relayer only pays gas.
  const sig = mldsaSign(a, claimMessage(Number(await pub.getChainId()), info.market, a.evm, b.claimable, b.nonce));
  const res = await postJson<{ txhash: string }>(`${API.relayer}/v1/claim`, { viewer: a.evm, amount: b.claimable.toString(), signature: sig });
  viewer.set((s) => ({ claims: [{ at: Date.now(), amount: b.claimable.toString(), txhash: res.txhash }, ...s.claims] }));
  persist(true);
  void refreshChain();
  return { txhash: res.txhash, amount: b.claimable };
}

// ----------------------------------------------------------------- loops

let loops = false;
function startLoops() {
  if (loops) return;
  loops = true;
  const tick = async () => {
    if (viewer.get().reg.step === "done") await refreshBids();
    await refreshChain();
    await refreshReceiptStatus();
  };
  void tick();
  setInterval(() => void tick(), 4000);
}

export { makeCard };
