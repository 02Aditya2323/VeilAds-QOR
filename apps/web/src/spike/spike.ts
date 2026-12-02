// Day-1 spike #1 and #2: do QoreSeal (ML-KEM-1024 + X25519) and ML-DSA-87
// (QoreSign / @qorechain/pqc) run inside a browser bundle? Results are written
// to the page so a headless browser can read them.
import { verifyRecipientCard } from "@qorechain/qoreseal";
import {
  accountFromMnemonic,
  buildRound,
  makeCard,
  newMnemonic,
  openJson,
  PURPOSE,
  NETWORK,
  sealJson,
  signReceipt,
  verifyReceipt,
  randomSalt,
  vectorFrom,
  claimMessage,
  mldsaSign,
} from "@veilads/core";
import { mldsa } from "@qorechain/pqc";
import { hexToBytes } from "viem";

const out: Record<string, unknown> = {};
const t = () => performance.now();
try {
  let s = t();
  const viewer = accountFromMnemonic(newMnemonic());
  out.deriveAccountMs = Math.round(t() - s);
  s = t();
  const keys = viewer.sealKeys(0);
  out.deriveSealKeysMs = Math.round(t() - s);
  out.address = viewer.address;
  const recipient = verifyRecipientCard({ card: makeCard(viewer), chainId: NETWORK.chainId, address: viewer.address, mlkemPublicKey: keys.mlkemPublicKey, pqPublicKey: viewer.pq.publicKey });
  const { plaintexts } = buildRound([
    { v: 1, campaignId: 1, agent: viewer.evm, viewer: viewer.evm, maxPrice: "2000000000000000", targeting: vectorFrom({ fitness: 1 }), creative: { id: "x", brand: "B", title: "T", video: "/v.mp4", cta: "Go", color: "#000" }, questions: [], freqCap: 3, round: 1, issuedAt: 1, expiresAt: 2, salt: randomSalt() },
  ]);
  s = t();
  const env = sealJson([recipient], PURPOSE.bid, plaintexts[0], { aad: viewer.evm.toLowerCase() });
  out.sealMs = Math.round(t() - s);
  out.envelopeChars = env.length;
  s = t();
  const opened = openJson<typeof plaintexts[0]>(env, PURPOSE.bid, viewer, { aad: viewer.evm.toLowerCase() });
  out.openMs = Math.round(t() - s);
  out.openedOk = opened.value.core === plaintexts[0].core;
  try {
    openJson(env, PURPOSE.receipt, viewer, { aad: viewer.evm.toLowerCase() });
    out.wrongPurposeRefused = false;
  } catch {
    out.wrongPurposeRefused = true;
  }
  s = t();
  const msg = claimMessage(9800, "0x0000000000000000000000000000000000000001", viewer.evm, 1234n, 0n);
  const sig = mldsaSign(viewer, msg);
  out.mldsaSignMs = Math.round(t() - s);
  out.mldsaSigBytes = (sig.length - 2) / 2;
  out.mldsaVerifies = mldsa.verify(viewer.pq.publicKey, msg, hexToBytes(sig));
  s = t();
  const signed = signReceipt(viewer, { v: 1, type: "attention", id: "0x01", viewer: viewer.evm, seq: 1, at: 1, answers: [] });
  out.receiptSignMs = Math.round(t() - s);
  out.receiptVerifies = verifyReceipt(signed, viewer.pq.publicKey).type === "attention";
  out.ok = out.openedOk && out.wrongPurposeRefused && out.mldsaVerifies && out.receiptVerifies;
} catch (e) {
  out.ok = false;
  out.error = String((e as Error)?.stack ?? e);
}
document.getElementById("out")!.textContent = JSON.stringify(out, null, 2);
(window as unknown as { __spike: unknown }).__spike = out;
