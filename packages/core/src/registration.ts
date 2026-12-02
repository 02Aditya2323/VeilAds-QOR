// Onboarding: put an account's post-quantum keys on chain.
//
//   1. MsgRegisterPQCKeyV2: the ML-DSA-87 key with a proof of possession. The
//      only transaction the chain accepts classical-only (it does not know the
//      PQ key yet). On the testnet it must be a new account's FIRST tx.
//   2. MsgRegisterKEMKey: the ML-KEM-1024 key, signed hybrid.
//   3. The recipient card binding both (signed off-chain, published to the relay).
//
// A fee granter (the relayer) can pay both fees, so a new viewer never needs QOR.
import { buildRegisterPqKeyMessage } from "@qorechain/qoresign";
import { toHex } from "viem";
import { buildRegisterKemKeyMessage } from "@qorechain/qoreseal";
import type { VeilAccount } from "./accounts.ts";
import { kemKey, pqAccount, sendTx, type SendOptions, type TxResult } from "./chain.ts";
import { NETWORK } from "./config.ts";
import { makeCard, type RecipientCard } from "./seal.ts";

export type RegistrationStep = "pq" | "kem" | "card";

export interface RegistrationResult {
  pqTx?: TxResult;
  kemTx?: TxResult;
  card: RecipientCard;
  kemIndex: number;
}

const same = (a?: Uint8Array, b?: Uint8Array) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

export async function ensureRegistered(
  account: VeilAccount,
  o: SendOptions & { kemIndex?: number; withKem?: boolean; onStep?: (s: RegistrationStep, tx?: TxResult) => void } = {},
): Promise<RegistrationResult> {
  const chainId = o.chainId ?? NETWORK.chainId;
  const kemIndex = o.kemIndex ?? 0;
  const out: Partial<RegistrationResult> = { kemIndex };

  const pq = await pqAccount(account.address, o);
  if (!pq.found) {
    const msg = buildRegisterPqKeyMessage({
      chainId,
      account: account.address,
      pqKey: account.pq,
      classicalPublicKey: account.classical.publicKey,
    });
    out.pqTx = await sendTx(account, [msg], { ...o, mode: "classicalOnly" });
    o.onStep?.("pq", out.pqTx);
  } else if (!same(pq.publicKey, account.pq.publicKey)) {
    throw new Error("a different ML-DSA-87 key is already registered for this account");
  } else {
    o.onStep?.("pq");
  }

  const keys = account.sealKeys(kemIndex);
  if (o.withKem === false) {
    out.card = makeCard(account, kemIndex, chainId);
    return out as RegistrationResult;
  }
  const kem = await kemKey(account.address, o);
  if (!kem.found || !same(kem.publicKey, keys.mlkemPublicKey)) {
    out.kemTx = await sendTx(account, [buildRegisterKemKeyMessage({ sender: account.address, mlkemPublicKey: keys.mlkemPublicKey })], o);
    o.onStep?.("kem", out.kemTx);
  } else {
    o.onStep?.("kem");
  }

  out.card = makeCard(account, kemIndex, chainId);
  o.onStep?.("card");
  return out as RegistrationResult;
}

/** Key rotation: register ML-KEM key number `nextIndex`; old envelopes still open with the old index. */
export async function rotateKem(account: VeilAccount, nextIndex: number, o: SendOptions = {}) {
  const keys = account.sealKeys(nextIndex);
  const tx = await sendTx(account, [buildRegisterKemKeyMessage({ sender: account.address, mlkemPublicKey: keys.mlkemPublicKey })], o);
  return { tx, card: makeCard(account, nextIndex, o.chainId ?? NETWORK.chainId) };
}

export const fingerprint = (b: Uint8Array) => toHex(b).slice(0, 18);
