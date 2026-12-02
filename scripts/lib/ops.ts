// Helpers shared by the operator scripts (setup, deploy, seed, e2e, botfarm).
import fs from "node:fs";
import path from "node:path";
import {
  balanceUqor,
  ensureRegistered,
  explorerTx,
  formatUqorAsQor,
  type RegistrationResult,
  type TxResult,
  type VeilAccount,
} from "@veilads/core";
import { ROOT, chainOpts, loadEnv } from "@veilads/server";

loadEnv();
export const CHAIN = chainOpts();

export const c = {
  b: (s: string) => `\x1b[1m${s}\x1b[0m`,
  g: (s: string) => `\x1b[32m${s}\x1b[0m`,
  r: (s: string) => `\x1b[31m${s}\x1b[0m`,
  y: (s: string) => `\x1b[33m${s}\x1b[0m`,
  d: (s: string) => `\x1b[2m${s}\x1b[0m`,
  m: (s: string) => `\x1b[35m${s}\x1b[0m`,
};

export const DEPLOYMENTS = path.join(ROOT, "deployments");
export const DEPLOY_FILE = path.join(DEPLOYMENTS, "diana.json");

export interface TxLog {
  label: string;
  hash: string;
  kind: "native" | "evm";
  at: string;
}

export function readDeployment(): Record<string, unknown> & { txs?: TxLog[] } {
  return fs.existsSync(DEPLOY_FILE) ? JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")) : {};
}

export function writeDeployment(patch: Record<string, unknown>) {
  fs.mkdirSync(DEPLOYMENTS, { recursive: true });
  const cur = readDeployment();
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify({ ...cur, ...patch }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}

export function recordTx(label: string, hash: string, kind: "native" | "evm" = "native") {
  const cur = readDeployment();
  const txs = cur.txs ?? [];
  txs.push({ label, hash, kind, at: new Date().toISOString() });
  writeDeployment({ txs });
}

export function printTx(label: string, tx: TxResult | { txhash: string } | string, kind: "native" | "evm" = "native", record = true) {
  const hash = typeof tx === "string" ? tx : tx.txhash;
  console.log(`  ${c.g("✓")} ${label.padEnd(46)} ${c.d(hash)}`);
  console.log(`    ${c.d(explorerTx(hash))}`);
  if (record) recordTx(label, hash, kind);
}

export async function qorBalance(a: VeilAccount) {
  return formatUqorAsQor(await balanceUqor(a.address, CHAIN), 3);
}

export async function register(name: string, a: VeilAccount, withKem = true): Promise<RegistrationResult | undefined> {
  try {
    const r = await ensureRegistered(a, { ...CHAIN, kemIndex: 0, ...(withKem ? {} : {}) });
    if (r.pqTx) printTx(`${name}: register ML-DSA-87 key (proof of possession)`, r.pqTx);
    if (r.kemTx) printTx(`${name}: register ML-KEM-1024 key`, r.kemTx);
    if (!r.pqTx && !r.kemTx) console.log(`  ${c.d(`${name}: keys already on chain`)}`);
    return r;
  } catch (e) {
    console.log(`  ${c.r("✗")} ${name}: ${(e as Error).message}`);
    throw e;
  }
}
