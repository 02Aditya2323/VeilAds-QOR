// The EVM lane, used only where a call must carry QOR value (funding a
// campaign's escrow) or to deploy contracts.
//
// An EVM transaction carries a secp256k1 signature only, so QoreChain admits it
// only inside an EVM authorisation window that the account opened with a
// hybrid-signed (ML-DSA-87) native message. We open the smallest window that
// fits: scoped to the one contract (allowed_targets), a handful of txs, a short
// block span, and a value cap of exactly what the call may spend.
import { createWalletClient, defineChain, http, toHex, type Hex, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { VeilAccount } from "./accounts.ts";
import { msgOpenEvmWindow, sendTx, sleep, type ChainOpts, type TxResult } from "./chain.ts";
import { NETWORK, WEI_PER_UQOR } from "./config.ts";
import { publicClient } from "./market.ts";

export const diana = defineChain({
  id: NETWORK.evmChainId,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NETWORK.evmRpc] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});

export interface EvmWindow {
  found: boolean;
  live: boolean;
  remainingTxs: number;
  remainingValueUqor: bigint;
  remainingBlocks: number;
  allowedTargets: string[];
  nativeOnly: boolean;
}

export async function evmWindow(address: string, o?: ChainOpts): Promise<EvmWindow> {
  const r = await fetch(`${(o?.rest ?? NETWORK.rest).replace(/\/$/, "")}/qorechain/pqc/v1/evm_window/${address}`);
  const j = (r.ok ? await r.json() : {}) as Record<string, unknown>;
  const w = (j.window ?? j) as Record<string, unknown>;
  return {
    found: j.found === true,
    live: (j.live ?? w.live) === true,
    remainingTxs: Number(w.remaining_txs ?? j.remaining_txs ?? 0),
    remainingValueUqor: BigInt(String(w.remaining_value ?? j.remaining_value ?? "0")),
    remainingBlocks: Number(w.remaining_blocks ?? j.remaining_blocks ?? 0),
    allowedTargets: ((w.allowed_targets ?? j.allowed_targets ?? []) as string[]).map((x) => x.toLowerCase()),
    nativeOnly: (w.native_only ?? j.native_only) === true,
  };
}

/** Max fee a tx can be charged, in uqor, as the window counts it. */
export const maxFeeUqor = (gas: bigint, maxFeePerGas: bigint) => (gas * maxFeePerGas + WEI_PER_UQOR - 1n) / WEI_PER_UQOR;

export interface WindowCall {
  to: Hex;
  data: Hex;
  value?: bigint;
  gas: bigint;
}

/**
 * Send EVM transactions to one contract through a freshly opened, tightly
 * scoped window. Returns the window tx and the EVM receipts.
 */
export async function sendThroughWindow(
  account: VeilAccount,
  calls: WindowCall[],
  o?: ChainOpts & { evmRpc?: string; blocks?: number; onWindow?: (tx: TxResult) => void },
): Promise<{ windowTx?: TxResult; receipts: TransactionReceipt[] }> {
  const pub = publicClient(o?.evmRpc);
  const gasPrice = await pub.getGasPrice();
  const maxFeePerGas = gasPrice * 2n;
  const needed = calls.reduce((s, c) => s + maxFeeUqor(c.gas, maxFeePerGas) + (c.value ?? 0n) / WEI_PER_UQOR + 1n, 0n);
  const target = calls[0].to.toLowerCase();
  if (calls.some((c) => c.to.toLowerCase() !== target)) throw new Error("one window, one contract");

  let windowTx: TxResult | undefined;
  const w = await evmWindow(account.address, o);
  const fits =
    w.live &&
    w.remainingTxs >= calls.length &&
    w.remainingValueUqor >= needed &&
    w.remainingBlocks > 30 &&
    !w.nativeOnly &&
    (w.allowedTargets.length === 0 || w.allowedTargets.includes(target));
  if (!fits) {
    windowTx = await sendTx(
      account,
      [
        msgOpenEvmWindow(account.address, {
          blocks: o?.blocks ?? 300,
          maxTxs: calls.length,
          maxValueUqor: needed + needed / 10n,
          allowedTargets: [calls[0].to],
        }),
      ],
      o,
    );
    o?.onWindow?.(windowTx);
    await sleep(1500); // the next block must include the window first
  }

  const chain = { ...diana, rpcUrls: { default: { http: [o?.evmRpc ?? NETWORK.evmRpc] } } };
  const wallet = createWalletClient({
    account: privateKeyToAccount(toHex(account.classical.privateKey)),
    chain,
    transport: http(o?.evmRpc ?? NETWORK.evmRpc),
  });
  const receipts: TransactionReceipt[] = [];
  for (const c of calls) {
    const hash = await wallet.sendTransaction({ to: c.to, data: c.data, value: c.value ?? 0n, gas: c.gas, maxFeePerGas, maxPriorityFeePerGas: gasPrice / 10n });
    receipts.push(await pub.waitForTransactionReceipt({ hash, timeout: 90_000 }));
  }
  return { windowTx, receipts };
}
