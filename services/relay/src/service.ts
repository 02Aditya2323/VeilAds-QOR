// Envelope relay: dumb, content-addressed storage for ciphertext.
//
// It holds QoreSeal envelopes addressed to accounts (standing bids for viewers,
// answer keys for the Oracle, private campaign configs for bidder agents),
// public recipient cards (self-authenticating: senders verify them against the
// chain), public campaign metadata and creative videos. It never holds a key and
// never sees a plaintext bid or profile. What it can learn: envelope sizes and
// recipients — exactly what /v1/inspect shows.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describeEnvelope, toAddresses } from "@veilads/core";
import { DATA_DIR, HttpError, ROOT, RateLimiter, Router, openDb, readBody, readJson, sendFile, type Db } from "@veilads/server";

const MAX_ENVELOPE = 96 * 1024;
const MAX_PER_RECIPIENT = 400;
const MAX_CREATIVE = 30 * 1024 * 1024;

/**
 * A fresh deployment (e.g. a new Render instance) starts with an empty relay.
 * deployments/bootstrap holds the public campaign metadata and the sealed
 * answer keys / configs of the testnet campaigns (ciphertext only, no keys),
 * so the live site shows the same campaigns as the chain. Runs only when empty.
 */
function bootstrap(db: Db, creativesDir: string) {
  const root = path.join(ROOT, "deployments/bootstrap");
  if (!fs.existsSync(path.join(root, "relay.json"))) return;
  if ((db.prepare("SELECT COUNT(*) n FROM blobs").get() as { n: number }).n > 0) return;
  type Seed = {
    blobs: { key: string; body: string; sha256: string; updated_at: number }[];
    envelopes: { recipient: string; slot: string; purpose: string; body: string; size: number; sha256: string; updated_at: number }[];
  };
  const seed = JSON.parse(fs.readFileSync(path.join(root, "relay.json"), "utf8")) as Seed;
  for (const b of seed.blobs) db.prepare("INSERT OR IGNORE INTO blobs (key, body, sha256, updated_at) VALUES (?, ?, ?, ?)").run(b.key, b.body, b.sha256, b.updated_at);
  for (const e of seed.envelopes)
    db.prepare("INSERT OR IGNORE INTO envelopes (recipient, slot, purpose, body, size, sha256, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(e.recipient, e.slot, e.purpose, e.body, e.size, e.sha256, e.updated_at);
  const cdir = path.join(root, "creatives");
  if (fs.existsSync(cdir)) for (const f of fs.readdirSync(cdir)) if (!fs.existsSync(path.join(creativesDir, f))) fs.copyFileSync(path.join(cdir, f), path.join(creativesDir, f));
  console.log(`[relay] bootstrapped ${seed.blobs.length} campaigns, ${seed.envelopes.length} sealed envelopes`);
}

export function relayRouter(prefix = "", db: Db = openDb("relay")): Router {
  db.exec(`
    CREATE TABLE IF NOT EXISTS envelopes (
      recipient TEXT NOT NULL, slot TEXT NOT NULL, purpose TEXT NOT NULL,
      body TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (recipient, slot));
    CREATE INDEX IF NOT EXISTS envelopes_recipient ON envelopes(recipient, updated_at);
    CREATE TABLE IF NOT EXISTS cards (
      address TEXT PRIMARY KEY, card TEXT NOT NULL, kem_sha3 TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, body TEXT NOT NULL, sha256 TEXT NOT NULL, updated_at INTEGER NOT NULL);
  `);
  const creativesDir = path.join(DATA_DIR, "creatives");
  fs.mkdirSync(creativesDir, { recursive: true });
  bootstrap(db, creativesDir);
  const writes = new RateLimiter(600, 600);
  const uploads = new RateLimiter(5, 2);
  const sha = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");
  const norm = (a: string) => {
    try {
      return toAddresses(a).evm.toLowerCase();
    } catch {
      throw new HttpError(400, "bad address");
    }
  };

  const r = new Router(prefix);

  r.get("/v1/health", () => ({ ok: true, service: "relay" }));

  // ---- envelopes (ciphertext only)
  r.put("/v1/envelopes/:recipient/:slot", async (c) => {
    if (!writes.take(c.ip)) throw new HttpError(429, "slow down");
    const recipient = norm(c.params.recipient);
    const slot = c.params.slot;
    if (!/^[a-zA-Z0-9:_-]{1,96}$/.test(slot)) throw new HttpError(400, "bad slot");
    const body = await readJson<{ purpose?: string; envelope?: string }>(c, MAX_ENVELOPE + 4096);
    const purpose = String(body.purpose ?? "");
    const envelope = String(body.envelope ?? "");
    if (!/^[a-z0-9-]{3,40}$/.test(purpose)) throw new HttpError(400, "bad purpose");
    if (!envelope.startsWith("qoreseal:") || envelope.length > MAX_ENVELOPE) throw new HttpError(400, "not a QoreSeal envelope");
    let size: number;
    try {
      size = describeEnvelope(envelope).bytes; // structure check only: the relay cannot open it
    } catch {
      throw new HttpError(400, "malformed envelope");
    }
    const count = (db.prepare("SELECT COUNT(*) n FROM envelopes WHERE recipient = ?").get(recipient) as { n: number }).n;
    const exists = db.prepare("SELECT 1 FROM envelopes WHERE recipient = ? AND slot = ?").get(recipient, slot);
    if (!exists && count >= MAX_PER_RECIPIENT) throw new HttpError(429, "recipient inbox full");
    const digest = sha(envelope);
    db.prepare(
      `INSERT INTO envelopes (recipient, slot, purpose, body, size, sha256, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(recipient, slot) DO UPDATE SET purpose = excluded.purpose, body = excluded.body, size = excluded.size,
       sha256 = excluded.sha256, updated_at = excluded.updated_at`,
    ).run(recipient, slot, purpose, envelope, size, digest, Date.now());
    return { ok: true, sha256: digest, size };
  });

  r.get("/v1/envelopes/:recipient", (c) => {
    const recipient = norm(c.params.recipient);
    const purpose = c.query.get("purpose");
    const since = Number(c.query.get("since") ?? 0);
    const rows = db
      .prepare(
        `SELECT slot, purpose, body, size, sha256, updated_at FROM envelopes WHERE recipient = ? AND updated_at > ?
         ${purpose ? "AND purpose = ?" : ""} ORDER BY updated_at`,
      )
      .all(...([recipient, since, ...(purpose ? [purpose] : [])] as [string, number])) as {
      slot: string;
      purpose: string;
      body: string;
      size: number;
      sha256: string;
      updated_at: number;
    }[];
    return {
      recipient,
      envelopes: rows.map((x) => ({ slot: x.slot, purpose: x.purpose, envelope: x.body, size: x.size, sha256: x.sha256, updatedAt: x.updated_at })),
    };
  });

  r.get("/v1/envelopes/:recipient/:slot", (c) => {
    const row = db.prepare("SELECT slot, purpose, body, size, sha256, updated_at FROM envelopes WHERE recipient = ? AND slot = ?").get(norm(c.params.recipient), c.params.slot) as
      | { slot: string; purpose: string; body: string; size: number; sha256: string; updated_at: number }
      | undefined;
    if (!row) throw new HttpError(404, "no such envelope");
    return { slot: row.slot, purpose: row.purpose, envelope: row.body, size: row.size, sha256: row.sha256, updatedAt: row.updated_at };
  });

  /** Everything the relay knows about an account: fingerprints and sizes, never contents. */
  r.get("/v1/inspect/:recipient", (c) => {
    const rows = db.prepare("SELECT slot, purpose, size, sha256, updated_at FROM envelopes WHERE recipient = ? ORDER BY updated_at").all(norm(c.params.recipient)) as {
      slot: string;
      purpose: string;
      size: number;
      sha256: string;
      updated_at: number;
    }[];
    return { recipient: norm(c.params.recipient), envelopes: rows.map((x) => ({ purpose: x.purpose, size: x.size, sha256: x.sha256, updatedAt: x.updated_at })) };
  });

  // ---- recipient cards (public, self-authenticating)
  r.put("/v1/cards/:address", async (c) => {
    if (!writes.take(c.ip)) throw new HttpError(429, "slow down");
    const address = c.params.address;
    const { card } = await readJson<{ card?: { address?: string; chainId?: string; mlkemKeySha3?: string; version?: unknown } }>(c, 32 * 1024);
    if (!card || card.address !== address || typeof card.mlkemKeySha3 !== "string") throw new HttpError(400, "card does not name this address");
    const key = norm(address);
    db.prepare(
      `INSERT INTO cards (address, card, kem_sha3, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(address) DO UPDATE SET card = excluded.card, kem_sha3 = excluded.kem_sha3, updated_at = excluded.updated_at`,
    ).run(key, JSON.stringify(card), card.mlkemKeySha3, Date.now());
    return { ok: true };
  });

  r.get("/v1/cards/:address", (c) => {
    const row = db.prepare("SELECT card, updated_at FROM cards WHERE address = ?").get(norm(c.params.address)) as { card: string; updated_at: number } | undefined;
    if (!row) throw new HttpError(404, "no card published for this address");
    return { card: JSON.parse(row.card), updatedAt: row.updated_at };
  });

  /** Discovery feed for bidder agents: cards published since `since`. */
  r.get("/v1/cards", (c) => {
    const since = Number(c.query.get("since") ?? 0);
    const rows = db.prepare("SELECT card, updated_at FROM cards WHERE updated_at > ? ORDER BY updated_at LIMIT 500").all(since) as { card: string; updated_at: number }[];
    return { cards: rows.map((x) => ({ card: JSON.parse(x.card), updatedAt: x.updated_at })) };
  });

  // ---- public blobs (campaign metadata: brand, title, creative URL)
  r.put("/v1/public/*", async (c) => {
    if (!writes.take(c.ip)) throw new HttpError(429, "slow down");
    const key = c.params["*"];
    if (!/^[a-zA-Z0-9/_:.-]{1,120}$/.test(key)) throw new HttpError(400, "bad key");
    const body = (await readBody(c.req, 64 * 1024)).toString("utf8");
    JSON.parse(body);
    db.prepare(
      `INSERT INTO blobs (key, body, sha256, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET body = excluded.body, sha256 = excluded.sha256, updated_at = excluded.updated_at`,
    ).run(key, body, sha(body), Date.now());
    return { ok: true };
  });

  r.get("/v1/public", (c) => {
    const prefix = c.query.get("prefix") ?? "";
    const rows = db.prepare("SELECT key, body, updated_at FROM blobs WHERE key LIKE ? ORDER BY key").all(`${prefix}%`) as { key: string; body: string; updated_at: number }[];
    return { items: rows.map((x) => ({ key: x.key, value: JSON.parse(x.body), updatedAt: x.updated_at })) };
  });

  r.get("/v1/public/*", (c) => {
    const row = db.prepare("SELECT body FROM blobs WHERE key = ?").get(c.params["*"]) as { body: string } | undefined;
    if (!row) throw new HttpError(404, "not found");
    return JSON.parse(row.body);
  });

  // ---- creative store (public video files, content addressed)
  r.post("/v1/creatives", async (c) => {
    if (!uploads.take(c.ip)) throw new HttpError(429, "too many uploads, try again in a minute");
    const type = String(c.req.headers["content-type"] ?? "");
    const ext = type.includes("webm") ? ".webm" : type.includes("mp4") || type.includes("quicktime") ? ".mp4" : type.includes("png") ? ".png" : type.includes("jpeg") ? ".jpg" : "";
    if (!ext) throw new HttpError(415, "upload a video/mp4, video/webm or image");
    const buf = await readBody(c.req, MAX_CREATIVE);
    if (buf.length < 1024) throw new HttpError(400, "file too small");
    const name = `${sha(buf).slice(0, 32)}${ext}`;
    fs.writeFileSync(path.join(creativesDir, name), buf);
    return { url: `${prefix}/v1/creatives/${name}`, file: name, bytes: buf.length };
  });

  r.get("/v1/creatives/:file", (c) => {
    if (!/^[a-f0-9]{32}\.(mp4|webm|png|jpg)$/.test(c.params.file)) throw new HttpError(400, "bad file");
    if (!sendFile(c.req, c.res, path.join(creativesDir, c.params.file), "public, max-age=31536000, immutable")) throw new HttpError(404, "no such creative");
    return undefined;
  });

  /** Aggregate view of what the relay holds (for the "prove it" panel). */
  r.get("/v1/stats", () => {
    const e = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(size),0) bytes, COUNT(DISTINCT recipient) recipients FROM envelopes").get() as { n: number; bytes: number; recipients: number };
    const byPurpose = db.prepare("SELECT purpose, COUNT(*) n, COALESCE(AVG(size),0) avg FROM envelopes GROUP BY purpose").all();
    const cards = (db.prepare("SELECT COUNT(*) n FROM cards").get() as { n: number }).n;
    return { envelopes: e.n, bytes: e.bytes, recipients: e.recipients, cards, byPurpose, plaintextBytes: 0 };
  });

  return r;
}
