// QoreChain native-lane transactions, isomorphic (browser + Node).
//
// Every transaction is signed by QoreSign: the ML-DSA-87 layer
// (PQCHybridSignature extension) plus the secp256k1 signature, both checked
// by the validators. The one exception is the account's first transaction,
// MsgRegisterPQCKeyV2, which the chain accepts classical-only because it does
// not know the post-quantum key yet.
//
// EVM contract calls are sent as MsgCrossVMCall (target_vm "evm") signed hybrid
// by the caller: they run as the caller's own 0x address, carry a post-quantum
// signature, and are not governed by the EVM authorisation window.
import { signHybrid, type SigningMode } from "@qorechain/qoresign";
import { broadcastTx, simulateTx, submitWithSignBytesFallback } from "@qorechain/qoresign/network";
import { BinaryWriter } from "cosmjs-types/binary";
import { MsgMultiSend, MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { AllowedMsgAllowance, BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant";
import { MsgGrantAllowance, MsgRevokeAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { AuthInfo, Fee, ModeInfo, SignerInfo, TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { Any } from "cosmjs-types/google/protobuf/any";
import { hexToBytes, type Hex } from "viem";
import type { VeilAccount } from "./accounts.ts";
import { NETWORK } from "./config.ts";

export interface AnyMessage {
  typeUrl: string;
  value: Uint8Array;
}

export interface ChainOpts {
  rest?: string;
  chainId?: string;
  fetch?: typeof fetch;
}

const restOf = (o?: ChainOpts) => (o?.rest ?? NETWORK.rest).replace(/\/$/, "");
const chainOf = (o?: ChainOpts) => o?.chainId ?? NETWORK.chainId;

export const ETH_PUBKEY_TYPE = "/cosmos.evm.crypto.v1.ethsecp256k1.PubKey";
export const TYPE = {
  send: "/cosmos.bank.v1beta1.MsgSend",
  multiSend: "/cosmos.bank.v1beta1.MsgMultiSend",
  grantAllowance: "/cosmos.feegrant.v1beta1.MsgGrantAllowance",
  revokeAllowance: "/cosmos.feegrant.v1beta1.MsgRevokeAllowance",
  basicAllowance: "/cosmos.feegrant.v1beta1.BasicAllowance",
  allowedMsgAllowance: "/cosmos.feegrant.v1beta1.AllowedMsgAllowance",
  crossVmCall: "/qorechain.crossvm.v1.MsgCrossVMCall",
  openEvmWindow: "/qorechain.pqc.v1.MsgOpenEVMWindow",
  closeEvmWindow: "/qorechain.pqc.v1.MsgCloseEVMWindow",
  registerPq: "/qorechain.pqc.v1.MsgRegisterPQCKeyV2",
  registerKem: "/qorechain.pqc.v1.MsgRegisterKEMKey",
} as const;

// --------------------------------------------------------------------- REST

async function getJson<T>(url: string, f: typeof fetch = fetch): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await f(url);
    if (r.status === 404) return null;
    if (r.ok) return (await r.json()) as T;
    if (r.status === 429 || r.status >= 500) {
      await sleep(400 * 2 ** attempt);
      continue;
    }
    return null;
  }
  return null;
}

export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function accountInfo(address: string, o?: ChainOpts) {
  const j = await getJson<{ info?: { account_number?: string; sequence?: string; pub_key?: unknown } }>(
    `${restOf(o)}/cosmos/auth/v1beta1/account_info/${address}`,
    o?.fetch,
  );
  if (!j?.info) return null;
  return { accountNumber: BigInt(j.info.account_number ?? "0"), sequence: BigInt(j.info.sequence ?? "0") };
}

export async function balanceUqor(address: string, o?: ChainOpts): Promise<bigint> {
  const j = await getJson<{ balance?: { amount?: string } }>(
    `${restOf(o)}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`,
    o?.fetch,
  );
  return BigInt(j?.balance?.amount ?? "0");
}

export interface PqAccount {
  found: boolean;
  publicKey?: Uint8Array;
  possessionProven: boolean;
  createdAtHeight?: number;
  algorithmId?: number;
}

/** `/qorechain/pqc/v1/account/{address}`: the ML-DSA-87 key the account registered. */
export async function pqAccount(address: string, o?: ChainOpts): Promise<PqAccount> {
  const j = await getJson<{
    found?: boolean;
    account?: { public_key?: string; possession_proven?: boolean; created_at_height?: string; algorithm_id?: number };
  }>(`${restOf(o)}/qorechain/pqc/v1/account/${address}`, o?.fetch);
  if (!j?.found || !j.account) return { found: false, possessionProven: false };
  return {
    found: true,
    publicKey: j.account.public_key ? b64ToBytes(j.account.public_key) : undefined,
    possessionProven: j.account.possession_proven === true,
    createdAtHeight: j.account.created_at_height ? Number(j.account.created_at_height) : undefined,
    algorithmId: j.account.algorithm_id,
  };
}

export interface KemRecord {
  found: boolean;
  publicKey?: Uint8Array;
  registeredHeight?: number;
}

export async function kemKey(address: string, o?: ChainOpts): Promise<KemRecord> {
  const j = await getJson<{ found?: boolean; key?: { public_key?: string; registered_height?: string } }>(
    `${restOf(o)}/qorechain/pqc/v1/kem/${address}`,
    o?.fetch,
  );
  if (!j?.found || !j.key?.public_key) return { found: false };
  return {
    found: true,
    publicKey: b64ToBytes(j.key.public_key),
    registeredHeight: j.key.registered_height ? Number(j.key.registered_height) : undefined,
  };
}

export async function latestBlock(o?: ChainOpts): Promise<{ height: number; time: string }> {
  const j = await getJson<{ block: { header: { height: string; time: string } } }>(
    `${restOf(o)}/cosmos/base/tendermint/v1beta1/blocks/latest`,
    o?.fetch,
  );
  if (!j) throw new Error("chain unreachable");
  return { height: Number(j.block.header.height), time: j.block.header.time };
}

export interface TxEvent {
  type: string;
  attributes: { key: string; value: string }[];
}

export interface TxResult {
  txhash: string;
  height: number;
  code: number;
  rawLog: string;
  gasUsed: number;
  gasWanted: number;
  events: TxEvent[];
  timestamp?: string;
  /** Raw tx JSON as served by REST (messages, signer info…). */
  tx?: unknown;
}

export async function getTx(hash: string, o?: ChainOpts): Promise<TxResult | null> {
  const j = await getJson<{
    tx?: unknown;
    tx_response?: {
      txhash: string;
      height: string;
      code: number;
      raw_log: string;
      gas_used: string;
      gas_wanted: string;
      events: TxEvent[];
      timestamp?: string;
    };
  }>(`${restOf(o)}/cosmos/tx/v1beta1/txs/${hash}`, o?.fetch);
  const r = j?.tx_response;
  if (!r) return null;
  return {
    txhash: r.txhash,
    height: Number(r.height),
    code: r.code,
    rawLog: r.raw_log,
    gasUsed: Number(r.gas_used),
    gasWanted: Number(r.gas_wanted),
    events: r.events ?? [],
    timestamp: r.timestamp,
    tx: j?.tx,
  };
}

/** Search committed txs by event query (Cosmos SDK 0.50 `query` parameter). */
export async function searchTxs(query: string, o?: ChainOpts & { limit?: number; orderBy?: "ASC" | "DESC" }) {
  const url = `${restOf(o)}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(query)}&pagination.limit=${o?.limit ?? 50}&order_by=ORDER_BY_${o?.orderBy ?? "ASC"}`;
  const j = await getJson<{ tx_responses?: { txhash: string; height: string; timestamp: string; events: TxEvent[]; tx: unknown }[] }>(url, o?.fetch);
  return j?.tx_responses ?? [];
}

export async function waitForTx(hash: string, o?: ChainOpts & { timeoutMs?: number }): Promise<TxResult> {
  const deadline = Date.now() + (o?.timeoutMs ?? 90_000);
  while (Date.now() < deadline) {
    const r = await getTx(hash, o);
    if (r) return r;
    await sleep(1200);
  }
  throw new Error(`transaction ${hash} was not committed in time`);
}

export function eventAttr(events: TxEvent[], type: string, key: string): string | undefined {
  for (const e of events) if (e.type === type) for (const a of e.attributes) if (a.key === key) return a.value;
  return undefined;
}

// ------------------------------------------------------------- signing

export interface SendOptions extends ChainOpts {
  memo?: string;
  /** `hybrid` (default) or `classicalOnly` (only for the first registration). */
  mode?: SigningMode;
  /** Fixed gas limit; otherwise simulated. */
  gas?: bigint;
  /** Fee payer through a fee grant (the relayer during onboarding). */
  feeGranter?: string;
  /** Do not wait for inclusion. */
  noWait?: boolean;
}

function authInfoBytes(account: VeilAccount, sequence: bigint, gas: bigint, granter?: string): Uint8Array {
  const feeUqor = (gas * 10n + 99n) / 100n; // ceil(gas x 0.1 uqor)
  return AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        SignerInfo.fromPartial({
          publicKey: Any.fromPartial({
            typeUrl: ETH_PUBKEY_TYPE,
            value: PubKey.encode(PubKey.fromPartial({ key: account.classical.publicKey })).finish(),
          }),
          modeInfo: ModeInfo.fromPartial({ single: { mode: SignMode.SIGN_MODE_DIRECT } }),
          sequence,
        }),
      ],
      fee: Fee.fromPartial({
        amount: [{ denom: "uqor", amount: feeUqor.toString() }],
        gasLimit: gas,
        granter: granter ?? "",
        payer: "",
      }),
    }),
  ).finish();
}

export class TxError extends Error {
  constructor(
    message: string,
    public readonly code?: number,
    public readonly codespace?: string,
    public readonly txhash?: string,
  ) {
    super(message);
  }
}

/** Serialises transactions per account so sequences never collide. */
const queues = new Map<string, Promise<unknown>>();

export function sendTx(account: VeilAccount, messages: AnyMessage[], o: SendOptions = {}): Promise<TxResult> {
  const prev = queues.get(account.address) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => sendTxNow(account, messages, o));
  queues.set(account.address, next);
  return next;
}

async function sendTxNow(account: VeilAccount, messages: AnyMessage[], o: SendOptions): Promise<TxResult> {
  const rest = restOf(o);
  const chainId = chainOf(o);
  const mode = o.mode ?? "hybrid";
  const info = await accountInfo(account.address, o);
  if (!info) throw new TxError(`${account.address} does not exist on chain yet: fund it first`);
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages, memo: o.memo ?? "" })).finish();
  const sign = (gas: bigint, signBytesVersion?: "v1" | "v2") =>
    signHybrid({
      chainId,
      accountNumber: info.accountNumber,
      bodyBytes,
      authInfoBytes: authInfoBytes(account, info.sequence, gas, o.feeGranter),
      classicalKey: account.classical,
      pqKey: account.pq,
      mode,
      signBytesVersion,
    }).txBytes;

  let gas = o.gas;
  if (!gas) {
    try {
      // The simulated fee must be payable: cap the probe gas at what the payer can afford.
      let probe = 3_000_000n;
      if (!o.feeGranter) {
        const bal = await balanceUqor(account.address, o);
        if (bal * 10n < probe) probe = (bal * 10n * 95n) / 100n;
      }
      const sim = await simulateTx({ rest, txBytes: sign(probe) });
      gas = (sim.suggestedGasLimit * 115n) / 100n + 20_000n;
    } catch (e) {
      const d = (e as { details?: { log?: string } }).details;
      throw new TxError(`simulation refused: ${d?.log ?? (e as Error).message}`);
    }
  }
  const finalGas = gas;
  const res =
    mode === "hybrid"
      ? await submitWithSignBytesFallback({ rest, chainId, sign: (v) => sign(finalGas, v) })
      : await broadcastTx({ rest, txBytes: sign(finalGas) });
  if (res.code !== 0) throw new TxError(`refused (${res.codespace} ${res.code}): ${res.log}`, res.code, res.codespace, res.txhash);
  if (o.noWait) return { txhash: res.txhash, height: 0, code: 0, rawLog: "", gasUsed: 0, gasWanted: Number(finalGas), events: [] };
  const r = await waitForTx(res.txhash, o);
  if (r.code !== 0) throw new TxError(`failed in block (code ${r.code}): ${r.rawLog}`, r.code, undefined, r.txhash);
  return r;
}

// ------------------------------------------------------------ messages

const coin = (uqor: bigint) => ({ denom: "uqor", amount: uqor.toString() });

export function msgSend(from: string, to: string, uqor: bigint): AnyMessage {
  return { typeUrl: TYPE.send, value: MsgSend.encode(MsgSend.fromPartial({ fromAddress: from, toAddress: to, amount: [coin(uqor)] })).finish() };
}

/** One transaction that funds many accounts (visible on chain as one funder). */
export function msgMultiSend(from: string, outputs: { to: string; uqor: bigint }[]): AnyMessage {
  const total = outputs.reduce((s, x) => s + x.uqor, 0n);
  return {
    typeUrl: TYPE.multiSend,
    value: MsgMultiSend.encode(
      MsgMultiSend.fromPartial({
        inputs: [{ address: from, coins: [coin(total)] }],
        outputs: outputs.map((x) => ({ address: x.to, coins: [coin(x.uqor)] })),
      }),
    ).finish(),
  };
}

/**
 * A fee grant that can only pay for the listed messages, up to `spendLimit`,
 * until `expiresAt`. The grant also creates the grantee account on chain, so a
 * brand-new viewer can register its keys without ever holding QOR.
 */
export function msgGrantAllowance(
  granter: string,
  grantee: string,
  opts: { spendLimitUqor: bigint; expiresAt: Date; allowedMessages: string[] },
): AnyMessage {
  const basic = BasicAllowance.fromPartial({
    spendLimit: [coin(opts.spendLimitUqor)],
    expiration: { seconds: BigInt(Math.floor(opts.expiresAt.getTime() / 1000)), nanos: 0 },
  });
  const allowed = AllowedMsgAllowance.fromPartial({
    allowance: Any.fromPartial({ typeUrl: TYPE.basicAllowance, value: BasicAllowance.encode(basic).finish() }),
    allowedMessages: opts.allowedMessages,
  });
  return {
    typeUrl: TYPE.grantAllowance,
    value: MsgGrantAllowance.encode(
      MsgGrantAllowance.fromPartial({
        granter,
        grantee,
        allowance: Any.fromPartial({ typeUrl: TYPE.allowedMsgAllowance, value: AllowedMsgAllowance.encode(allowed).finish() }),
      }),
    ).finish(),
  };
}

export function msgRevokeAllowance(granter: string, grantee: string): AnyMessage {
  return { typeUrl: TYPE.revokeAllowance, value: MsgRevokeAllowance.encode({ granter, grantee }).finish() };
}

export let SOURCE_VM = "cosmwasm";
export const setSourceVm = (v: string) => (SOURCE_VM = v);
/** MsgCrossVMCall into an EVM contract: runs as the signer's own 0x address. */
export function msgEvmCall(sender: string, contract: Hex, calldata: Hex): AnyMessage {
  const w = new BinaryWriter();
  w.uint32(10).string(sender); // sender
  w.uint32(18).string(SOURCE_VM); // source_vm: must differ from target_vm (msgs.go ValidateBasic)
  w.uint32(26).string("evm"); // target_vm
  w.uint32(34).string(contract); // target_contract
  w.uint32(42).bytes(hexToBytes(calldata)); // payload: ABI-encoded call data
  return { typeUrl: TYPE.crossVmCall, value: w.finish() };
}

/** MsgOpenEVMWindow: a bounded, optionally scoped EVM authorisation window. */
export function msgOpenEvmWindow(
  sender: string,
  opts: { blocks: number; maxTxs: number; maxValueUqor: bigint; allowedTargets?: Hex[]; nativeOnly?: boolean },
): AnyMessage {
  const w = new BinaryWriter();
  w.uint32(10).string(sender);
  w.uint32(16).uint64(BigInt(opts.blocks));
  w.uint32(24).uint64(BigInt(opts.maxTxs));
  w.uint32(34).string(opts.maxValueUqor.toString());
  if (opts.nativeOnly) w.uint32(40).bool(true);
  for (const t of opts.allowedTargets ?? []) w.uint32(50).string(t);
  return { typeUrl: TYPE.openEvmWindow, value: w.finish() };
}

export function msgCloseEvmWindow(sender: string): AnyMessage {
  const w = new BinaryWriter();
  w.uint32(10).string(sender);
  return { typeUrl: TYPE.closeEvmWindow, value: w.finish() };
}

// -------------------------------------------------------------- utils

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function explorerTx(hash: string): string {
  return `${NETWORK.explorerTx}${hash}?network=testnet`;
}
