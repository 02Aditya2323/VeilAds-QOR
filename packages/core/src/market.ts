// VeilAdsMarket: typed reads (viem over the EVM JSON-RPC) and call builders.
// Writes go through the native lane as MsgCrossVMCall (see chain.ts), signed
// hybrid by whoever submits them.
import { mldsa } from "@qorechain/pqc";
import {
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  hexToBytes,
  http,
  keccak256,
  toHex,
  type Hex,
  type PublicClient,
} from "viem";
import type { VeilAccount } from "./accounts.ts";
import { veilAdsMarketAbi, veilAdsMarketBytecode } from "./abi/VeilAdsMarket.ts";
import { msgEvmCall, sendTx, type SendOptions } from "./chain.ts";
import { NETWORK } from "./config.ts";

export { veilAdsMarketAbi, veilAdsMarketBytecode };

export const BATCH_TAG = "VeilAds:batch:v1";
export const CLAIM_TAG = "VeilAds:claim:v1";

export interface Debit {
  campaignId: bigint;
  amount: bigint;
  views: number;
}
export interface Credit {
  viewer: Hex;
  amount: bigint;
}
export interface Refund {
  campaignId: bigint;
  amount: bigint;
}
export interface Batch {
  epoch: bigint;
  receiptsRoot: Hex;
  debits: Debit[];
  credits: Credit[];
  slashes: Hex[];
  refunds: Refund[];
  protocolFee: bigint;
}

const DEBITS = { type: "tuple[]", components: [{ name: "campaignId", type: "uint256" }, { name: "amount", type: "uint128" }, { name: "views", type: "uint32" }] } as const;
const CREDITS = { type: "tuple[]", components: [{ name: "viewer", type: "address" }, { name: "amount", type: "uint128" }] } as const;
const REFUNDS = { type: "tuple[]", components: [{ name: "campaignId", type: "uint256" }, { name: "amount", type: "uint128" }] } as const;

/** Mirror of VeilAdsMarket.batchMessage: the exact bytes the Oracle signs with ML-DSA-87. */
export function batchMessage(chainId: number, market: Hex, b: Batch): Uint8Array {
  const digest = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, DEBITS, CREDITS, { type: "address[]" }, REFUNDS, { type: "uint128" }],
      [b.receiptsRoot, b.debits, b.credits, b.slashes, b.refunds, b.protocolFee],
    ),
  );
  return hexToBytes(
    encodePacked(["string", "uint256", "address", "uint64", "bytes32"], [BATCH_TAG, BigInt(chainId), market, b.epoch, digest]),
  );
}

/** Mirror of VeilAdsMarket.claimMessage. The recipient is always the viewer. */
export function claimMessage(chainId: number, market: Hex, viewer: Hex, amount: bigint, nonce: bigint): Uint8Array {
  return hexToBytes(
    encodePacked(
      ["string", "uint256", "address", "address", "address", "uint256", "uint64"],
      [CLAIM_TAG, BigInt(chainId), market, viewer, viewer, amount, nonce],
    ),
  );
}

/** Raw ML-DSA-87 (FIPS 204, deterministic) signature, as pqcVerify checks it. */
export function mldsaSign(account: VeilAccount, message: Uint8Array): Hex {
  return toHex(mldsa.sign(account.pq.secretKey, message));
}

export function settleBatchCalldata(b: Batch, oracleSig: Hex): Hex {
  return encodeFunctionData({
    abi: veilAdsMarketAbi,
    functionName: "settleBatch",
    args: [b.epoch, b.receiptsRoot, b.debits, b.credits, b.slashes, b.refunds, b.protocolFee, oracleSig],
  });
}

export function claimCalldata(viewer: Hex, amount: bigint, sig: Hex): Hex {
  return encodeFunctionData({ abi: veilAdsMarketAbi, functionName: "claim", args: [viewer, amount, sig] });
}

export function commitBidRootCalldata(root: Hex, count: number): Hex {
  return encodeFunctionData({ abi: veilAdsMarketAbi, functionName: "commitBidRoot", args: [root, count] });
}

/** Call the market through the native lane (MsgCrossVMCall, hybrid-signed). */
export function callMarket(account: VeilAccount, market: Hex, calldata: Hex, o?: SendOptions) {
  return sendTx(account, [msgEvmCall(account.address, market, calldata)], o);
}

// ---------------------------------------------------------------- reads

export function publicClient(evmRpc: string = NETWORK.evmRpc): PublicClient {
  return createPublicClient({ transport: http(evmRpc, { retryCount: 3, retryDelay: 400 }) }) as PublicClient;
}

export interface ViewerBalances {
  claimable: bigint;
  pending: bigint;
  bond: bigint;
  nextUnlockAt: number;
  nonce: bigint;
  flagged: boolean;
}

export async function viewerBalances(client: PublicClient, market: Hex, viewer: Hex): Promise<ViewerBalances> {
  const [claimable, pending, bond, nextUnlockAt, nonce, flagged] = await client.readContract({
    address: market,
    abi: veilAdsMarketAbi,
    functionName: "balances",
    args: [viewer],
  });
  return { claimable, pending, bond, nextUnlockAt: Number(nextUnlockAt), nonce: BigInt(nonce), flagged };
}

export async function readCampaign(client: PublicClient, market: Hex, id: bigint) {
  return client.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "campaign", args: [id] });
}

export async function readParams(client: PublicClient, market: Hex) {
  const p = await client.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "params" });
  const [holdingPeriod, bondReleaseDelay, bondTarget, bondShareBps, viewerDailyCap, maxPricePerView, maxFeeBps, challengeBond] = p;
  return { holdingPeriod, bondReleaseDelay, bondTarget, bondShareBps, viewerDailyCap, maxPricePerView, maxFeeBps, challengeBond };
}
