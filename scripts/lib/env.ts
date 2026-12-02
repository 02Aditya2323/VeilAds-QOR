// Tiny .env reader/writer for the scripts and services (no dependency).
// Values are never printed by these helpers.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ENV_FILE = path.join(ROOT, ".env");

export function parseEnv(text: string): Record<string, string> {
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

export function readEnv(): Record<string, string> {
  return fs.existsSync(ENV_FILE) ? parseEnv(fs.readFileSync(ENV_FILE, "utf8")) : {};
}

/** Load .env into process.env without overriding variables already set. */
export function loadEnv(): Record<string, string> {
  const env = readEnv();
  for (const [k, v] of Object.entries(env)) if (v !== "" && process.env[k] === undefined) process.env[k] = v;
  return env;
}

/** Set (or add) keys in .env, keeping comments and order. */
export function updateEnv(values: Record<string, string>): void {
  let text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${/\s/.test(v) ? `"${v}"` : v}`;
    const re = new RegExp(`^\\s*${k}\\s*=.*$`, "m");
    text = re.test(text) ? text.replace(re, line) : `${text.replace(/\n*$/, "\n")}${line}\n`;
  }
  fs.writeFileSync(ENV_FILE, text, { mode: 0o600 });
}

export function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set in .env (run: npm run init-env)`);
  return v;
}
