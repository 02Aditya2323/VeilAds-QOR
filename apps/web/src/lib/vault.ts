// Device-encrypted storage. The secret phrase and the interest profile are
// encrypted with an AES-256-GCM key that WebCrypto generates as NON-EXTRACTABLE
// and keeps in IndexedDB: script on this origin can use it but never read it
// out, and the stored blobs are useless on another device. Nothing here is
// ever sent anywhere.

const DB = "veilads-device";
const STORE = "keys";

function idb(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((ok, fail) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => ok(r.result as T | undefined);
    r.onerror = () => fail(r.error);
  });
}

async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await idb();
  return new Promise((ok, fail) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
}

let keyP: Promise<CryptoKey> | undefined;
function deviceKey(): Promise<CryptoKey> {
  keyP ??= (async () => {
    const existing = await idbGet<CryptoKey>("vault-key");
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await idbPut("vault-key", k);
    return k;
  })();
  return keyP;
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function saveVault(name: string, data: unknown): Promise<void> {
  const key = await deviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? { $b: v.toString() } : v)));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(name) }, key, pt));
  const blob = new Uint8Array(iv.length + ct.length);
  blob.set(iv);
  blob.set(ct, iv.length);
  // chunked base64 for large states
  let s = "";
  for (let i = 0; i < blob.length; i += 0x8000) s += String.fromCharCode(...blob.subarray(i, i + 0x8000));
  localStorage.setItem(`veil:${name}`, btoa(s));
}

export async function loadVault<T>(name: string): Promise<T | null> {
  const raw = localStorage.getItem(`veil:${name}`);
  if (!raw) return null;
  try {
    const key = await deviceKey();
    const blob = unb64(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.slice(0, 12), additionalData: new TextEncoder().encode(name) }, key, blob.slice(12));
    return JSON.parse(new TextDecoder().decode(pt), (_k, v) => (v && typeof v === "object" && "$b" in v ? BigInt(v.$b) : v)) as T;
  } catch {
    return null;
  }
}

export function wipeVault(name: string): void {
  localStorage.removeItem(`veil:${name}`);
}

export function vaultBytes(name: string): number {
  return localStorage.getItem(`veil:${name}`)?.length ?? 0;
}

export { b64 as bytesToBase64 };
