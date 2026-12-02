// Accounts: one secret phrase gives every key an account needs.
//
//   classical  secp256k1, eth-style (coin type 60): the same 20 bytes behind
//              the qor1... and 0x... forms, so the EVM and the native lane
//              see one account.
//   ML-DSA-87  the canonical post-quantum signing key QoreChain wallets
//              register: SHAKE256("qorechain:pqc:v1|" + address + "|" + mnemonic).
//   ML-KEM-1024 + X25519  QoreSeal encryption keys, index 0, 1, ... (rotation).
//
// Everything here is pure and runs the same in the browser and in Node.

import {
  addressFromPublicKey,
  deriveCanonicalPqKey,
  deriveClassicalKey,
  parseAddress,
  type ClassicalKey,
  type PqKeyPair,
} from "@qorechain/qoresign";
import { deriveSealKeys } from "@qorechain/qoreseal";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export type SealKeys = ReturnType<typeof deriveSealKeys>;
export type Hex = `0x${string}`;

export interface VeilAccount {
  /** BIP-39 phrase. Secret. */
  mnemonic: string;
  /** HD index of the classical key (m/44'/60'/0'/0/index). */
  index: number;
  classical: ClassicalKey;
  /** qor1... form. */
  address: string;
  /** 0x... form (EIP-55), same 20 bytes. */
  evm: Hex;
  /** ML-DSA-87 key pair (canonical derivation, bound to the address). */
  pq: PqKeyPair;
  /** QoreSeal key pair number `kemIndex`; derived lazily (PBKDF2 is slow-ish). */
  sealKeys(kemIndex?: number): SealKeys;
}

export function newMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

export function isValidMnemonic(m: string): boolean {
  return validateMnemonic(m.trim(), wordlist);
}

const sealCache = new WeakMap<object, Map<number, SealKeys>>();

export function accountFromMnemonic(mnemonic: string, index = 0): VeilAccount {
  const m = mnemonic.trim().split(/\s+/).join(" ").toLowerCase();
  if (!isValidMnemonic(m)) throw new Error("invalid secret phrase");
  const classical = deriveClassicalKey({ mnemonic: m, type: "eth_secp256k1", index });
  const addr = addressFromPublicKey(classical.publicKey, "eth_secp256k1");
  const pq = deriveCanonicalPqKey({ mnemonic: m, address: addr.bech32 });
  const acc: VeilAccount = {
    mnemonic: m,
    index,
    classical,
    address: addr.bech32,
    evm: addr.hex as Hex,
    pq,
    sealKeys(kemIndex = 0) {
      let cache = sealCache.get(acc);
      if (!cache) sealCache.set(acc, (cache = new Map()));
      let k = cache.get(kemIndex);
      if (!k) {
        // Seal keys come from the phrase and an index; index 0 for the first
        // account. Accounts at other HD indices use a disjoint index range so
        // two accounts from one phrase never share an encryption key.
        k = deriveSealKeys({ mnemonic: m, index: index * 1000 + kemIndex });
        cache.set(kemIndex, k);
      }
      return k;
    },
  };
  return acc;
}

/** Both forms of any qor1... or 0x... address. */
export function toAddresses(address: string): { bech32: string; evm: Hex } {
  const a = parseAddress(address);
  return { bech32: a.bech32, evm: a.hex as Hex };
}

export function toEvm(address: string): Hex {
  return toAddresses(address).evm;
}

export function toBech32(address: string): string {
  return toAddresses(address).bech32;
}

export function sameAddress(a: string, b: string): boolean {
  try {
    return toEvm(a).toLowerCase() === toEvm(b).toLowerCase();
  } catch {
    return false;
  }
}
