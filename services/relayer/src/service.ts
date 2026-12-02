// Relayer: pays the gas so viewers never need QOR or a wallet.
//
//  - onboarding: a fee grant that can only pay for MsgRegisterPQCKeyV2 and
//    MsgRegisterKEMKey (AllowedMsgAllowance), capped and expiring. The grant also
//    creates the account, so a new viewer registers its keys holding 0 QOR.
//  - claims and Oracle batches: forwarded to VeilAdsMarket as MsgCrossVMCall,
//    signed hybrid (ML-DSA-87) by the relayer. Authorisation comes from the
//    signatures inside (the viewer's, the Oracle's), never from the relayer.
//  - every request is rate-limited, and simulated (eth_call) before any gas is spent.
import { spawn } from "node:child_process";
import path from "node:path";
import {
  balanceUqor,
  claimCalldata,
  explorerTx,
  msgEvmCall,
  msgGrantAllowance,
  msgSend,
  pqAccount,
  publicClient,
  sendTx,
  settleBatchCalldata,
  toAddresses,
  TYPE,
  veilAdsMarketAbi,
  type Batch,
  type Hex,
  type TxResult,
  type VeilAccount,
} from "@veilads/core";
import { decodeErrorResult, type PublicClient } from "viem";
import { HttpError, RateLimiter, ROOT, Router, chainOpts, env, envInt, log as mkLog, marketAddress, openDb, readJson, roleAccount, type Db } from "@veilads/server";

const log = mkLog("relayer");

export interface Activity {
  at: number;
  kind: "onboard" | "claim" | "batch" | "fund-advertiser" | "botfarm" | "error";
  txhash?: string;
  detail: string;
  gasUsed?: number;
}

export function relayerRouter(prefix = "", db: Db = openDb("relayer")) {
  const CHAIN = chainOpts();
  const relayer: VeilAccount = roleAccount("RELAYER");
  const market = marketAddress();
  const pub: PublicClient = publicClient(CHAIN.evmRpc);
  const onboardMode = env("ONBOARD_MODE", "feegrant"); // feegrant | send
  const onboardIp = new RateLimiter(envInt("ONBOARD_PER_IP_BURST", 8), envInt("ONBOARD_PER_IP_PER_MIN", 1));
  const claimIp = new RateLimiter(10, 4);
  const batchLimit = new RateLimiter(20, 20);
  const fundIp = new RateLimiter(3, 0.2);
  const botfarmLimit = new RateLimiter(1, 0.2);
  const dailyOnboardBudget = envInt("ONBOARD_DAILY_MAX", 300);

  db.exec(`
    CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, txhash TEXT, detail TEXT, gas INTEGER);
    CREATE TABLE IF NOT EXISTS onboarded (address TEXT PRIMARY KEY, at INTEGER, txhash TEXT, mode TEXT);
  `);
  const record = (a: Activity) => {
    db.prepare("INSERT INTO activity (at, kind, txhash, detail, gas) VALUES (?, ?, ?, ?, ?)").run(a.at, a.kind, a.txhash ?? null, a.detail, a.gasUsed ?? null);
    log(a.kind, a.detail, a.txhash ?? "");
  };

  async function simulate(data: Hex) {
    try {
      await pub.call({ account: relayer.evm, to: market, data });
    } catch (e) {
      const raw = (e as { data?: Hex; cause?: { data?: Hex } }).data ?? (e as { cause?: { data?: Hex } }).cause?.data;
      let reason = (e as Error).message.split("\n")[0];
      if (raw && raw.length >= 10) {
        try {
          const d = decodeErrorResult({ abi: veilAdsMarketAbi, data: raw });
          reason = `${d.errorName}(${(d.args ?? []).map(String).join(", ")})`;
        } catch {
          /* keep the message */
        }
      }
      throw new HttpError(422, `would revert: ${reason}`);
    }
  }

  async function submit(kind: Activity["kind"], data: Hex, detail: string): Promise<TxResult> {
    await simulate(data);
    const tx = await sendTx(relayer, [msgEvmCall(relayer.address, market, data)], CHAIN);
    record({ at: Date.now(), kind, txhash: tx.txhash, detail, gasUsed: tx.gasUsed });
    return tx;
  }

  const r = new Router(prefix);
  r.get("/v1/health", () => ({ ok: true, service: "relayer" }));

  r.get("/v1/status", async () => ({
    relayer: relayer.evm,
    relayerQor: Number(await balanceUqor(relayer.address, CHAIN)) / 1e6,
    market,
    lane: "MsgCrossVMCall (native, hybrid ML-DSA-87 signed; no EVM window needed)",
    onboardMode,
  }));

  /** Gasless onboarding for a brand-new viewer address. */
  r.post("/v1/onboard", async (c) => {
    const body = await readJson<{ address?: string }>(c);
    let addr: { bech32: string; evm: Hex };
    try {
      addr = toAddresses(String(body.address ?? ""));
    } catch {
      throw new HttpError(400, "bad address");
    }
    const prior = db.prepare("SELECT txhash, mode FROM onboarded WHERE address = ?").get(addr.bech32) as { txhash: string; mode: string } | undefined;
    if (prior) return { ok: true, txhash: prior.txhash, mode: prior.mode, granter: relayer.address, already: true };
    if (!onboardIp.take(c.ip)) throw new HttpError(429, "too many new accounts from this network, try again in a minute");
    const today = (db.prepare("SELECT COUNT(*) n FROM onboarded WHERE at > ?").get(Date.now() - 86_400_000) as { n: number }).n;
    if (today >= dailyOnboardBudget) throw new HttpError(429, "daily onboarding budget used up");
    const pq = await pqAccount(addr.bech32, CHAIN);
    if (pq.found) throw new HttpError(409, "this account already registered its keys");

    let tx: TxResult;
    if (onboardMode === "feegrant") {
      tx = await sendTx(
        relayer,
        [
          msgGrantAllowance(relayer.address, addr.bech32, {
            spendLimitUqor: 400_000n, // 0.4 QOR: two registrations
            expiresAt: new Date(Date.now() + 2 * 3600_000),
            allowedMessages: [TYPE.registerPq, TYPE.registerKem],
          }),
        ],
        CHAIN,
      );
    } else {
      tx = await sendTx(relayer, [msgSend(relayer.address, addr.bech32, 400_000n)], CHAIN);
    }
    db.prepare("INSERT OR REPLACE INTO onboarded (address, at, txhash, mode) VALUES (?, ?, ?, ?)").run(addr.bech32, Date.now(), tx.txhash, onboardMode);
    record({ at: Date.now(), kind: "onboard", txhash: tx.txhash, detail: `${onboardMode === "feegrant" ? "fee grant" : "gas money"} for a new viewer`, gasUsed: tx.gasUsed });
    return { ok: true, txhash: tx.txhash, mode: onboardMode, granter: relayer.address, explorer: explorerTx(tx.txhash) };
  });

  /** Cash out: the viewer's ML-DSA-87 signature authorises it; the relayer pays the gas. */
  r.post("/v1/claim", async (c) => {
    if (!claimIp.take(c.ip)) throw new HttpError(429, "slow down");
    const body = await readJson<{ viewer?: string; amount?: string; signature?: string }>(c, 64 * 1024);
    const viewer = toAddresses(String(body.viewer ?? "")).evm;
    const amount = BigInt(String(body.amount ?? "0"));
    const sig = String(body.signature ?? "") as Hex;
    if (amount <= 0n || !/^0x[0-9a-fA-F]{9254}$/.test(sig)) throw new HttpError(400, "need amount and a 4,627-byte ML-DSA-87 signature");
    const tx = await submit("claim", claimCalldata(viewer, amount, sig), `cash-out ${(Number(amount) / 1e15).toFixed(2)} mQOR`);
    return { ok: true, txhash: tx.txhash, height: tx.height, gasUsed: tx.gasUsed, explorer: explorerTx(tx.txhash) };
  });

  /** An Oracle-signed netting batch. Self-authenticating: the contract checks the Oracle's signature. */
  r.post("/v1/batch", async (c) => {
    if (!batchLimit.take("global")) throw new HttpError(429, "slow down");
    const body = await readJson<{ batch?: Record<string, unknown>; signature?: string }>(c, 512 * 1024);
    const b = body.batch as unknown as Record<string, unknown>;
    if (!b) throw new HttpError(400, "missing batch");
    const batch: Batch = {
      epoch: BigInt(String(b.epoch)),
      receiptsRoot: b.receiptsRoot as Hex,
      debits: (b.debits as { campaignId: string; amount: string; views: number }[]).map((d) => ({ campaignId: BigInt(d.campaignId), amount: BigInt(d.amount), views: Number(d.views) })),
      credits: (b.credits as { viewer: Hex; amount: string }[]).map((k) => ({ viewer: k.viewer, amount: BigInt(k.amount) })),
      slashes: (b.slashes as Hex[]) ?? [],
      refunds: ((b.refunds as { campaignId: string; amount: string }[]) ?? []).map((x) => ({ campaignId: BigInt(x.campaignId), amount: BigInt(x.amount) })),
      protocolFee: BigInt(String(b.protocolFee ?? "0")),
    };
    const tx = await submit(
      "batch",
      settleBatchCalldata(batch, body.signature as Hex),
      `epoch ${batch.epoch}: ${batch.debits.length} campaign debits, ${batch.credits.length} viewer credits${batch.slashes.length ? `, ${batch.slashes.length} slashed` : ""}`,
    );
    return { ok: true, txhash: tx.txhash, height: tx.height, gasUsed: tx.gasUsed, explorer: explorerTx(tx.txhash) };
  });

  /** Judge mode: a little QOR for a sample advertiser created in the browser. */
  r.post("/v1/fund-advertiser", async (c) => {
    if (!fundIp.take(c.ip)) throw new HttpError(429, "one sample advertiser every few minutes per network");
    const body = await readJson<{ address?: string }>(c);
    const addr = toAddresses(String(body.address ?? ""));
    const have = await balanceUqor(addr.bech32, CHAIN);
    const want = BigInt(envInt("JUDGE_ADVERTISER_UQOR", 900_000));
    if (have >= want) return { ok: true, already: true };
    const tx = await sendTx(relayer, [msgSend(relayer.address, addr.bech32, want - have)], CHAIN);
    record({ at: Date.now(), kind: "fund-advertiser", txhash: tx.txhash, detail: `${Number(want - have) / 1e6} QOR for a sample advertiser`, gasUsed: tx.gasUsed });
    return { ok: true, txhash: tx.txhash, explorer: explorerTx(tx.txhash) };
  });

  // ---- bot-farm demo: runs the attacker script with its own wallet
  const runs = new Map<string, { lines: string[]; done: boolean; startedAt: number }>();
  r.post("/v1/demo/botfarm", async (c) => {
    const body = await readJson<{ bots?: number }>(c);
    if (!botfarmLimit.take("global")) throw new HttpError(429, "a bot farm ran in the last few minutes; watch that one");
    const bots = Math.min(5, Math.max(3, Number(body.bots ?? 3)));
    const id = Date.now().toString(36);
    const run = { lines: [] as string[], done: false, startedAt: Date.now() };
    runs.set(id, run);
    const child = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "scripts/botfarm.ts"), "--bots", String(bots), "--json"], {
      cwd: ROOT,
      env: process.env,
    });
    const onData = (d: Buffer) => {
      for (const line of d.toString().split("\n")) if (line.trim()) run.lines.push(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (code) => {
      run.done = true;
      run.lines.push(JSON.stringify({ type: "exit", code }));
    });
    record({ at: Date.now(), kind: "botfarm", detail: `bot farm demo started with ${bots} bots` });
    return { id, bots };
  });

  r.get("/v1/demo/botfarm/:id", (c) => {
    const run = runs.get(c.params.id);
    if (!run) throw new HttpError(404, "no such run");
    const from = Number(c.query.get("from") ?? 0);
    return { done: run.done, lines: run.lines.slice(from), next: run.lines.length };
  });

  r.get("/v1/activity", (c) => {
    const limit = Math.min(100, Number(c.query.get("limit") ?? 30));
    const rows = db.prepare("SELECT at, kind, txhash, detail, gas FROM activity ORDER BY id DESC LIMIT ?").all(limit) as {
      at: number;
      kind: string;
      txhash: string | null;
      detail: string;
      gas: number | null;
    }[];
    return { items: rows.map((x) => ({ ...x, explorer: x.txhash ? explorerTx(x.txhash) : undefined })) };
  });

  return r;
}
