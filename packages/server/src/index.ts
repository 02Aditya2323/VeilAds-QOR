// Shared plumbing for the VeilAds services: env + role accounts, SQLite,
// rate limits, and the HTTP kit.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { accountFromMnemonic, NETWORK, type Hex, type VeilAccount } from "@veilads/core";

export * from "./http.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DATA_DIR = process.env.VEIL_DATA_DIR ?? path.join(ROOT, ".data");

// --------------------------------------------------------------- env

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

let loaded = false;
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  const f = path.join(ROOT, ".env");
  if (!fs.existsSync(f)) return;
  // Empty values are skipped: an empty value would shadow a default.
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(f, "utf8")))) if (v !== "" && process.env[k] === undefined) process.env[k] = v;
}

export function env(name: string, fallback?: string): string {
  loadEnv();
  const v = process.env[name]?.trim();
  if (v) return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`${name} is not set (run npm run init-env, then npm run setup:chain)`);
}

export function envInt(name: string, fallback: number): number {
  const v = Number(env(name, String(fallback)));
  return Number.isFinite(v) ? v : fallback;
}

export function chainOpts() {
  return {
    rest: env("QORE_REST", NETWORK.rest),
    chainId: env("QORE_CHAIN_ID", NETWORK.chainId),
    evmRpc: env("QORE_EVM_RPC", NETWORK.evmRpc),
  };
}

export type Role = "TREASURY" | "ORACLE" | "RELAYER" | "ADVERTISERS" | "AGENTS" | "BOTFARM";

export function roleAccount(role: Role, index = 0): VeilAccount {
  return accountFromMnemonic(env(`${role}_MNEMONIC`), index);
}

export function marketAddress(): Hex {
  const a = env("VEIL_MARKET_ADDRESS", "");
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error("VEIL_MARKET_ADDRESS is not set: run npm run deploy");
  return a as Hex;
}

/** Ports and the public URLs of the services, overridable for a deployment. */
export function servicePorts() {
  return {
    relay: envInt("RELAY_PORT", 8787),
    oracle: envInt("ORACLE_PORT", 8788),
    relayer: envInt("RELAYER_PORT", 8789),
    bidder: envInt("BIDDER_PORT", 8790),
  };
}

export function serviceUrls() {
  const p = servicePorts();
  return {
    relay: env("RELAY_URL", `http://localhost:${p.relay}`),
    oracle: env("ORACLE_URL", `http://localhost:${p.oracle}`),
    relayer: env("RELAYER_URL", `http://localhost:${p.relayer}`),
    bidder: env("BIDDER_URL", `http://localhost:${p.bidder}`),
  };
}

// ------------------------------------------------------------- SQLite

export function openDb(name: string): DatabaseSync {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, `${name}.sqlite`));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  return db;
}

export type Db = DatabaseSync;

// --------------------------------------------------------- rate limits

/** Token bucket per key: `capacity` requests, refilled at `perMinute`. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private capacity: number,
    private perMinute: number,
  ) {}
  take(key: string, cost = 1): boolean {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 60_000) * this.perMinute);
    b.at = now;
    if (b.tokens < cost) {
      this.buckets.set(key, b);
      return false;
    }
    b.tokens -= cost;
    this.buckets.set(key, b);
    return true;
  }
}

export const log = (svc: string) => (...a: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}] [${svc}]`, ...a);

export async function postJson<T>(url: string, body: unknown, timeoutMs = 120_000): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export async function getJsonUrl<T>(url: string, timeoutMs = 20_000): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
