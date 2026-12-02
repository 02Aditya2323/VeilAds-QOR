// Keccak-256 Merkle trees with sorted pairs (the OpenZeppelin MerkleProof
// convention), so a proof needs no left/right flags.
import { concatHex, keccak256, type Hex } from "viem";

const sortPair = (a: Hex, b: Hex): [Hex, Hex] => (BigInt(a) <= BigInt(b) ? [a, b] : [b, a]);

export function hashPair(a: Hex, b: Hex): Hex {
  const [x, y] = sortPair(a, b);
  return keccak256(concatHex([x, y]));
}

export interface MerkleTree {
  root: Hex;
  leaves: Hex[];
  proof(index: number): Hex[];
}

export function buildTree(leaves: Hex[]): MerkleTree {
  if (!leaves.length) throw new Error("empty tree");
  const layers: Hex[][] = [leaves.slice()];
  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next: Hex[] = [];
    for (let i = 0; i < prev.length; i += 2) next.push(i + 1 < prev.length ? hashPair(prev[i], prev[i + 1]) : prev[i]);
    layers.push(next);
  }
  return {
    root: layers[layers.length - 1][0],
    leaves,
    proof(index: number) {
      const out: Hex[] = [];
      let i = index;
      for (let l = 0; l < layers.length - 1; l++) {
        const layer = layers[l];
        const sib = i ^ 1;
        if (sib < layer.length) out.push(layer[sib]);
        i >>= 1;
      }
      return out;
    },
  };
}

export function verifyProof(leaf: Hex, proof: readonly Hex[], root: Hex): boolean {
  let h = leaf;
  for (const p of proof) h = hashPair(h, p);
  return h.toLowerCase() === root.toLowerCase();
}
