// Fresh viewer, likes fitness + travel, then lists the ads the feed serves.
// npx tsx scripts/dev/feed-check.ts [baseUrl]
import { launch } from "./browser.ts";
const base = process.argv[2] ?? "http://localhost:5173";
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errs: string[] = [];
page.on("pageerror", (e) => errs.push(e.message));
const t0 = Date.now();
const log = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
await page.goto(base + "/app?judge=1");
await page.getByText("Create my private vault").click();
// deck: gaming fitness travel food fashion tech ...
for (const yes of [false, true, true, false, true, false]) {
  await page.getByLabel(yes ? "Yes" : "No").click();
  await page.waitForTimeout(350);
}
await page.getByText("Skip").click();
await page.waitForFunction(() => /Start watching/.test(document.body.innerText) && !(document.querySelector("button.btn-primary") as HTMLButtonElement)?.disabled, null, { timeout: 150_000 });
log("registered");
await page.getByRole("button", { name: /Start watching/ }).click();
const seen: string[] = [];
const BRANDS = /^(Velocity|Stride|Forge Gym|Skyline Air|Courtside|Greenloop|Nomad|Pulse Audio|BrewLab|PixelForge)/;
const until = Date.now() + Number(process.env.FEED_SECONDS ?? 240) * 1000;
let shot = 0;
while (Date.now() < until && seen.length < Number(process.env.FEED_ADS ?? 8)) {
  const src = await page.evaluate(() => Array.from(document.querySelectorAll("video")).find((x) => !x.paused && x.getBoundingClientRect().top >= -10 && x.getBoundingClientRect().top < 200)?.currentSrc ?? "");
  const name = src.split("/").pop()!;
  if (name && name !== seen[seen.length - 1]) {
    seen.push(name);
    log(`ad ${seen.length}: ${name}`);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `/private/tmp/claude-501/-Users-aditya4-Desktop-Veilads-V2/a5736174-2521-49d9-8fc0-835007755053/scratchpad/feed${shot++}.png` });
  }
  const answered = await page.evaluate(() => {
    const tags = Array.from(document.querySelectorAll("*")).filter((e) => e.childElementCount === 0 && /^Quick question from/.test(e.textContent ?? "") || (e.children.length <= 1 && /Quick question from/.test(e.textContent ?? "") && (e.textContent ?? "").length < 60));
    for (const t of tags) {
      const r = t.getBoundingClientRect();
      if (r.top < 0 || r.top > innerHeight || r.width === 0) continue;
      let card: Element | null = t;
      for (let k = 0; k < 6 && card; k++) {
        const btn = Array.from(card.querySelectorAll("button")).find((b) => !b.disabled && b.getBoundingClientRect().top > r.top && b.className.includes("rounded-2xl"));
        if (btn) {
          btn.click();
          return btn.textContent;
        }
        card = card.parentElement;
      }
    }
    return null;
  });
  if (answered) {
    log(`  answered "${answered}"`);
    await page.waitForTimeout(1500);
  }
  const tapped = await page.evaluate(() => {
    const h = Array.from(document.querySelectorAll("h3")).find((e) => /Tap the brand/.test(e.textContent ?? "") && e.getBoundingClientRect().top > 0 && e.getBoundingClientRect().top < innerHeight);
    const btn = h?.parentElement?.querySelector("button.h-24") as HTMLButtonElement | undefined;
    if (!btn || btn.closest("div")?.querySelector("svg.lucide-check")) return null;
    btn.click();
    return btn.textContent;
  });
  if (tapped) {
    log(`  recall card: tapped ${tapped.slice(1, 14)}`);
    await page.waitForTimeout(3000);
  }
  await page.waitForTimeout(1000);
}
console.log(JSON.stringify({ seen, errors: errs.slice(0, 5) }));
await browser.close();
