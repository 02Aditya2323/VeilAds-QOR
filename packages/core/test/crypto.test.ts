// Offline crypto checks: QoreSeal envelopes, recipient cards, rotation,
// bid commitments and receipt signatures. No network needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyRecipientCard, recipientOf } from "@qorechain/qoreseal";
import { envelopeFromText, envelopeToText } from "@qorechain/qoreseal";
import { accountFromMnemonic, newMnemonic } from "../src/accounts.ts";
import { buildRound, parseBidCore, verifyOpening, type BidCore, randomSalt } from "../src/bids.ts";
import { PURPOSE, NETWORK } from "../src/config.ts";
import { signReceipt, verifyReceipt, newReceiptId, type ViewReceipt } from "../src/receipts.ts";
import { makeCard, openJson, sealJson } from "../src/seal.ts";
import { vectorFrom } from "../src/taxonomy.ts";

const viewer = accountFromMnemonic(newMnemonic());
const other = accountFromMnemonic(newMnemonic());

/** What resolveRecipient does with the chain's answers, done offline. */
function recipient(acc: typeof viewer, kemIndex = 0) {
  const keys = acc.sealKeys(kemIndex);
  return verifyRecipientCard({
    card: makeCard(acc, kemIndex),
    chainId: NETWORK.chainId,
    address: acc.address,
    mlkemPublicKey: keys.mlkemPublicKey,
    pqPublicKey: acc.pq.publicKey,
  });
}

function bid(campaignId: number, to: typeof viewer): BidCore {
  return {
    v: 1,
    campaignId,
    agent: other.evm,
    viewer: to.evm,
    maxPrice: "2000000000000000",
    targeting: vectorFrom({ fitness: 1 }),
    creative: { id: "c1", brand: "Stride", title: "Run lighter", video: "/v.mp4", cta: "Shop", color: "#f60" },
    questions: [{ id: 0, q: "What colour were the shoes?", options: ["Orange", "Blue", "Green"] }],
    freqCap: 3,
    round: 1,
    issuedAt: 1,
    expiresAt: 2,
    salt: randomSalt(),
  };
}

test("a sealed bid opens only for its viewer, under its purpose", () => {
  const { plaintexts } = buildRound([bid(1, viewer)]);
  const text = sealJson([recipient(viewer)], PURPOSE.bid, plaintexts[0], { aad: viewer.evm });
  assert.ok(text.startsWith("qoreseal:"));
  const opened = openJson<typeof plaintexts[0]>(text, PURPOSE.bid, viewer, { aad: viewer.evm });
  assert.equal(opened.value.core, plaintexts[0].core);
  assert.throws(() => openJson(text, PURPOSE.bid, other, { aad: viewer.evm }), "another account cannot open it");
  assert.throws(() => openJson(text, PURPOSE.receipt, viewer, { aad: viewer.evm }), "wrong purpose fails");
  assert.throws(() => openJson(text, PURPOSE.bid, viewer, { aad: other.evm }), "wrong associated data fails");
});

test("one flipped bit and the envelope no longer opens (DECRYPTION_FAILED)", () => {
  const text = sealJson([recipient(viewer)], PURPOSE.bid, { hello: "world" });
  const env = envelopeFromText(text);
  env[env.length - 20] ^= 0x01;
  assert.throws(
    () => openJson(envelopeToText(env), PURPOSE.bid, viewer),
    (e: Error & { code?: string }) => e.code === "DECRYPTION_FAILED",
  );
});

test("after a key rotation the old card is refused, old envelopes still open", () => {
  const old = sealJson([recipient(viewer, 0)], PURPOSE.bid, { n: 1 });
  const staleCard = makeCard(viewer, 0);
  const rotated = viewer.sealKeys(1);
  assert.throws(
    () =>
      verifyRecipientCard({
        card: staleCard,
        chainId: NETWORK.chainId,
        address: viewer.address,
        mlkemPublicKey: rotated.mlkemPublicKey, // the key now on chain
        pqPublicKey: viewer.pq.publicKey,
      }),
    /different ML-KEM-1024 key/,
  );
  // Rotation never locks the viewer out of old mail: index 0 is derived again.
  assert.deepEqual(openJson(old, PURPOSE.bid, viewer, { kemIndex: 1 }).value, { n: 1 });
});

test("a card signed by someone else does not bind the keys", () => {
  const keys = viewer.sealKeys(0);
  assert.throws(() =>
    verifyRecipientCard({
      card: makeCard(other, 0),
      chainId: NETWORK.chainId,
      address: viewer.address,
      mlkemPublicKey: keys.mlkemPublicKey,
      pqPublicKey: viewer.pq.publicKey,
    }),
  );
});

test("bid openings verify against the committed root; tampering breaks them", () => {
  const { root, plaintexts } = buildRound([bid(1, viewer), bid(2, viewer), bid(1, other)]);
  for (const p of plaintexts) assert.ok(verifyOpening(p));
  assert.equal(plaintexts[0].root, root);
  const forged = { ...plaintexts[0], core: plaintexts[0].core.replace("2000000000000000", "9000000000000000") };
  assert.equal(verifyOpening(forged), false, "raising the price breaks the proof");
  assert.throws(() => parseBidCore(JSON.stringify({ ...JSON.parse(plaintexts[0].core), questions: [{ id: 0, q: "x", options: ["a"], correct: 0 }] })));
});

test("receipts are ML-DSA-87 + secp256k1 signed and bound to their content", () => {
  const r: ViewReceipt = {
    v: 1,
    type: "view",
    id: newReceiptId(),
    viewer: viewer.evm,
    seq: 1,
    startedAt: 1,
    endedAt: 2,
    winner: { core: "{}", proof: [], root: "0x00", rel: "1" },
    eligible: [1],
    price: "1",
    reserve: "1",
    quality: { durationMs: 1, watchedMs: 1, visibleMs: 1, focusedMs: 1, inView: 1, playbackRate: 1, seeks: 0, interactions: 1, completed: true },
    answers: [],
    profileCommitment: "0x00",
  };
  const s = signReceipt(viewer, r);
  assert.equal(verifyReceipt(s, viewer.pq.publicKey).id, r.id);
  assert.throws(() => verifyReceipt({ ...s, receipt: s.receipt.replace('"seq":1', '"seq":2') }, viewer.pq.publicKey));
  assert.throws(() => verifyReceipt(s, other.pq.publicKey), "wrong ML-DSA key");
  // recipientOf is the offline form (no card): never used for viewers, only for tests
  assert.ok(recipientOf(viewer.sealKeys(0)).mlkemPublicKey.length === 1568);
});
