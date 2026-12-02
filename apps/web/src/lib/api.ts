// Service endpoints and a network log of every request this device makes,
// so the "prove it" panel can show exactly what left the device (and that the
// profile never did).
import { NETWORK } from "@veilads/core";

const base = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";
export const API = {
  relay: `${base}/api/relay`,
  oracle: `${base}/api/oracle`,
  relayer: `${base}/api/relayer`,
  bidder: `${base}/api/bidder`,
};

export const CHAIN = {
  rest: (import.meta.env.VITE_QORE_REST as string | undefined) ?? NETWORK.rest,
  evmRpc: (import.meta.env.VITE_QORE_EVM_RPC as string | undefined) ?? NETWORK.evmRpc,
  chainId: NETWORK.chainId,
};

export interface NetEntry {
  at: number;
  method: string;
  host: string;
  path: string;
  bytesOut: number;
  status: number;
  what: string;
}

const log: NetEntry[] = [];
const subs = new Set<() => void>();
// Running totals survive the log's 120-entry trim (polling would push them out).
const totals = { receipts: 0 };
export const netlog = {
  entries: () => log,
  totals: () => totals,
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
};

function describe(url: URL, method: string): string {
  const p = url.pathname;
  if (p.includes("/v1/envelopes") && method === "GET") return "fetch my sealed offers (ciphertext)";
  if (p.includes("/v1/receipts")) return "sealed, signed view receipt to the Oracle";
  if (p.includes("/v1/cards")) return method === "PUT" ? "publish my public recipient card" : "read a recipient card";
  if (p.includes("/v1/onboard")) return "ask the relayer to sponsor my registration fees";
  if (p.includes("/v1/claim")) return "signed cash-out request";
  if (p.includes("/cosmos/tx/v1beta1/txs") && method === "POST") return "broadcast my signed transaction";
  if (p.includes("/cosmos/tx/v1beta1/simulate")) return "simulate my transaction";
  if (p.includes("/qorechain/pqc")) return "read public keys on chain";
  if (url.host.includes("evm")) return "read contract state (public)";
  return "request";
}

/** fetch() that records method, destination and size: never bodies. */
export async function tracked(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input, location.origin);
  const method = (init?.method ?? "GET").toUpperCase();
  const bytesOut = typeof init?.body === "string" ? new Blob([init.body]).size : init?.body instanceof Blob ? init.body.size : 0;
  const res = await fetch(input, init);
  if (method === "POST" && url.pathname.endsWith("/v1/receipts")) totals.receipts++;
  log.unshift({ at: Date.now(), method, host: url.host === location.host ? "veilads services" : url.host, path: url.pathname, bytesOut, status: res.status, what: describe(url, method) });
  if (log.length > 120) log.length = 120;
  for (const f of subs) f();
  return res;
}

// Route the core library's chain calls (REST + JSON-RPC) through the log too.
const origFetch = window.fetch.bind(window);
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (u.startsWith("http") && !u.startsWith(location.origin)) {
    const url = new URL(u);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    const bytesOut = typeof init?.body === "string" ? init.body.length : 0;
    return origFetch(input, init).then((res) => {
      if (method === "POST" && url.pathname.endsWith("/v1/receipts")) totals.receipts++;
  log.unshift({ at: Date.now(), method, host: url.host, path: url.pathname, bytesOut, status: res.status, what: describe(url, method) });
      if (log.length > 120) log.length = 120;
      for (const f of subs) f();
      return res;
    });
  }
  return origFetch(input, init);
}) as typeof fetch;

export async function getJson<T>(url: string): Promise<T> {
  const r = await tracked(url);
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export async function postJson<T>(url: string, body: unknown, method = "POST"): Promise<T> {
  const r = await tracked(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export interface NetworkInfo {
  oracle: `0x${string}`;
  oracleBech32: string;
  market: `0x${string}`;
  reserve: string;
  batchIntervalMs: number;
}

let infoP: Promise<NetworkInfo> | undefined;
export function networkInfo(): Promise<NetworkInfo> {
  infoP ??= getJson<NetworkInfo>(`${API.oracle}/v1/info`).catch((e) => {
    infoP = undefined;
    throw e;
  });
  return infoP;
}

export const explorer = (hash: string) => `${NETWORK.explorerTx}${hash}?network=testnet`;
