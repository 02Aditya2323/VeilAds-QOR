// A minimal router over node:http: JSON in/out, CORS, body limits, errors,
// and static files with HTTP Range (so <video> can stream and seek).
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";

export type Params = Record<string, string>;
export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: Params;
  query: URLSearchParams;
  ip: string;
  url: URL;
}
export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

interface Route {
  method: string;
  parts: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];
  constructor(public prefix = "") {}

  on(method: string, pattern: string, handler: Handler): this {
    this.routes.push({ method, parts: split(this.prefix + pattern), handler });
    return this;
  }
  get(p: string, h: Handler) {
    return this.on("GET", p, h);
  }
  post(p: string, h: Handler) {
    return this.on("POST", p, h);
  }
  put(p: string, h: Handler) {
    return this.on("PUT", p, h);
  }

  match(method: string, pathname: string): { handler: Handler; params: Params } | undefined {
    const segs = split(pathname);
    for (const r of this.routes) {
      if (r.method !== method && !(method === "HEAD" && r.method === "GET")) continue;
      const params = matchParts(r.parts, segs);
      if (params) return { handler: r.handler, params };
    }
    return undefined;
  }
}

const split = (p: string) => p.split("/").filter(Boolean);

function matchParts(parts: string[], segs: string[]): Params | undefined {
  const params: Params = {};
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === "*") {
      params["*"] = segs.slice(i).map(decodeURIComponent).join("/");
      return params;
    }
    if (i >= segs.length) return undefined;
    if (p.startsWith(":")) params[p.slice(1)] = decodeURIComponent(segs[i]);
    else if (p !== segs[i]) return undefined;
  }
  return parts.length === segs.length ? params : undefined;
}

export function clientIp(req: IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0];
  return (first || req.socket.remoteAddress || "?").trim();
}

export async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, `body over ${limit} bytes`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function readJson<T = Record<string, unknown>>(ctx: Ctx, limit?: number): Promise<T> {
  const b = await readBody(ctx.req, limit);
  if (!b.length) return {} as T;
  try {
    return JSON.parse(b.toString("utf8")) as T;
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  res.end(json(body));
}

function cors(res: ServerResponse) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type,x-veil-filename");
}

/** Build a request listener for several routers (and an optional fallback). */
export function listener(routers: Router[], fallback?: (req: IncomingMessage, res: ServerResponse) => void) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    cors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://local");
    for (const r of routers) {
      const m = r.match(req.method ?? "GET", url.pathname);
      if (!m) continue;
      const ctx: Ctx = { req, res, params: m.params, query: url.searchParams, ip: clientIp(req), url };
      try {
        const out = await m.handler(ctx);
        if (!res.headersSent && out !== undefined) send(res, 200, out);
        else if (!res.headersSent) send(res, 204, {});
      } catch (e) {
        const he = e instanceof HttpError ? e : undefined;
        if (!he) console.error(`[${req.method} ${url.pathname}]`, e);
        send(res, he?.status ?? 500, { error: (e as Error).message, ...(he?.extra ?? {}) });
      }
      return;
    }
    if (fallback) return fallback(req, res);
    send(res, 404, { error: "not found" });
  };
}

export function serve(name: string, port: number, routers: Router[], fallback?: Parameters<typeof listener>[1]) {
  const server = http.createServer(listener(routers, fallback));
  server.listen(port, () => console.log(`[${name}] listening on http://localhost:${port}`));
  return server;
}

// ------------------------------------------------------------ static

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};

/** Serve a file with Range support. Returns false when it does not exist. */
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string, cache = "public, max-age=3600"): boolean {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return true;
    }
    res.writeHead(206, {
      "content-type": type,
      "content-length": end - start + 1,
      "content-range": `bytes ${start}-${end}/${st.size}`,
      "accept-ranges": "bytes",
      "cache-control": cache,
    });
    if (req.method === "HEAD") res.end();
    else fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(200, { "content-type": type, "content-length": st.size, "accept-ranges": "bytes", "cache-control": cache });
  if (req.method === "HEAD") res.end();
  else fs.createReadStream(file).pipe(res);
  return true;
}

/** Static site with SPA fallback to index.html. */
export function staticSite(dir: string) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://local");
    const safe = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    const file = path.join(dir, safe);
    if (file.startsWith(dir) && sendFile(req, res, file, safe.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache")) return;
    if (!sendFile(req, res, path.join(dir, "index.html"), "no-cache")) send(res, 404, { error: "not found" });
  };
}
