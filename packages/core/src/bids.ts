// Standing bids: what an advertiser's agent seals to each viewer.
//
// The sealed plaintext is { core, proof, root }. `core` is a canonical JSON
// string; its keccak256 is the bid hash. The agent commits a Merkle root over
// leaves keccak256(abi.encode(campaignId, viewer, bidHash)) on chain, so the
// Oracle can later check a viewer's claimed winner and runner-up against what
// the advertiser actually committed, without anyone else seeing the bid.
//
// A bid never carries the correct answers to its attention questions.
import { encodeAbiParameters, keccak256, stringToBytes, toHex, type Hex } from "viem";
import { normalizeVector, TOPIC_COUNT, type Vector } from "./taxonomy.ts";
import { buildTree, verifyProof } from "./merkle.ts";

export interface Creative {
  id: string;
  brand: string;
  title: string;
  /** Video URL (served from the public creative store). */
  video: string;
  poster?: string;
  cta: string;
  url?: string;
  /** Brand colour for the UI. */
  color: string;
}

export interface AttentionQuestion {
  id: number;
  q: string;
  /** 2 to 4 options. The index of the right one is sealed to the Oracle only. */
  options: string[];
}

export interface BidCore {
  v: 1;
  campaignId: number;
  /** The agent that commits this bid's root (the campaign's `agent` on chain). */
  agent: Hex;
  /** The viewer this bid was sealed to. */
  viewer: Hex;
  /** Max price per verified view, wei (decimal string). */
  maxPrice: string;
  targeting: Vector;
  creative: Creative;
  questions: AttentionQuestion[];
  /** Max views per viewer per day. */
  freqCap: number;
  round: number;
  issuedAt: number;
  expiresAt: number;
  salt: Hex;
}

export interface SealedBidPlaintext {
  core: string;
  proof: Hex[];
  root: Hex;
}

/** Canonical JSON of a bid core: fixed key order, normalised vector. */
export function canonicalBid(b: BidCore): string {
  const c = b.creative;
  return JSON.stringify({
    v: 1,
    campaignId: b.campaignId,
    agent: b.agent.toLowerCase(),
    viewer: b.viewer.toLowerCase(),
    maxPrice: BigInt(b.maxPrice).toString(),
    targeting: normalizeVector(b.targeting).map((x) => Math.round(x * 1000) / 1000),
    creative: {
      id: c.id,
      brand: c.brand,
      title: c.title,
      video: c.video,
      poster: c.poster ?? "",
      cta: c.cta,
      url: c.url ?? "",
      color: c.color,
    },
    questions: b.questions.map((q) => ({ id: q.id, q: q.q, options: q.options })),
    freqCap: b.freqCap,
    round: b.round,
    issuedAt: b.issuedAt,
    expiresAt: b.expiresAt,
    salt: b.salt.toLowerCase(),
  });
}

export function parseBidCore(core: string): BidCore {
  const b = JSON.parse(core) as BidCore;
  if (b.v !== 1 || !Number.isInteger(b.campaignId) || !Array.isArray(b.targeting) || b.targeting.length !== TOPIC_COUNT) {
    throw new Error("malformed bid");
  }
  if (b.questions.some((q) => "correct" in (q as object) || "answer" in (q as object))) {
    throw new Error("a bid must never carry answers");
  }
  return b;
}

export const bidHash = (core: string): Hex => keccak256(stringToBytes(core));

export function bidLeaf(campaignId: number | bigint, viewer: Hex, hash: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "bytes32" }],
      [BigInt(campaignId), viewer, hash],
    ),
  );
}

export function leafOfCore(core: string): Hex {
  const b = JSON.parse(core) as BidCore;
  return bidLeaf(b.campaignId, b.viewer, bidHash(core));
}

/** Build one sealing round: canonical cores, the Merkle root, and each plaintext. */
export function buildRound(cores: BidCore[]): { root: Hex; plaintexts: SealedBidPlaintext[] } {
  const strings = cores.map(canonicalBid);
  const tree = buildTree(strings.map(leafOfCore));
  return {
    root: tree.root,
    plaintexts: strings.map((core, i) => ({ core, proof: tree.proof(i), root: tree.root })),
  };
}

/** Does this opening belong to `root`? (The Oracle also checks the root is on chain.) */
export function verifyOpening(p: SealedBidPlaintext): boolean {
  return verifyProof(leafOfCore(p.core), p.proof, p.root);
}

export function randomSalt(): Hex {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}
