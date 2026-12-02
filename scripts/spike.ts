// npm run spike   (after setup:chain + deploy)
// On-chain day-1 spikes; results go to docs/spikes/02-onchain.json.
//  #3 relayer lane: MsgCrossVMCall (hybrid ML-DSA-87) into the contract with NO EVM window
//  #4 onboarding: fee grant creates a 0-QOR account that registers its keys
//  #5 precompiles from the deployed contract: pqcKeyStatus + pqcVerify (good and forged)
import fs from "node:fs";
import path from "node:path";
import { decodeErrorResult, keccak256, stringToBytes, toHex } from "viem";
import {
  accountFromMnemonic,
  balanceUqor,
  batchMessage,
  callMarket,
  commitBidRootCalldata,
  ensureRegistered,
  evmWindow,
  mldsaSign,
  msgGrantAllowance,
  newMnemonic,
  publicClient,
  sendTx,
  settleBatchCalldata,
  TYPE,
  veilAdsMarketAbi,
  type Batch,
} from "@veilads/core";
import { ROOT, marketAddress, roleAccount } from "@veilads/server";
import { CHAIN, c, printTx } from "./lib/ops.ts";

const out: Record<string, unknown> = { at: new Date().toISOString() };
const market = marketAddress();
const pub = publicClient(CHAIN.evmRpc);
const relayer = roleAccount("RELAYER");
const oracle = roleAccount("ORACLE");

async function spike3() {
  console.log(c.b("\n#3 relayer lane: MsgCrossVMCall into the EVM, no window"));
  const w = await evmWindow(relayer.address, CHAIN);
  console.log(`  relayer EVM window: ${w.found ? (w.live ? "live" : "closed") : "none"}`);
  const root = keccak256(stringToBytes(`spike-${Date.now()}`));
  try {
    const tx = await callMarket(relayer, market, commitBidRootCalldata(root, 1), CHAIN);
    printTx("relayer: commitBidRoot via MsgCrossVMCall", tx);
    const [committer] = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "bidRoots", args: [relayer.evm, root] });
    out.spike3 = { ok: committer.toLowerCase() === relayer.evm.toLowerCase(), windowBefore: w, tx: tx.txhash, gasUsed: tx.gasUsed, msgSenderIsRelayer0x: committer };
  } catch (e) {
    out.spike3 = { ok: false, error: (e as Error).message, windowBefore: w };
  }
  console.log("  ", out.spike3);
}

async function spike4() {
  console.log(c.b("\n#4 onboarding through a fee grant"));
  const v = accountFromMnemonic(newMnemonic());
  try {
    const g = await sendTx(relayer, [msgGrantAllowance(relayer.address, v.address, { spendLimitUqor: 400_000n, expiresAt: new Date(Date.now() + 3600_000), allowedMessages: [TYPE.registerPq, TYPE.registerKem] })], CHAIN);
    printTx("relayer: fee grant (creates the account)", g);
    const r = await ensureRegistered(v, { ...CHAIN, feeGranter: relayer.address });
    printTx("new viewer: MsgRegisterPQCKeyV2 paid by the grant", r.pqTx!);
    printTx("new viewer: MsgRegisterKEMKey paid by the grant", r.kemTx!);
    out.spike4 = { ok: true, viewerBalanceUqor: (await balanceUqor(v.address, CHAIN)).toString(), grant: g.txhash, pq: r.pqTx?.txhash, kem: r.kemTx?.txhash };
  } catch (e) {
    out.spike4 = { ok: false, error: (e as Error).message };
  }
  console.log("  ", out.spike4);
}

async function spike5() {
  console.log(c.b("\n#5 pqcKeyStatus + pqcVerify from the deployed contract (eth_call)"));
  const epoch = (await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "lastEpoch" })) + 1n;
  const b: Batch = { epoch, receiptsRoot: keccak256(stringToBytes("spike")), debits: [], credits: [], slashes: [], refunds: [], protocolFee: 0n };
  const msg = batchMessage(9800, market, b);
  const onChain = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "batchMessage", args: [b.epoch, b.receiptsRoot, [], [], [], [], 0n] });
  const sim = async (sig: `0x${string}`) => {
    try {
      await pub.call({ account: relayer.evm, to: market, data: settleBatchCalldata(b, sig) });
      return "accepted";
    } catch (e) {
      const data = (e as { data?: `0x${string}` }).data ?? (e as { cause?: { data?: `0x${string}` } }).cause?.data;
      try {
        if (data) return decodeErrorResult({ abi: veilAdsMarketAbi, data }).errorName;
        const m = (e as Error).message.match(/0x[0-9a-f]{8}/i);
        return m ? decodeErrorResult({ abi: veilAdsMarketAbi, data: m[0] as `0x${string}` }).errorName : (e as Error).message.split("\n")[0];
      } catch {
        return (e as Error).message.split("\n")[0];
      }
    }
  };
  const forger = accountFromMnemonic(newMnemonic());
  out.spike5 = {
    encodingMatches: onChain.toLowerCase() === toHex(msg).toLowerCase(),
    oracleSignature: await sim(mldsaSign(oracle, msg)),
    forgedSignature: await sim(mldsaSign(forger, msg)),
  };
  console.log("  ", out.spike5);
}

const only = process.argv.slice(2);
const file = path.join(ROOT, "docs/spikes/02-onchain.json");
if (fs.existsSync(file)) Object.assign(out, JSON.parse(fs.readFileSync(file, "utf8")), { at: out.at });
if (!only.length || only.includes("3")) await spike3();
if (!only.length || only.includes("4")) await spike4();
if (!only.length || only.includes("5")) await spike5();
fs.mkdirSync(path.join(ROOT, "docs/spikes"), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
console.log(c.g("\nwritten docs/spikes/02-onchain.json"));
