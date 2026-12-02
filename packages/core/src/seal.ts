// QoreSeal (hybrid ML-KEM-1024 + X25519) for VeilAds payloads.
//
// Rule: a sender ALWAYS verifies the recipient card against the keys the
// account registered on chain (its ML-KEM-1024 key in the KEM registry and its
// ML-DSA-87 key in the PQC registry) before sealing. A stale card (after a key
// rotation) or a forged one is refused.
import {
  envelopeFromText,
  envelopeToText,
  open,
  parseEnvelope,
  seal,
  signRecipientCard,
  verifyRecipientCard,
} from "@qorechain/qoreseal";
import type { VeilAccount } from "./accounts.ts";
import { kemKey, pqAccount, type ChainOpts } from "./chain.ts";
import { NETWORK } from "./config.ts";

export type RecipientCard = ReturnType<typeof signRecipientCard>;
export type SealRecipient = ReturnType<typeof verifyRecipientCard>;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function makeCard(account: VeilAccount, kemIndex = 0, chainId: string = NETWORK.chainId): RecipientCard {
  return signRecipientCard({
    chainId,
    address: account.address,
    keys: account.sealKeys(kemIndex),
    classicalKey: account.classical,
    pqKey: account.pq,
  });
}

export class CardRefused extends Error {}

/**
 * Look up an address's keys on chain and verify its card against them.
 * Throws CardRefused if the account has no KEM key, no proven ML-DSA-87 key,
 * or the card does not bind them (forged, or stale after a rotation).
 */
export async function resolveRecipient(
  address: string,
  card: RecipientCard,
  o?: ChainOpts & { requireProven?: boolean },
): Promise<SealRecipient & { kemHeight?: number }> {
  const [kem, pq] = await Promise.all([kemKey(address, o), pqAccount(address, o)]);
  if (!kem.found || !kem.publicKey) throw new CardRefused(`${address} has no ML-KEM-1024 key registered`);
  if (!pq.found || !pq.publicKey) throw new CardRefused(`${address} has no ML-DSA-87 key registered`);
  if ((o?.requireProven ?? true) && !pq.possessionProven) throw new CardRefused(`${address}: ML-DSA-87 key registered without proof of possession`);
  try {
    const r = verifyRecipientCard({
      card,
      chainId: o?.chainId ?? NETWORK.chainId,
      address,
      mlkemPublicKey: kem.publicKey,
      pqPublicKey: pq.publicKey,
    });
    return { ...r, kemHeight: kem.registeredHeight };
  } catch (e) {
    throw new CardRefused(`card refused for ${address}: ${(e as Error).message}`);
  }
}

/** Seal a JSON value to already-verified recipients. Returns the `qoreseal:` text form. */
export function sealJson(
  recipients: SealRecipient[],
  purpose: string,
  value: unknown,
  opts?: { aad?: string; chainId?: string },
): string {
  const envelope = seal({
    chainId: opts?.chainId ?? NETWORK.chainId,
    purpose,
    recipients,
    plaintext: enc.encode(JSON.stringify(value)),
    aad: opts?.aad ? enc.encode(opts.aad) : undefined,
  });
  return envelopeToText(envelope);
}

/** Open a `qoreseal:` envelope; tries the current key then older rotation indexes. */
export function openJson<T>(
  text: string,
  purpose: string,
  account: VeilAccount,
  opts?: { aad?: string; chainId?: string; kemIndex?: number },
): { value: T; kemIndex: number } {
  const envelope = envelopeFromText(text.trim());
  const top = opts?.kemIndex ?? 0;
  let lastErr: unknown;
  for (let i = top; i >= 0; i--) {
    try {
      const pt = open({
        chainId: opts?.chainId ?? NETWORK.chainId,
        purpose,
        envelope,
        keys: account.sealKeys(i),
        aad: opts?.aad ? enc.encode(opts.aad) : undefined,
      });
      return { value: JSON.parse(dec.decode(pt)) as T, kemIndex: i };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("cannot open envelope");
}

/** What an observer (the relay, a CDN) can learn about an envelope: sizes only. */
export function describeEnvelope(text: string) {
  const env = envelopeFromText(text.trim());
  const p = parseEnvelope(env);
  return { bytes: env.length, recipients: p.entries.length, mode: p.mode, ciphertextBytes: p.ciphertext.length };
}
