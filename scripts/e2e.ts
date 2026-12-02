// npm run e2e   (services running, campaigns seeded)
// The whole lifecycle on qorechain-diana with a brand-new viewer, printing every
// transaction hash: onboard -> register keys -> sealed bids -> local auction ->
// sealed receipt -> netting batch (pqcVerify) -> holding period -> ML-DSA cash-out.
import {
  accountFromMnemonic,
  balanceUqor,
  claimMessage,
  ensureRegistered,
  formatMqor,
  mldsaSign,
  newMnemonic,
  newReceiptId,
  openJson,
  parseBidCore,
  publicClient,
  PURPOSE,
  resolveRecipient,
  runAuction,
  sealJson,
  signReceipt,
  vectorFrom,
  viewerBalances,
  type Hex,
  type RecipientCard,
  type ViewReceipt,
} from "@veilads/core";
import { marketAddress, serviceUrls } from "@veilads/server";
import { CREATIVES } from "../creatives/specs.ts";
import { CHAIN, c, printTx, writeDeployment } from "./lib/ops.ts";

const urls = serviceUrls();
const market = marketAddress();
const pub = publicClient(CHAIN.evmRpc);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const getJ = async <T>(u: string) => (await (await fetch(u)).json()) as T;
const req = async <T>(u: string, b: unknown, method = "POST") => {
  const r = await fetch(u, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const j = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(`${u}: ${j.error ?? r.status}`);
  return j;
};
const step = (n: number, s: string) => console.log(`\n${c.m(`[${n}]`)} ${c.b(s)}`);
const hashes: Record<string, string> = {};
const note = (k: string, h: string, kind: "native" | "evm" = "native") => {
  hashes[k] = h;
  printTx(k, h, kind);
};

async function main() {
  console.log(c.b("\nVeilAds v2 end-to-end on qorechain-diana"));
  const viewer = accountFromMnemonic(newMnemonic());
  console.log(`viewer ${viewer.address} (${viewer.evm}), keys made locally, 0 QOR`);

  step(1, "Relayer sponsors onboarding with a fee grant (only key registration allowed)");
  const ob = await req<{ txhash: string; granter: string; mode: string }>(`${urls.relayer}/v1/onboard`, { address: viewer.address });
  note("relayer: fee grant for the new viewer", ob.txhash);
  for (let i = 0; i < 30 && !(await fetch(`${CHAIN.rest}/cosmos/auth/v1beta1/account_info/${viewer.address}`)).ok; i++) await sleep(1000);

  step(2, "Viewer registers ML-DSA-87 (proof of possession) and ML-KEM-1024 keys; publishes its recipient card");
  const reg = await ensureRegistered(viewer, { ...CHAIN, feeGranter: ob.mode === "feegrant" ? ob.granter : undefined });
  note("viewer: register ML-DSA-87 key (classical-only first tx)", reg.pqTx!.txhash);
  note("viewer: register ML-KEM-1024 key (hybrid-signed)", reg.kemTx!.txhash);
  await req(`${urls.relay}/v1/cards/${viewer.address}`, { card: reg.card }, "PUT");
  console.log(`  viewer QOR balance: ${await balanceUqor(viewer.address, CHAIN)} uqor (fees paid by the grant)`);

  step(3, "Bidder agents verify the card on chain, seal standing bids, commit Merkle roots");
  let bids: { core: string; proof: Hex[]; root: Hex }[] = [];
  for (let i = 0; i < 60; i++) {
    const { envelopes } = await getJ<{ envelopes: { envelope: string; size: number }[] }>(`${urls.relay}/v1/envelopes/${viewer.evm}?purpose=${PURPOSE.bid}`);
    bids = envelopes.map((e) => openJson<(typeof bids)[0]>(e.envelope, PURPOSE.bid, viewer, { aad: viewer.evm.toLowerCase() }).value);
    if (bids.length >= 3) break;
    await sleep(2000);
  }
  console.log(`  opened ${bids.length} sealed bids locally (purpose ${PURPOSE.bid})`);
  const { rounds } = await getJ<{ rounds: { txhash: string; root: string; count: number }[] }>(`${urls.bidder}/v1/rounds`);
  const myRoots = new Set(bids.map((b) => b.root.toLowerCase()));
  const commit = rounds.find((r) => myRoots.has(r.root.toLowerCase()));
  if (commit) note(`agent: commitBidRoot (${commit.count} bids)`, commit.txhash);

  step(4, "On-device auction, two verified views with attention answers (sealed + signed receipts)");
  const info = await getJ<{ oracle: Hex; oracleBech32: string; reserve: string }>(`${urls.oracle}/v1/info`);
  const { card } = await getJ<{ card: RecipientCard }>(`${urls.relay}/v1/cards/${info.oracleBech32}`);
  const oracle = await resolveRecipient(info.oracleBech32, card, CHAIN);
  const profile = vectorFrom({ fitness: 0.9, music: 0.7, coffee: 0.6, travel: 0.5, gaming: 0.4 });
  const ids: string[] = [];
  let lastCampaign = -1;
  for (let k = 1; k <= 2; k++) {
    const pool = bids.map((x) => ({ x, core: parseBidCore(x.core) })).filter((p) => p.core.campaignId !== lastCampaign);
    const res = runAuction(pool.map((p) => ({ campaignId: p.core.campaignId, maxPrice: BigInt(p.core.maxPrice), targeting: p.core.targeting, p })), profile, { reserve: BigInt(info.reserve) })!;
    const w = res.winner.bid.p;
    lastCampaign = w.core.campaignId;
    const spec = CREATIVES.find((s) => s.brand === w.core.creative.brand);
    const now = Date.now();
    const receipt: ViewReceipt = {
      v: 1,
      type: "view",
      id: newReceiptId(),
      viewer: viewer.evm,
      seq: k,
      startedAt: now - 10_400,
      endedAt: now,
      winner: { core: w.x.core, proof: w.x.proof, root: w.x.root, rel: res.winner.rel.toString() },
      runnerUp: res.runnerUp ? { core: res.runnerUp.bid.p.x.core, proof: res.runnerUp.bid.p.x.proof, root: res.runnerUp.bid.p.x.root, rel: res.runnerUp.rel.toString() } : undefined,
      eligible: res.ranked.map((e) => e.bid.campaignId),
      price: res.price.toString(),
      reserve: info.reserve,
      quality: { durationMs: 10_000, watchedMs: 9_980 + k, visibleMs: 9_960, focusedMs: 9_900, inView: 1, playbackRate: 1, seeks: 0, interactions: 4, completed: true },
      answers: spec ? [{ kind: "question", campaignId: w.core.campaignId, questionId: 0, choice: spec.questions[0].correct, rtMs: 1_400 + k * 230 }] : [],
      profileCommitment: "0x" + "ab".repeat(32) as Hex,
    };
    const envelope = sealJson([oracle], PURPOSE.receipt, signReceipt(viewer, receipt, CHAIN.chainId), { aad: info.oracle.toLowerCase() });
    const out = await req<{ verified: boolean; credit: string; reasons: string[]; results?: { correct: boolean }[] }>(`${urls.oracle}/v1/receipts`, { envelope });
    console.log(`  ${w.core.creative.brand}: price ${formatMqor(res.price, 2)} mQOR, ${out.verified ? c.g("verified") : c.r(`rejected: ${out.reasons}`)}, answer ${out.results?.[0]?.correct ? "correct" : "?"}, credit ${formatMqor(BigInt(out.credit ?? "0"), 2)} mQOR`);
    ids.push(receipt.id);
    await sleep(4000);
  }

  step(5, "Oracle posts an ML-DSA-87 signed netting batch; the contract checks it with pqcVerify");
  let epoch = 0;
  for (let i = 0; i < 40; i++) {
    const { receipts } = await req<{ receipts: Record<string, { epoch: number | null; txhash?: string }> }>(`${urls.oracle}/v1/receipts/status`, { ids });
    const all = ids.map((id) => receipts[id]);
    if (all.every((r) => r?.txhash)) {
      for (const r of new Map(all.map((x) => [x.txhash, x])).values()) note(`relayer: settleBatch epoch ${r.epoch} (MsgCrossVMCall, Oracle ML-DSA-87 sig)`, r.txhash!);
      epoch = all[0].epoch!;
      break;
    }
    await sleep(3000);
  }
  let b = await viewerBalances(pub, market, viewer.evm);
  console.log(`  on chain: pending ${formatMqor(b.pending, 2)} mQOR, claimable ${formatMqor(b.claimable, 2)}, bond ${formatMqor(b.bond, 2)}`);

  step(6, "Holding period");
  while (b.nextUnlockAt && b.nextUnlockAt * 1000 > Date.now()) {
    process.stdout.write(`\r  unlocks in ${Math.ceil(b.nextUnlockAt - Date.now() / 1000)} s   `);
    await sleep(2000);
    b = await viewerBalances(pub, market, viewer.evm);
  }
  for (let i = 0; i < 30 && b.claimable === 0n; i++) {
    await sleep(2000); // block time can lag wall-clock time by a few seconds
    b = await viewerBalances(pub, market, viewer.evm);
  }
  console.log(`\n  claimable ${formatMqor(b.claimable, 2)} mQOR, bond ${formatMqor(b.bond, 2)} mQOR`);

  step(7, "Cash out: the viewer signs with ML-DSA-87; the relayer submits; pqcVerify authorises the payout");
  const before = await balanceUqor(viewer.address, CHAIN);
  const sig = mldsaSign(viewer, claimMessage(9800, market, viewer.evm, b.claimable, b.nonce));
  const cl = await req<{ txhash: string }>(`${urls.relayer}/v1/claim`, { viewer: viewer.evm, amount: b.claimable.toString(), signature: sig });
  note(`relayer: claim ${formatMqor(b.claimable, 2)} mQOR (viewer ML-DSA-87 sig)`, cl.txhash);
  const after = await balanceUqor(viewer.address, CHAIN);
  console.log(`  viewer balance ${before} -> ${after} uqor`);

  writeDeployment({ e2e: { at: new Date().toISOString(), viewer: viewer.evm, epoch, txs: hashes } });
  console.log(c.g("\nend to end: OK"));
}

main().catch((e) => {
  console.error(c.r(`\ne2e failed: ${(e as Error).message}`));
  process.exit(1);
});
