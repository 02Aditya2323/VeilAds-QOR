// Spike #1/#2: QoreSeal + ML-DSA-87 inside a real browser (Chromium), from the
// production Vite bundle. Usage: npx tsx scripts/dev/spike-browser.ts
import { spawn } from "node:child_process";
import path from "node:path";
import { launch } from "./browser.ts";

const web = path.resolve(import.meta.dirname, "../../apps/web");
const preview = spawn("npx", ["vite", "preview", "--port", "4179", "--strictPort"], { cwd: web, stdio: "ignore" });
try {
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await launch();
  const page = await browser.newPage();
  await page.goto("http://localhost:4179/spike.html");
  await page.waitForFunction(() => (window as unknown as { __spike?: unknown }).__spike, null, { timeout: 60_000 });
  const result = await page.evaluate(() => (window as unknown as { __spike: unknown }).__spike);
  console.log(JSON.stringify({ userAgent: await page.evaluate(() => navigator.userAgent), ...(result as object) }, null, 2));
  await browser.close();
} finally {
  preview.kill();
}
