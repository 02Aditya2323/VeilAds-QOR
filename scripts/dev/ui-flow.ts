// Drives the real viewer UI: vault -> registration -> watch -> answer -> wallet -> vault.
// npx tsx scripts/dev/ui-flow.ts [baseUrl] [outDir]
import fs from "node:fs";
import { launch } from "./browser.ts";
const base = process.argv[2] ?? "http://localhost:5173";
const out = process.argv[3] ?? "docs/screens";
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errs: string[] = [];
page.on("pageerror", (e) => errs.push(e.message));
page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const t0 = Date.now();
const log = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
await page.goto(base + "/app?judge=1");
await page.getByText("Create my private vault").click();
log("vault created");
for (const yes of [true, false, true, true, false, true]) {
  await page.getByLabel(yes ? "Yes" : "No").click();
  await page.waitForTimeout(350);
}
await page.screenshot({ path: `${out}/1-swipe.png` });
await page.getByText("Skip").click();
await page.getByRole("button", { name: /Start watching/ }).waitFor({ timeout: 120_000 });
await page.waitForFunction(() => !(document.querySelector("button.btn-primary") as HTMLButtonElement)?.disabled, null, { timeout: 120_000 });
log("registered");
await page.screenshot({ path: `${out}/2-vault-ready.png` });
await page.getByRole("button", { name: /Start watching/ }).click();
await page.locator("video").first().waitFor({ timeout: 90_000 });
log("first ad on screen");
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/3-feed.png` });
const q = page.getByText(/Quick question from/);
const verified = page.getByText(/Verified ·/);
await Promise.race([q.waitFor({ timeout: 40_000 }), verified.waitFor({ timeout: 40_000 })]);
if (await q.isVisible()) {
  await page.screenshot({ path: `${out}/4-question.png` });
  await page.locator("div.glass button.rounded-2xl").first().click();
  await page.getByText(/mQOR/).last().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/5-answer.png` });
  log("answered");
}
await page.waitForTimeout(16000);
await page.screenshot({ path: `${out}/6-next.png` });
await page.getByRole("button", { name: "What Veil knows" }).click();
await page.waitForTimeout(800);
await page.getByText("Prove it").click();
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/7-what-veil-knows.png`, fullPage: false });
await page.getByRole("button", { name: "Wallet" }).click();
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/8-wallet.png` });
// Cash out once the holding period has passed (judge path: < 2 minutes).
const cash = page.getByRole("button", { name: /Cash out .*mQOR/ });
await cash.waitFor({ timeout: 120_000 });
log("unlocked");
await cash.click();
await page.getByText(/Sent .* mQOR to your account/).waitFor({ timeout: 90_000 });
log("cashed out");
await page.screenshot({ path: `${out}/9-cashed-out.png` });
log("done");
console.log(JSON.stringify({ errors: errs.slice(0, 10) }, null, 2));
await browser.close();
