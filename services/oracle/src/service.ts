// Attention Oracle / Clearinghouse.
//
// Trust model (docs/AUDIT.md): the Oracle is trusted for the privacy of
// view-to-viewer links and for fair scoring. It is NOT trusted with custody:
// the contract enforces escrow, caps, conservation and the holding period.
// It never sees a profile: receipts carry only a salted profile commitment.
//
// Per receipt:   open (QoreSeal) -> verify signer (ML-DSA-87 key on chain, proven)
//                -> check bid openings against committed roots -> re-derive the
//                GSP price -> quality signals -> score answers -> split earnings.
// Every epoch:   watchdog -> one netting batch (debits per campaign, credits per
//                viewer, unlinked) -> ML-DSA-87 signature -> relayer -> chain.
import {
  applyAnswer,
  batchMessage,
  buildTree,
  canonicalAnswerKey,
  checkQuality,
  clearingPrice,
  initialAttention,
  makeCard,
  mldsaSign,
  multiplierBps,
  openJson,
  parseBidCore,
  pqAccount,
  PURPOSE,
  REL_SCALE,
  splitView,
  toAddresses,
  verifyOpening,
  verifyReceipt,
  veilAdsMarketAbi,
  viewerBalances,
  answerKeyHash,
  type AnswerKey,
  type AttentionState,
  type Batch,
  type BidCore,
  type DeviceReceipt,
  type Hex,
  type SignedReceipt,
  type ViewReceipt,
} from "@veilads/core";
import { concatHex, keccak256, stringToBytes, toHex } from "viem";
import {
  HttpError,
  RateLimiter,
  Router,
  chainOpts,
  envInt,
  getJsonUrl,
  log as mkLog,
  marketAddress,
  openDb,
  postJson,
  readJson,
  roleAccount,
  serviceUrls,
  type Db,
} from "@veilads/server";
import { MarketWatch } from "@veilads/server/marketwatch";
import { assess, FLAG_THRESHOLD, funderOf, registrationHeight, type ReceiptFacts, type ViewerFacts } from "./watchdog.ts";

const log = mkLog("oracle");
export const RESERVE_WEI = 500_000_000_000_000n; // 0.5 mQOR

export async function startOracle(prefix = "", db: Db = openDb("oracle")) {
  const CHAIN = chainOpts();
  const urls = serviceUrls();
  const market = marketAddress();
  const oracle = roleAccount("ORACLE");
  const relayerAddr = roleAccount("RELAYER").address;
  const sponsors = new Set([relayerAddr]);
  const watch = new MarketWatch(market, CHAIN.evmRpc);
  const pub = watch.pub;
  const BATCH_MS = envInt("ORACLE_BATCH_MS", 25000);
  const receiptLimit = new RateLimiter(120, 120);
  const [holdingPeriod, bondReleaseDelay, , , viewerDailyCap] = await watch.pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "params" });
  const params = { holdingPeriod: Number(holdingPeriod), bondReleaseDelay: Number(bondReleaseDelay), viewerDailyCap };

  db.exec(`
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY, viewer TEXT, seq INTEGER, kind TEXT, campaign INTEGER, runner INTEGER,
      price TEXT, debit TEXT, credit TEXT, mult INTEGER, verified INTEGER, reasons TEXT, at INTEGER,
      epoch INTEGER, hash TEXT, answered INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, rts TEXT, watched_ms INTEGER);
    CREATE INDEX IF NOT EXISTS receipts_unbatched ON receipts(epoch, verified);
    CREATE INDEX IF NOT EXISTS receipts_viewer ON receipts(viewer, at);
    CREATE TABLE IF NOT EXISTS viewers (
      address TEXT PRIMARY KEY, bech32 TEXT, first_seen INTEGER, attention TEXT, last_seq INTEGER DEFAULT 0,
      flagged INTEGER DEFAULT 0, flag_reasons TEXT, flagged_at INTEGER, slashed_epoch INTEGER,
      funder TEXT, funded_height INTEGER, reg_height INTEGER, facts_at INTEGER);
    CREATE TABLE IF NOT EXISTS answer_keys (campaign INTEGER PRIMARY KEY, json TEXT);
    CREATE TABLE IF NOT EXISTS stats (campaign INTEGER PRIMARY KEY, eligible INTEGER DEFAULT 0, wins INTEGER DEFAULT 0,
      verified INTEGER DEFAULT 0, rejected INTEGER DEFAULT 0, answered INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, fraud_rejected INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS batches (epoch INTEGER PRIMARY KEY, root TEXT, txhash TEXT, at INTEGER, views INTEGER,
      debits TEXT, credits INTEGER, total_debits TEXT, total_credits TEXT, slashed TEXT, refunds TEXT);
    CREATE TABLE IF NOT EXISTS watchdog (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, cluster TEXT, members INTEGER, reasons TEXT, action TEXT, campaigns TEXT);
  `);
  const bump = (campaign: number, col: string, n = 1) =>
    db.prepare(`INSERT INTO stats (campaign, ${col}) VALUES (?, ?) ON CONFLICT(campaign) DO UPDATE SET ${col} = ${col} + excluded.${col}`).run(campaign, n);

  // ---- publish the Oracle's recipient card (viewers and advertisers seal to it)
  const card = makeCard(oracle, 0, CHAIN.chainId);
  const publishCard = () =>
    fetch(`${urls.relay}/v1/cards/${oracle.address}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ card }) }).catch(() => undefined);
  await publishCard();
  setInterval(publishCard, 60_000);

  // ---- answer keys: sealed to the Oracle, fingerprint checked against the chain
  const answerKeys = new Map<number, AnswerKey>();
  for (const row of db.prepare("SELECT campaign, json FROM answer_keys").all() as { campaign: number; json: string }[]) answerKeys.set(row.campaign, JSON.parse(row.json));
  async function loadAnswerKey(id: number) {
    if (answerKeys.has(id)) return;
    const c = watch.campaigns.get(id);
    if (!c) return;
    try {
      const env = await getJsonUrl<{ envelope: string }>(`${urls.relay}/v1/envelopes/${oracle.address}/answerkey-${id}`);
      const { value } = openJson<AnswerKey>(env.envelope, PURPOSE.answerKey, oracle, { aad: `campaign:${id}`, chainId: CHAIN.chainId });
      if (answerKeyHash(canonicalAnswerKey(value)).toLowerCase() !== c.answerKeyHash.toLowerCase()) {
        log(`campaign #${id}: answer key does not match the fingerprint on chain — ignored`);
        return;
      }
      answerKeys.set(id, value);
      db.prepare("INSERT OR REPLACE INTO answer_keys (campaign, json) VALUES (?, ?)").run(id, JSON.stringify(value));
      log(`campaign #${id}: answer key opened and matches its on-chain fingerprint`);
    } catch {
      /* not uploaded yet */
    }
  }
  watch.onCampaign((c) => void loadAnswerKey(c.id));
  watch.start(4000, (e) => log("watch error", (e as Error).message));
  setInterval(() => {
    for (const id of watch.campaigns.keys()) if (!answerKeys.has(id)) void loadAnswerKey(id);
  }, 5000);

  // ---- chain lookups (cached)
  const keyCache = new Map<string, { at: number; pub?: Uint8Array; proven: boolean }>();
  async function viewerKey(bech32: string) {
    const hit = keyCache.get(bech32);
    if (hit && Date.now() - hit.at < 60_000) return hit;
    const a = await pqAccount(bech32, CHAIN);
    const v = { at: Date.now(), pub: a.publicKey, proven: a.found && a.possessionProven };
    keyCache.set(bech32, v);
    return v;
  }
  const rootCache = new Map<string, boolean>();
  async function rootCommitted(committer: Hex, root: Hex): Promise<boolean> {
    const k = `${committer.toLowerCase()}|${root.toLowerCase()}`;
    if (rootCache.get(k)) return true;
    const [, at] = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "bidRoots", args: [committer, root] });
    const ok = at > 0n;
    if (ok) rootCache.set(k, true);
    return ok;
  }

  function viewerRow(address: string) {
    return db.prepare("SELECT * FROM viewers WHERE address = ?").get(address) as
      | { address: string; bech32: string; attention: string; last_seq: number; flagged: number; flag_reasons: string | null; slashed_epoch: number | null }
      | undefined;
  }

  async function checkOpening(r: ViewReceipt, o: ViewReceipt["winner"], role: string): Promise<BidCore> {
    let b: BidCore;
    try {
      b = parseBidCore(o.core);
    } catch {
      throw new Error(`${role} bid is malformed`);
    }
    if (!verifyOpening({ core: o.core, proof: o.proof, root: o.root })) throw new Error(`${role} bid opening does not match its commitment`);
    if (b.viewer.toLowerCase() !== r.viewer.toLowerCase()) throw new Error(`${role} bid was sealed to someone else`);
    const c = watch.campaigns.get(b.campaignId) ?? (await watch.refresh(b.campaignId).catch(() => undefined));
    if (!c || c.advertiser === "0x0000000000000000000000000000000000000000") throw new Error(`${role} campaign unknown`);
    const committer = c.agent;
    if (!(await rootCommitted(committer, o.root)) && !(await rootCommitted(c.advertiser, o.root))) throw new Error(`${role} bid root is not committed on chain by the campaign's agent`);
    if (r.startedAt < b.issuedAt - 60_000 || r.startedAt > b.expiresAt) throw new Error(`${role} bid was not valid at view time`);
    return b;
  }

  /** Unbatched credits/debits already promised, for cap checks. */
  const pendingCredit = (viewer: string) =>
    BigInt((db.prepare("SELECT COALESCE(SUM(CAST(credit AS INTEGER)),0) s FROM receipts WHERE viewer = ? AND verified = 1 AND epoch IS NULL").get(viewer) as { s: number }).s);
  const pendingDebit = (campaign: number) =>
    BigInt((db.prepare("SELECT COALESCE(SUM(CAST(debit AS INTEGER)),0) s FROM receipts WHERE campaign = ? AND verified = 1 AND epoch IS NULL").get(campaign) as { s: number }).s);

  async function handleView(r: ViewReceipt, viewer: string, att: AttentionState) {
    const reasons: string[] = [];
    const winner = await checkOpening(r, r.winner, "winning");
    const runner = r.runnerUp ? await checkOpening(r, r.runnerUp, "runner-up") : undefined;
    if (runner && runner.campaignId === winner.campaignId) throw new Error("runner-up is the same campaign");

    // GSP: re-derive the price from the committed bids and the device's relevance claims.
    const relW = BigInt(r.winner.rel);
    const relR = r.runnerUp ? BigInt(r.runnerUp.rel) : 0n;
    if (relW <= 0n || relW > REL_SCALE || relR < 0n || relR > REL_SCALE) throw new Error("relevance out of range");
    const maxW = BigInt(winner.maxPrice);
    const reserve = BigInt(r.reserve);
    if (reserve < RESERVE_WEI) throw new Error("reserve below the network minimum");
    if (runner && BigInt(runner.maxPrice) * relR > maxW * relW) throw new Error("the claimed winner did not outscore the runner-up");
    const expected = clearingPrice({ bid: { maxPrice: maxW }, rel: relW }, runner ? { score: BigInt(runner.maxPrice) * relR } : undefined, reserve);
    const price = BigInt(r.price);
    if (price !== expected || price > maxW) throw new Error("claimed price does not follow from the committed bids");

    const q = checkQuality(r.quality);
    if (!q.ok) reasons.push(...q.reasons);
    if (r.endedAt - r.startedAt < Math.min(r.quality.durationMs, 15_000) * 0.8) reasons.push("view shorter than the ad");
    if (r.endedAt > Date.now() + 60_000) reasons.push("receipt from the future");

    const c = watch.campaigns.get(winner.campaignId)!;
    if (c.paused) reasons.push("campaign paused");
    const today = (db.prepare("SELECT COUNT(*) n FROM receipts WHERE viewer = ? AND campaign = ? AND verified = 1 AND at > ?").get(viewer, winner.campaignId, Date.now() - 86_400_000) as { n: number }).n;
    if (today >= winner.freqCap) reasons.push("frequency cap reached for this ad");

    // Attention answers (correct answers are only ever known here).
    let answered = 0;
    let correct = 0;
    const rts: number[] = [];
    const key = answerKeys.get(winner.campaignId);
    const results: { questionId: number; correct: boolean }[] = [];
    for (const a of r.answers) {
      if (a.kind !== "question" || a.campaignId !== winner.campaignId) continue;
      const k = key?.answers.find((x) => x.questionId === a.questionId);
      if (!k) continue;
      const ok = k.correct === a.choice;
      att = applyAnswer(att, ok, a.rtMs);
      answered++;
      if (ok && a.rtMs >= 350) correct++;
      rts.push(a.rtMs);
      results.push({ questionId: a.questionId, correct: ok });
    }

    const mult = multiplierBps(att);
    let { debit, credit } = splitView(price, mult);
    if (!reasons.length) {
      if (c.escrow - pendingDebit(c.id) < debit) reasons.push("campaign budget exhausted");
      const bal = await viewerBalances(pub, market, viewer as Hex).catch(() => undefined);
      if (bal?.flagged) reasons.push("account flagged");
    }
    if (!reasons.length) {
      const day = BigInt(Math.floor(Date.now() / 86_400_000));
      const spentToday = c.day === day ? c.spentToday : 0n;
      if (spentToday + pendingDebit(c.id) + debit > c.dailyBudget) reasons.push("campaign daily budget reached");
      const info = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "viewerInfo", args: [viewer as Hex] });
      const earned = info.day === day ? info.earnedToday : 0n;
      if (earned + pendingCredit(viewer) + credit > params.viewerDailyCap) reasons.push("daily earning cap reached");
    }
    const verified = reasons.length === 0;
    if (!verified) {
      debit = 0n;
      credit = 0n;
    }
    for (const id of new Set(r.eligible)) if (watch.campaigns.has(id)) bump(id, "eligible");
    bump(winner.campaignId, "wins");
    bump(winner.campaignId, verified ? "verified" : "rejected");
    if (answered) {
      bump(winner.campaignId, "answered", answered);
      bump(winner.campaignId, "correct", correct);
    }
    return { verified, reasons, att, mult, debit, credit, price, campaign: winner.campaignId, runner: runner?.campaignId ?? null, answered, correct, rts, results, brand: winner.creative.brand };
  }

  async function handleAttention(r: DeviceReceipt & { type: "attention" }, viewer: string, att: AttentionState) {
    const results: { targetSeq: number; correct: boolean }[] = [];
    const rts: number[] = [];
    let answered = 0;
    let correct = 0;
    for (const a of r.answers) {
      if (a.kind !== "recall") continue;
      const target = db.prepare("SELECT campaign FROM receipts WHERE viewer = ? AND seq = ? AND kind = 'view'").get(viewer, a.targetSeq) as { campaign: number } | undefined;
      if (!target || !a.options.includes(target.campaign)) continue;
      const ok = a.chosen === target.campaign;
      att = applyAnswer(att, ok, a.rtMs);
      answered++;
      if (ok && a.rtMs >= 350) correct++;
      rts.push(a.rtMs);
      results.push({ targetSeq: a.targetSeq, correct: ok });
      bump(target.campaign, "answered");
      if (ok && a.rtMs >= 350) bump(target.campaign, "correct");
    }
    return { att, results, answered, correct, rts };
  }

  // ------------------------------------------------------------- batcher

  /** What a slash landing within the next few blocks will certainly take (entries that will not mature first). */
  async function slashableNow(viewer: Hex): Promise<bigint> {
    const horizon = BigInt(Math.floor(Date.now() / 1000) + Math.min(15, Math.floor(params.holdingPeriod / 3)));
    const [entries, info] = await Promise.all([
      pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "pendingEntries", args: [viewer] }),
      pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "viewerInfo", args: [viewer] }),
    ]);
    if (info.flagged) return 0n;
    let sum = 0n;
    for (const e of entries) if (BigInt(e.unlockAt) > horizon) sum += e.amount;
    const bondSafe = !info.bondReleased && BigInt(info.bondSince) + BigInt(params.bondReleaseDelay) > horizon;
    return sum + (bondSafe ? info.bond : 0n);
  }

  let batching = false;
  let batchLimit = 400;
  async function runBatch() {
    if (batching) return;
    batching = true;
    try {
      const rows = db
        .prepare("SELECT id, viewer, campaign, debit, credit, hash FROM receipts WHERE verified = 1 AND epoch IS NULL AND viewer NOT IN (SELECT address FROM viewers WHERE flagged = 1) ORDER BY at LIMIT ?")
        .all(batchLimit) as { id: string; viewer: string; campaign: number; debit: string; credit: string; hash: string }[];
      const toSlash = (batchLimit < 400 ? [] : db.prepare("SELECT address FROM viewers WHERE flagged = 1 AND slashed_epoch IS NULL").all()) as { address: string }[];
      if (!rows.length && !toSlash.length) return;

      // Aggregate (sorted, so list positions carry no link between debits and credits).
      const debits = new Map<number, { amount: bigint; views: number }>();
      const credits = new Map<string, bigint>();
      for (const x of rows) {
        const d = debits.get(x.campaign) ?? { amount: 0n, views: 0 };
        d.amount += BigInt(x.debit);
        d.views += 1;
        debits.set(x.campaign, d);
        credits.set(x.viewer, (credits.get(x.viewer) ?? 0n) + BigInt(x.credit));
      }

      // Slashes: everything still pending on chain + the bond, refunded to the advertisers
      // whose escrow paid for that account's credited views.
      const slashes: Hex[] = [];
      const refunds = new Map<number, bigint>();
      for (const { address } of toSlash) {
        slashes.push(address as Hex);
        const at = await slashableNow(address as Hex);
        if (at === 0n) continue;
        const paid = db.prepare("SELECT campaign, SUM(CAST(credit AS INTEGER)) c FROM receipts WHERE viewer = ? AND verified = 1 AND epoch IS NOT NULL GROUP BY campaign").all(address) as { campaign: number; c: number }[];
        const total = paid.reduce((s, p) => s + BigInt(p.c), 0n);
        let left = at;
        paid.forEach((p, i) => {
          const share = i === paid.length - 1 ? left : total === 0n ? 0n : (at * BigInt(p.c)) / total;
          const amt = share > left ? left : share;
          left -= amt;
          if (amt > 0n) refunds.set(p.campaign, (refunds.get(p.campaign) ?? 0n) + amt);
        });
      }

      const epoch = (await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "lastEpoch" })) + 1n;
      const leaves = rows.map((x) => keccak256(concatHex([x.id as Hex, x.hash as Hex])));
      const receiptsRoot = leaves.length ? buildTree(leaves).root : keccak256(stringToBytes(`veilads empty epoch ${epoch}`));
      const batch: Batch = {
        epoch,
        receiptsRoot,
        debits: [...debits].sort((a, b) => a[0] - b[0]).map(([campaignId, d]) => ({ campaignId: BigInt(campaignId), amount: d.amount, views: d.views })),
        credits: [...credits].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([viewer, amount]) => ({ viewer: viewer as Hex, amount })),
        slashes: slashes.sort(),
        refunds: [...refunds].sort((a, b) => a[0] - b[0]).map(([campaignId, amount]) => ({ campaignId: BigInt(campaignId), amount })),
        protocolFee: 0n,
      };
      const totalD = batch.debits.reduce((s, d) => s + d.amount, 0n);
      const totalK = batch.credits.reduce((s, k) => s + k.amount, 0n);
      batch.protocolFee = totalD - totalK;

      // The bytes to sign, cross-checked against the contract's own encoder.
      const message = batchMessage(Number(await pub.getChainId()), market, batch);
      const onChain = await pub.readContract({
        address: market,
        abi: veilAdsMarketAbi,
        functionName: "batchMessage",
        args: [batch.epoch, batch.receiptsRoot, batch.debits, batch.credits, batch.slashes, batch.refunds, batch.protocolFee],
      });
      if (onChain.toLowerCase() !== toHex(message).toLowerCase()) throw new Error("batch encoding mismatch with the contract");
      const signature = mldsaSign(oracle, message);

      let res: { txhash: string; height: number };
      try {
        res = await postJson<{ txhash: string; height: number }>(`${urls.relayer}/v1/batch`, { batch, signature });
      } catch (e) {
        const msg = (e as Error).message;
        if (!/would revert/.test(msg)) throw e;
        // Isolate what the contract refuses: bisect the receipts; a lone bad one is rejected.
        if (rows.length === 1 && !toSlash.length) {
          db.prepare("UPDATE receipts SET verified = 0, debit = '0', credit = '0', reasons = ? WHERE id = ?").run(JSON.stringify([`not settleable: ${msg}`]), rows[0].id);
        } else if (!rows.length) {
          for (const s2 of toSlash) db.prepare("UPDATE viewers SET slashed_epoch = -1 WHERE address = ?").run(s2.address);
        } else {
          batchLimit = Math.max(1, Math.floor(rows.length / 2));
        }
        throw e;
      }
      batchLimit = 400;
      const ids = rows.map((x) => x.id);
      const tx = db.prepare("UPDATE receipts SET epoch = ? WHERE id = ?");
      for (const id of ids) tx.run(Number(epoch), id);
      for (const s of slashes) db.prepare("UPDATE viewers SET slashed_epoch = ? WHERE address = ?").run(Number(epoch), s);
      db.prepare("INSERT OR REPLACE INTO batches (epoch, root, txhash, at, views, debits, credits, total_debits, total_credits, slashed, refunds) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
        Number(epoch),
        receiptsRoot,
        res.txhash,
        Date.now(),
        rows.length,
        JSON.stringify(batch.debits.map((d) => ({ campaignId: Number(d.campaignId), amount: d.amount.toString(), views: d.views }))),
        batch.credits.length,
        totalD.toString(),
        totalK.toString(),
        JSON.stringify(slashes),
        JSON.stringify(batch.refunds.map((x) => ({ campaignId: Number(x.campaignId), amount: x.amount.toString() }))),
      );
      log(`epoch ${epoch} settled: ${rows.length} views, ${batch.debits.length} campaigns, ${batch.credits.length} viewers, ${slashes.length} slashed  tx ${res.txhash}`);
      for (const d of batch.debits) void watch.refresh(Number(d.campaignId));
    } catch (e) {
      log("batch failed:", (e as Error).message);
    } finally {
      batching = false;
    }
  }

  // ------------------------------------------------------------- watchdog
  let watching = false;
  async function runWatchdog() {
    if (watching) return;
    watching = true;
    try {
      const since = Date.now() - 45 * 60_000;
      const active = db.prepare("SELECT DISTINCT viewer FROM receipts WHERE at > ?").all(since) as { viewer: string }[];
      const facts: ViewerFacts[] = [];
      for (const { viewer } of active) {
        const row = db.prepare("SELECT address, bech32, funder, funded_height, reg_height, facts_at, flagged FROM viewers WHERE address = ?").get(viewer) as
          | { address: string; bech32: string; funder: string | null; funded_height: number | null; reg_height: number | null; facts_at: number | null; flagged: number }
          | undefined;
        if (!row) continue;
        if (!row.facts_at) {
          const f = await funderOf(row.bech32, CHAIN);
          const reg = await registrationHeight(row.bech32, CHAIN);
          db.prepare("UPDATE viewers SET funder = ?, funded_height = ?, reg_height = ?, facts_at = ? WHERE address = ?").run(f.funder ?? null, f.height ?? null, reg ?? null, Date.now(), viewer);
          row.funder = f.funder ?? null;
          row.funded_height = f.height ?? null;
          row.reg_height = reg ?? null;
        }
        facts.push({ address: row.address, bech32: row.bech32, funder: row.funder ?? undefined, fundedHeight: row.funded_height ?? undefined, regHeight: row.reg_height ?? undefined });
      }
      const rs = db.prepare("SELECT viewer, at, rts, answered, correct, watched_ms FROM receipts WHERE at > ?").all(since) as {
        viewer: string;
        at: number;
        rts: string | null;
        answered: number;
        correct: number;
        watched_ms: number | null;
      }[];
      const receipts: ReceiptFacts[] = rs.map((x) => ({ viewer: x.viewer, at: x.at, rts: x.rts ? (JSON.parse(x.rts) as number[]) : [], answered: x.answered, correct: x.correct, watchedMs: x.watched_ms ?? 0 }));
      const verdicts = assess(facts, receipts, sponsors).filter((v) => v.score >= FLAG_THRESHOLD);
      const newly = verdicts.filter((v) => !(db.prepare("SELECT flagged FROM viewers WHERE address = ?").get(v.address) as { flagged: number }).flagged);
      if (!newly.length) return;
      const byCluster = new Map<string, typeof newly>();
      for (const v of newly) byCluster.set(v.cluster ?? v.address, [...(byCluster.get(v.cluster ?? v.address) ?? []), v]);
      for (const [cluster, members] of byCluster) {
        const campaigns = new Set<number>();
        for (const m of members) {
          db.prepare("UPDATE viewers SET flagged = 1, flag_reasons = ?, flagged_at = ? WHERE address = ?").run(JSON.stringify(m.reasons), Date.now(), m.address);
          // Unbatched receipts of a flagged account are rejected: they will never be paid.
          const open = db.prepare("SELECT id, campaign FROM receipts WHERE viewer = ? AND verified = 1 AND epoch IS NULL").all(m.address) as { id: string; campaign: number }[];
          for (const o of open) {
            db.prepare("UPDATE receipts SET verified = 0, debit = '0', credit = '0', reasons = ? WHERE id = ?").run(JSON.stringify(["account flagged by the watchdog"]), o.id);
            bump(o.campaign, "fraud_rejected");
            campaigns.add(o.campaign);
          }
          for (const p of db.prepare("SELECT DISTINCT campaign FROM receipts WHERE viewer = ? AND kind = 'view'").all(m.address) as { campaign: number }[]) campaigns.add(p.campaign);
        }
        const all = members.flatMap((m) => m.reasons);
        const ms = all.map((r) => r.match(/^answers in (\d+) ms/)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
        const reasons = [...new Set(all.filter((r) => !/^answers in \d+ ms/.test(r)).map((r) => r.replace(/\(\d+\/\d+ within/, "(within")))];
        if (ms.length) reasons.push(`answers in ${ms[Math.floor(ms.length / 2)]} ms on median across ${ms.length} accounts (people need ~600 ms or more)`);
        db.prepare("INSERT INTO watchdog (at, cluster, members, reasons, action, campaigns) VALUES (?, ?, ?, ?, ?, ?)").run(
          Date.now(),
          cluster,
          members.length,
          JSON.stringify(reasons),
          "flagged: pending earnings and bonds slashed in the next batch, advertisers refunded",
          JSON.stringify([...campaigns]),
        );
        log(`watchdog flagged ${members.length} account(s): ${reasons.join("; ")}`);
      }
    } catch (e) {
      log("watchdog error:", (e as Error).message);
    } finally {
      watching = false;
    }
  }

  setInterval(() => void runWatchdog(), envInt("WATCHDOG_MS", 6000));
  setInterval(() => void runBatch(), BATCH_MS);

  // ------------------------------------------------------------------ API
  const r = new Router(prefix);
  r.get("/v1/health", () => ({ ok: true, service: "oracle" }));
  r.get("/v1/info", () => ({
    oracle: oracle.evm,
    oracleBech32: oracle.address,
    card,
    reserve: RESERVE_WEI.toString(),
    batchIntervalMs: BATCH_MS,
    market,
  }));

  /** A viewer's sealed, signed receipt. */
  r.post("/v1/receipts", async (c) => {
    if (!receiptLimit.take(c.ip)) throw new HttpError(429, "slow down");
    const { envelope } = await readJson<{ envelope?: string }>(c, 160 * 1024);
    if (typeof envelope !== "string") throw new HttpError(400, "missing envelope");
    let signed: SignedReceipt;
    try {
      signed = openJson<SignedReceipt>(envelope, PURPOSE.receipt, oracle, { aad: oracle.evm.toLowerCase(), chainId: CHAIN.chainId }).value;
    } catch {
      throw new HttpError(400, "cannot open the envelope (not sealed to this Oracle, or tampered)");
    }
    const { evm, bech32 } = toAddresses(signed.signer);
    const viewer = evm.toLowerCase();
    const key = await viewerKey(bech32);
    if (!key.pub || !key.proven) throw new HttpError(403, "signer has no ML-DSA-87 key registered with proof of possession");
    let receipt: DeviceReceipt;
    try {
      receipt = verifyReceipt(signed, key.pub, CHAIN.chainId);
    } catch {
      throw new HttpError(401, "receipt signature does not verify");
    }
    if (receipt.viewer.toLowerCase() !== viewer) throw new HttpError(400, "receipt names another viewer");
    if (db.prepare("SELECT 1 FROM receipts WHERE id = ?").get(receipt.id)) throw new HttpError(409, "duplicate receipt");

    let row = viewerRow(viewer);
    if (!row) {
      db.prepare("INSERT INTO viewers (address, bech32, first_seen, attention) VALUES (?, ?, ?, ?)").run(viewer, bech32, Date.now(), JSON.stringify(initialAttention()));
      row = viewerRow(viewer)!;
    }
    if (receipt.seq <= row.last_seq) throw new HttpError(409, "receipt sequence went backwards");
    const att0 = JSON.parse(row.attention) as AttentionState;
    const hash = keccak256(stringToBytes(signed.receipt));

    if (receipt.type === "attention") {
      const out = await handleAttention(receipt, viewer, att0);
      db.prepare("UPDATE viewers SET attention = ?, last_seq = ? WHERE address = ?").run(JSON.stringify(out.att), receipt.seq, viewer);
      db.prepare("INSERT INTO receipts (id, viewer, seq, kind, verified, reasons, at, hash, answered, correct, rts) VALUES (?, ?, ?, 'attention', 0, '[]', ?, ?, ?, ?, ?)").run(
        receipt.id,
        viewer,
        receipt.seq,
        Date.now(),
        hash,
        out.answered,
        out.correct,
        JSON.stringify(out.rts),
      );
      return { kind: "attention", results: out.results, attention: { multiplierBps: Number(multiplierBps(out.att)), streak: out.att.streak, accuracy: out.att.accuracy } };
    }

    let out: Awaited<ReturnType<typeof handleView>>;
    try {
      out = await handleView(receipt, viewer, att0);
    } catch (e) {
      db.prepare("INSERT INTO receipts (id, viewer, seq, kind, verified, reasons, at, hash) VALUES (?, ?, ?, 'view', 0, ?, ?, ?)").run(
        receipt.id,
        viewer,
        receipt.seq,
        JSON.stringify([(e as Error).message]),
        Date.now(),
        hash,
      );
      db.prepare("UPDATE viewers SET last_seq = ? WHERE address = ?").run(receipt.seq, viewer);
      return { kind: "view", verified: false, reasons: [(e as Error).message] };
    }
    if (row.flagged) {
      out.verified = false;
      out.reasons = ["account under review"];
      out.debit = 0n;
      out.credit = 0n;
    }
    db.prepare(
      "INSERT INTO receipts (id, viewer, seq, kind, campaign, runner, price, debit, credit, mult, verified, reasons, at, hash, answered, correct, rts, watched_ms) VALUES (?, ?, ?, 'view', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      receipt.id,
      viewer,
      receipt.seq,
      out.campaign,
      out.runner,
      out.price.toString(),
      out.debit.toString(),
      out.credit.toString(),
      Number(out.mult),
      out.verified ? 1 : 0,
      JSON.stringify(out.reasons),
      Date.now(),
      hash,
      out.answered,
      out.correct,
      JSON.stringify(out.rts),
      receipt.quality.watchedMs,
    );
    db.prepare("UPDATE viewers SET attention = ?, last_seq = ? WHERE address = ?").run(JSON.stringify(out.att), receipt.seq, viewer);
    return {
      kind: "view",
      verified: out.verified,
      reasons: out.reasons,
      results: out.results,
      credit: out.credit.toString(),
      debit: out.debit.toString(),
      price: out.price.toString(),
      attention: { multiplierBps: Number(out.mult), streak: out.att.streak, accuracy: out.att.accuracy },
    };
  });

  /** Where a receipt ended up (the random id is the capability). */
  r.get("/v1/receipts/:id", (c) => {
    const x = db.prepare("SELECT verified, epoch, credit, reasons FROM receipts WHERE id = ?").get(c.params.id) as
      | { verified: number; epoch: number | null; credit: string | null; reasons: string }
      | undefined;
    if (!x) throw new HttpError(404, "unknown receipt");
    const b = x.epoch ? (db.prepare("SELECT txhash, at FROM batches WHERE epoch = ?").get(x.epoch) as { txhash: string; at: number } | undefined) : undefined;
    return { verified: !!x.verified, epoch: x.epoch, txhash: b?.txhash, settledAt: b?.at, credit: x.credit ?? "0", reasons: JSON.parse(x.reasons) };
  });

  r.post("/v1/receipts/status", async (c) => {
    const { ids } = await readJson<{ ids?: string[] }>(c);
    const out: Record<string, { verified: boolean; epoch: number | null; txhash?: string; credit: string }> = {};
    for (const id of (ids ?? []).slice(0, 200)) {
      const x = db.prepare("SELECT verified, epoch, credit FROM receipts WHERE id = ?").get(id) as { verified: number; epoch: number | null; credit: string | null } | undefined;
      if (!x) continue;
      const b = x.epoch ? (db.prepare("SELECT txhash FROM batches WHERE epoch = ?").get(x.epoch) as { txhash: string } | undefined) : undefined;
      out[id] = { verified: !!x.verified, epoch: x.epoch, txhash: b?.txhash, credit: x.credit ?? "0" };
    }
    return { receipts: out };
  });

  /** Aggregates only. There are no user lists: the Oracle never exports them. */
  r.get("/v1/campaigns/:id/stats", async (c) => {
    const id = Number(c.params.id);
    const s = (db.prepare("SELECT * FROM stats WHERE campaign = ?").get(id) ?? {}) as Record<string, number>;
    const chain = watch.campaigns.get(id) ?? (await watch.refresh(id).catch(() => undefined));
    const spend = chain ? chain.spent : 0n;
    const verifiedOnChain = chain ? Number(chain.verifiedViews) : 0;
    const flaggedViewers = db
      .prepare("SELECT COUNT(DISTINCT r.viewer) n FROM receipts r JOIN viewers v ON v.address = r.viewer WHERE r.campaign = ? AND v.flagged = 1")
      .get(id) as { n: number };
    const pendingViews = (db.prepare("SELECT COUNT(*) n FROM receipts WHERE campaign = ? AND verified = 1 AND epoch IS NULL").get(id) as { n: number }).n;
    return {
      campaignId: id,
      verifiedViews: verifiedOnChain,
      pendingViews,
      rejectedViews: (s.rejected ?? 0) + (s.fraud_rejected ?? 0),
      spend: spend.toString(),
      escrow: chain?.escrow.toString() ?? "0",
      effectiveCostPerView: verifiedOnChain ? (spend / BigInt(verifiedOnChain)).toString() : "0",
      auctions: s.eligible ?? 0,
      wins: s.wins ?? 0,
      winRate: s.eligible ? (s.wins ?? 0) / s.eligible : 0,
      answered: s.answered ?? 0,
      brandRecall: s.answered ? (s.correct ?? 0) / s.answered : null,
      fraud: {
        viewsRejected: s.fraud_rejected ?? 0,
        accountsFlagged: flaggedViewers.n,
        refunded: chain?.refunded.toString() ?? "0",
      },
    };
  });

  r.get("/v1/overview", () => {
    const t = db.prepare("SELECT COUNT(*) receipts, SUM(verified) verified, COUNT(DISTINCT viewer) viewers FROM receipts WHERE kind = 'view'").get() as Record<string, number>;
    const b = db.prepare("SELECT COUNT(*) batches, MAX(epoch) last FROM batches").get() as Record<string, number>;
    const f = db.prepare("SELECT COUNT(*) flagged FROM viewers WHERE flagged = 1").get() as Record<string, number>;
    return { ...t, ...b, ...f };
  });

  r.get("/v1/batches", () => ({
    batches: (db.prepare("SELECT epoch, root, txhash, at, views, debits, credits, total_debits, total_credits, slashed, refunds FROM batches ORDER BY epoch DESC LIMIT 30").all() as Record<string, unknown>[]).map(
      (x) => ({ ...x, debits: JSON.parse(String(x.debits)), slashed: JSON.parse(String(x.slashed)), refunds: JSON.parse(String(x.refunds)) }),
    ),
  }));

  /** Watchdog decisions, explained. Cluster members are counted, never listed. */
  r.get("/v1/fraud", (c) => {
    const campaign = c.query.get("campaign");
    const rows = db.prepare("SELECT at, cluster, members, reasons, action, campaigns FROM watchdog ORDER BY id DESC LIMIT 50").all() as {
      at: number;
      cluster: string;
      members: number;
      reasons: string;
      action: string;
      campaigns: string;
    }[];
    const items = rows
      .map((x) => ({ at: x.at, funder: x.cluster.startsWith("qor1") ? x.cluster : undefined, members: x.members, reasons: JSON.parse(x.reasons), action: x.action, campaigns: JSON.parse(x.campaigns) as number[] }))
      .filter((x) => !campaign || x.campaigns.includes(Number(campaign)));
    const slashed = db.prepare("SELECT slashed, refunds, epoch, txhash FROM batches WHERE slashed != '[]' ORDER BY epoch DESC LIMIT 20").all();
    return { items, slashBatches: slashed };
  });

  return r;
}
