// npm run botfarm -- --bots 5 [--json]
//
// The attacker. One wallet funds N fresh accounts in one transaction; they all
// register post-quantum keys in a burst, then "watch" ads in lockstep with
// fabricated perfect quality signals and superhuman answer times. Every
// receipt is validly signed and sealed: the crypto checks pass. What stops
// them is economics and the watchdog: their first earnings sit pending and in
// the bond, the watchdog flags the cluster during the holding period, and the
// next batch slashes them and refunds the advertisers.
import {
  accountFromMnemonic,
  ensureRegistered,
  makeCard,
  msgMultiSend,
  newMnemonic,
  newReceiptId,
  openJson,
  parseBidCore,
  PURPOSE,
  resolveRecipient,
  runAuction,
  sealJson,
  sendTx,
  signReceipt,
  viewerBalances,
  publicClient,
  zeroVector,
  type Hex,
  type VeilAccount,
  type ViewReceipt,
  type RecipientCard,
} from "@veilads/core";
import { marketAddress, roleAccount, serviceUrls } from "@veilads/server";
import { CHAIN, c, recordTx } from "./lib/ops.ts";

const argv = process.argv.slice(2);
const N = Number(argv.includes("--bots") ? argv[argv.indexOf("--bots") + 1] : 4);
const JSONL = argv.includes("--json");
const urls = serviceUrls();
const market = marketAddress();
const pub = publicClient(CHAIN.evmRpc);
const emit = (type: string, msg: string, extra: Record<string, unknown> = {}) => {
  if (JSONL) console.log(JSON.stringify({ type, msg, ...extra }));
  else console.log(`${type === "flagged" || type === "slashed" ? c.r("●") : c.g("●")} ${c.b(type.padEnd(10))} ${msg}${extra.tx ? c.d(`  ${extra.tx}`) : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const getJ = async <T>(u: string) => (await (await fetch(u)).json()) as T;
const postJ = async <T>(u: string, b: unknown) => {
  const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
};

interface Bid {
  core: string;
  proof: Hex[];
  root: Hex;
}

async function bidsOf(bot: VeilAccount): Promise<Bid[]> {
  const { envelopes } = await getJ<{ envelopes: { envelope: string }[] }>(`${urls.relay}/v1/envelopes/${bot.evm}?purpose=${PURPOSE.bid}`);
  const out: Bid[] = [];
  for (const e of envelopes) {
    try {
      out.push(openJson<Bid>(e.envelope, PURPOSE.bid, bot, { aad: bot.evm.toLowerCase(), chainId: CHAIN.chainId }).value);
    } catch {
      /* not ours */
    }
  }
  return out;
}

async function main() {
  const startedAt = Date.now();
  const operator = roleAccount("BOTFARM", 0);
  emit("start", `bot-farm operator ${operator.evm} spins up ${N} fake viewers`);
  const bots = Array.from({ length: N }, () => accountFromMnemonic(newMnemonic()));

  // 1. one wallet funds every bot, in one transaction (visible on chain)
  const fund = await sendTx(operator, [msgMultiSend(operator.address, bots.map((b) => ({ to: b.address, uqor: 120_000n })))], CHAIN);
  recordTx(`bot farm: operator funds ${N} accounts (MsgMultiSend)`, fund.txhash);
  emit("funded", `one MsgMultiSend funds ${N} accounts with 0.12 QOR each`, { tx: fund.txhash });

  // 2. a burst of registrations
  await Promise.all(
    bots.map(async (b, i) => {
      const r = await ensureRegistered(b, CHAIN);
      await fetch(`${urls.relay}/v1/cards/${b.address}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ card: r.card }) });
      emit("registered", `bot ${i + 1} registered ML-DSA-87 + ML-KEM-1024 keys`, { tx: r.kemTx?.txhash });
    }),
  );

  // 3. wait for the advertisers' agents to seal bids to them
  emit("waiting", "waiting for agents to seal bids to the new accounts…");
  let bids: Bid[][] = [];
  for (let k = 0; k < 60; k++) {
    bids = await Promise.all(bots.map(bidsOf));
    if (bids.every((x) => x.length > 0)) break;
    await sleep(3000);
  }
  if (!bids.every((x) => x.length)) throw new Error("no bids arrived for the bots");
  await sleep(8000); // let the agents' root commitments confirm
  emit("bids", `bots received ${bids.reduce((s, x) => s + x.length, 0)} sealed bids and opened them`);

  const info = await getJ<{ oracleBech32: string; oracle: Hex; reserve: string }>(`${urls.oracle}/v1/info`);
  const { card } = await getJ<{ card: RecipientCard }>(`${urls.relay}/v1/cards/${info.oracleBech32}`);
  const oracle = await resolveRecipient(info.oracleBech32, card, CHAIN);
  const fakeProfile = zeroVector(1);
  const receiptIds: string[][] = bots.map(() => []);

  // 4. farm: every bot "watches" the same kind of ad at the same moment
  const farmRound = async (round: number) => {
    const t0 = Date.now();
    await Promise.all(
      bots.map(async (b, i) => {
        const pool = bids[i].map((x) => ({ x, core: parseBidCore(x.core) }));
        const res = runAuction(
          pool.map((p) => ({ campaignId: p.core.campaignId, maxPrice: BigInt(p.core.maxPrice), targeting: p.core.targeting, p })),
          fakeProfile,
          { reserve: BigInt(info.reserve) },
        );
        if (!res) return;
        const w = res.winner.bid.p;
        const r = res.runnerUp?.bid.p;
        const receipt: ViewReceipt = {
          v: 1,
          type: "view",
          id: newReceiptId(),
          viewer: b.evm,
          seq: round,
          startedAt: t0 - 10_500,
          endedAt: t0,
          winner: { core: w.x.core, proof: w.x.proof, root: w.x.root, rel: res.winner.rel.toString() },
          runnerUp: r ? { core: r.x.core, proof: r.x.proof, root: r.x.root, rel: res.runnerUp!.rel.toString() } : undefined,
          eligible: res.ranked.map((e) => e.bid.campaignId),
          price: res.price.toString(),
          reserve: info.reserve,
          quality: { durationMs: 10_000, watchedMs: 10_000, visibleMs: 10_000, focusedMs: 10_000, inView: 1, playbackRate: 1, seeks: 0, interactions: 3, completed: true },
          answers: w.core.questions.length ? [{ kind: "question", campaignId: w.core.campaignId, questionId: 0, choice: 0, rtMs: 140 + Math.round(Math.random() * 30) }] : [],
          profileCommitment: "0x00",
        };
        const env = sealJson([oracle], PURPOSE.receipt, signReceipt(b, receipt, CHAIN.chainId), { aad: info.oracle.toLowerCase(), chainId: CHAIN.chainId });
        const out = await postJ<{ verified: boolean; reasons?: string[] }>(`${urls.oracle}/v1/receipts`, { envelope: env }).catch((e) => ({ verified: false, reasons: [(e as Error).message] }));
        receiptIds[i].push(receipt.id);
        if (!out.verified) emit("rejected", `bot ${i + 1} view rejected: ${out.reasons?.[0]}`);
      }),
    );
    emit("farming", `round ${round}: ${N} bots submitted signed, sealed receipts in lockstep (answers in ~150 ms)`);
  };

  await farmRound(1);
  // wait until round 1 is credited on chain (pending)
  for (let k = 0; k < 40; k++) {
    const st = await postJ<{ receipts: Record<string, { epoch: number | null; txhash?: string }> }>(`${urls.oracle}/v1/receipts/status`, { ids: receiptIds.map((x) => x[0]) });
    const done = Object.values(st.receipts).find((x) => x.txhash);
    if (done) {
      emit("credited", `the Oracle settled the bots' first views: their earnings are pending, the first part filling their bonds`, { tx: done.txhash });
      break;
    }
    await sleep(3000);
  }
  await sleep(2000);
  await farmRound(2);

  // 5. the watchdog
  let flagged = false;
  for (let k = 0; k < 40 && !flagged; k++) {
    const f = await getJ<{ items: { members: number; reasons: string[]; at: number }[] }>(`${urls.oracle}/v1/fraud`);
    const it = f.items.find((x) => x.at > startedAt);
    if (it) {
      emit("flagged", `watchdog flagged ${it.members} accounts: ${it.reasons.join("; ")}`);
      flagged = true;
    } else await sleep(3000);
  }
  // 6. slashing batch
  for (let k = 0; k < 40; k++) {
    const b = await Promise.all(bots.map((x) => viewerBalances(pub, market, x.evm)));
    if (b.every((x) => x.flagged)) {
      let slash: { epoch: number; txhash: string; refunds: { amount: string }[] } | undefined;
      for (let j = 0; j < 10 && !slash; j++) {
        const { batches } = await getJ<{ batches: { epoch: number; txhash: string; slashed: string[]; refunds: { amount: string }[] }[] }>(`${urls.oracle}/v1/batches`);
        slash = batches.find((x) => x.slashed.some((s) => bots.some((bt) => bt.evm.toLowerCase() === s.toLowerCase())));
        if (!slash) await sleep(1500);
      }
      const refunded = (slash?.refunds ?? []).reduce((t, r) => t + BigInt(r.amount), 0n);
      if (slash) recordTx(`bot farm: epoch ${slash.epoch} slashes the bots`, slash.txhash, "evm");
      emit("slashed", `epoch ${slash?.epoch}: pending earnings and bonds of ${N} bots slashed on chain; advertisers refunded ${Number(refunded) / 1e15} mQOR`, { tx: slash?.txhash });
      const total = b.reduce((s, x) => s + x.claimable + x.pending + x.bond, 0n);
      emit("done", `bots can cash out ${Number(total) / 1e15} mQOR between them. The farm spent ${(N * 0.12).toFixed(2)} QOR on funding plus registration fees.`);
      return;
    }
    await sleep(3000);
  }
  emit("done", "timed out waiting for the slashing batch (check the Oracle logs)");
}

main().catch((e) => {
  emit("error", (e as Error).message);
  process.exit(1);
});
