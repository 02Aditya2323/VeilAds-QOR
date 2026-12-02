// View receipts and attention answers: what a viewer's device seals to the
// Attention Oracle after each ad. Signed with the viewer's keys (QoreSign
// message signing: ADR-36 secp256k1 + ML-DSA-87 in a reserved domain), then
// sealed with QoreSeal, so only the Oracle reads it and it knows who signed.
//
// What a receipt never contains: the profile, topic scores, "more like this"
// feedback, or browsing history. Only a salted profile commitment, kept for
// disputes.
import { signMessage, verifyMessage, type MessageSignature } from "@qorechain/qoresign";
import { keccak256, stringToBytes, toHex, type Hex } from "viem";
import type { VeilAccount } from "./accounts.ts";
import { NETWORK } from "./config.ts";

export interface BidOpening {
  /** The exact canonical bid string the agent sealed. */
  core: string;
  proof: Hex[];
  root: Hex;
  /** Relevance the device computed, fixed-point (REL_SCALE = 1e6). */
  rel: string;
}

export interface QualitySignals {
  durationMs: number;
  watchedMs: number;
  /** Time the tab was visible and focused while the video played. */
  visibleMs: number;
  focusedMs: number;
  /** Fraction of the ad on screen (IntersectionObserver), averaged. */
  inView: number;
  playbackRate: number;
  seeks: number;
  /** Real pointer/touch/scroll events during the view. */
  interactions: number;
  completed: boolean;
}

export interface QuestionAnswer {
  kind: "question";
  campaignId: number;
  questionId: number;
  choice: number;
  /** Time from the question appearing to the tap. */
  rtMs: number;
}

export interface RecallAnswer {
  kind: "recall";
  /** Campaigns shown as options (thumbnails or brands). */
  options: number[];
  /** Which earlier view the card asked about (device sequence number). */
  targetSeq: number;
  /** Campaign the viewer picked. */
  chosen: number;
  rtMs: number;
}

export type AttentionAnswer = QuestionAnswer | RecallAnswer;

export interface ViewReceipt {
  v: 1;
  type: "view";
  id: Hex;
  viewer: Hex;
  /** Device sequence number of this view (monotonic per device). */
  seq: number;
  startedAt: number;
  endedAt: number;
  winner: BidOpening;
  runnerUp?: BidOpening;
  /** Campaign ids that competed in this auction (for win-rate aggregates). */
  eligible: number[];
  /** Clearing price the device claims, wei. Checked against committed bids. */
  price: string;
  reserve: string;
  quality: QualitySignals;
  answers: AttentionAnswer[];
  /** keccak256(profile || salt) for this epoch; opened only in a dispute. */
  profileCommitment: Hex;
}

export interface AttentionReceipt {
  v: 1;
  type: "attention";
  id: Hex;
  viewer: Hex;
  seq: number;
  at: number;
  answers: AttentionAnswer[];
}

export type DeviceReceipt = ViewReceipt | AttentionReceipt;

export interface SignedReceipt {
  /** Signer, qor1 form. */
  signer: string;
  receipt: string;
  signature: MessageSignature;
}

export function newReceiptId(): Hex {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toHex(b);
}

const DOMAIN = "veilads-receipt-v1\n";

export function signReceipt(account: VeilAccount, r: DeviceReceipt, chainId: string = NETWORK.chainId): SignedReceipt {
  const receipt = JSON.stringify(r);
  const signature = signMessage({
    chainId,
    signer: account.address,
    data: DOMAIN + receipt,
    classicalKey: account.classical,
    pqKey: account.pq,
  });
  return { signer: account.address, receipt, signature };
}

/** Throws unless both signatures verify, the ML-DSA-87 one under `pqPublicKey` (the key on chain). */
export function verifyReceipt(s: SignedReceipt, pqPublicKey: Uint8Array, chainId: string = NETWORK.chainId): DeviceReceipt {
  verifyMessage({ chainId, signer: s.signer, data: DOMAIN + s.receipt, signature: s.signature, pqPublicKey, requirePq: true });
  return JSON.parse(s.receipt) as DeviceReceipt;
}

/** Profile commitment: keccak256(json(profile) || salt). */
export function profileCommitment(profile: readonly number[], salt: Hex): Hex {
  return keccak256(stringToBytes(JSON.stringify(profile.map((x) => Math.round(x * 1000) / 1000)) + salt.toLowerCase()));
}

// ---------------------------------------------------------- answer keys

export interface AnswerKey {
  v: 1;
  /** Random campaign reference shared with the public metadata. */
  ref: Hex;
  answers: { questionId: number; correct: number }[];
  salt: Hex;
}

/** Fingerprint committed on chain at campaign creation (answers cannot change later). */
export const answerKeyHash = (json: string): Hex => keccak256(stringToBytes(json));

export function canonicalAnswerKey(k: AnswerKey): string {
  return JSON.stringify({
    v: 1,
    ref: k.ref.toLowerCase(),
    answers: k.answers.map((a) => ({ questionId: a.questionId, correct: a.correct })),
    salt: k.salt.toLowerCase(),
  });
}

// ------------------------------------------------------ campaign config

/** Private campaign config, sealed by the advertiser to its own bidder agent. */
export interface CampaignConfig {
  v: 1;
  campaignId: number;
  ref: Hex;
  targeting: number[];
  maxPrice: string;
  freqCap: number;
  creative: import("./bids.ts").Creative;
  questions: import("./bids.ts").AttentionQuestion[];
}

/** Public creative metadata (fingerprinted on chain as metaHash). */
export interface CampaignMeta {
  v: 1;
  ref: Hex;
  brand: string;
  title: string;
  description: string;
  video: string;
  poster?: string;
  color: string;
  cta: string;
}

export function canonicalMeta(m: CampaignMeta): string {
  return JSON.stringify({
    v: 1,
    ref: m.ref.toLowerCase(),
    brand: m.brand,
    title: m.title,
    description: m.description,
    video: m.video,
    poster: m.poster ?? "",
    color: m.color,
    cta: m.cta,
  });
}

export const metaHash = (json: string): Hex => keccak256(stringToBytes(json));
