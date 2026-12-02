// Records the demo video's live takes against the real app on qorechain-diana.
// npx tsx scripts/dev/record-demo.ts <take> [outDir]
//   take: main (viewer, advertiser, then the new ad in the viewer's feed) | explorer | judge
// Each take writes <outDir>/<take>.mp4 (1920x1080, 30 fps) and <take>.events.json
// (seconds from the start of that clip). Nothing is staged: every tx is real.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { BrowserContext, CDPSession, Locator, Page } from "playwright-core";
import { CREATIVES, STUDIO_DEMO } from "../../creatives/specs.ts";
import { launch } from "./browser.ts";

const BASE = process.env.BASE ?? "http://localhost:5173";
const take = process.argv[2] ?? "viewer";
const OUT = path.resolve(process.argv[3] ?? path.join(process.env.HOME!, "Desktop/video-studio/work/veilads"));
const STATE = path.join(OUT, "state.json");
fs.mkdirSync(OUT, { recursive: true });
const state: Record<string, unknown> = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const saveState = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

// question text -> correct option text
const ANSWERS = new Map<string, string>();
for (const c of [...CREATIVES, ...STUDIO_DEMO]) for (const q of c.questions) ANSWERS.set(q.q, q.options[q.correct]);
const BRANDS = [...CREATIVES, ...STUDIO_DEMO].map((c) => c.brand);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ recorder
class Recorder {
  private cdp!: CDPSession;
  private frames: { file: string; ts: number }[] = [];
  private dir: string;
  private t0 = 0;
  private writes: Promise<void>[] = [];
  private stopped = false;
  events: { t: number; name: string; data?: unknown }[] = [];
  constructor(private page: Page, private name: string) {
    this.dir = path.join(OUT, `${name}-frames`);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
  }
  async start() {
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", (f) => {
      if (this.stopped) return;
      const file = path.join(this.dir, `${String(this.frames.length).padStart(6, "0")}.jpg`);
      this.frames.push({ file, ts: f.metadata.timestamp ?? Date.now() / 1000 });
      this.writes.push(fs.promises.writeFile(file, Buffer.from(f.data, "base64")));
      void this.cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
    });
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    this.t0 = Date.now() / 1000;
    this.mark("start");
  }
  /** Seconds since the first captured frame (falls back to wall clock). */
  now() {
    return Date.now() / 1000 - (this.frames[0]?.ts ?? this.t0) + (this.frames[0] ? 0 : 0);
  }
  mark(name: string, data?: unknown) {
    const t = Math.max(0, Date.now() / 1000 - (this.frames[0]?.ts ?? this.t0));
    this.events.push({ t: Math.round(t * 100) / 100, name, data });
    console.log(`  [${this.name} ${t.toFixed(1)}s] ${name}${data ? " " + JSON.stringify(data) : ""}`);
  }
  async stop() {
    this.mark("end");
    this.stopped = true;
    await this.cdp.send("Page.stopScreencast").catch(() => undefined);
    await Promise.all(this.writes);
    const f0 = this.frames[0].ts;
    // Concat list with real per-frame durations -> constant 30 fps.
    const lines: string[] = [];
    this.frames.forEach((f, i) => {
      const next = this.frames[i + 1]?.ts ?? f.ts + 1 / 30;
      lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, next - f.ts).toFixed(4)}`);
    });
    lines.push(`file '${this.frames[this.frames.length - 1].file}'`);
    const list = path.join(this.dir, "list.txt");
    fs.writeFileSync(list, lines.join("\n"));
    const mp4 = path.join(OUT, `${this.name}.mp4`);
    const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-movflags", "+faststart", mp4]);
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
    // Event times are relative to the first frame.
    this.events = this.events.map((e) => ({ ...e, t: Math.max(0, Math.round((e.t + (this.t0 - f0)) * 100) / 100) }));
    fs.writeFileSync(path.join(OUT, `${this.name}.events.json`), JSON.stringify(this.events, null, 2));
    fs.rmSync(this.dir, { recursive: true, force: true });
    console.log(`  wrote ${mp4} (${(this.frames.length / (this.frames[this.frames.length - 1].ts - f0)).toFixed(1)} fps source, ${(this.frames[this.frames.length - 1].ts - f0).toFixed(1)} s)`);
  }
}

// ------------------------------------------------- human-looking input
const CURSOR = `
(() => {
  if (window.__cursor) return; window.__cursor = 1;
  const add = () => {
    const c = document.createElement('div');
    c.id = '__cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:transform 0.02s linear';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.3L9 20z" fill="white" stroke="black" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;right:0;bottom:0;width:6px;height:6px;z-index:2147483646;pointer-events:none;opacity:0.03;background:#000';
    document.documentElement.appendChild(tick);
    let k = 0; const loop = () => { tick.style.background = (k++ % 2) ? '#010101' : '#000'; requestAnimationFrame(loop); }; loop();
    addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border-radius:50%;border:2px solid rgba(167,139,250,0.9);width:12px;height:12px;left:' + (e.clientX - 6) + 'px;top:' + (e.clientY - 6) + 'px;transition:all 0.45s ease-out;opacity:1';
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.width = '44px'; r.style.height = '44px'; r.style.left = (e.clientX - 22) + 'px'; r.style.top = (e.clientY - 22) + 'px'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 600);
    }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', add); else add();
})();`;

const mouse = { x: 720, y: 405 };
async function glide(page: Page, x: number, y: number, ms = 650) {
  const steps = Math.max(8, Math.round(ms / 16));
  const sx = mouse.x, sy = mouse.y;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    await page.mouse.move(sx + (x - sx) * e, sy + (y - sy) * e);
    await sleep(ms / steps);
  }
  mouse.x = x;
  mouse.y = y;
}
async function click(page: Page, target: Locator, pause = 250) {
  await target.waitFor({ state: "visible", timeout: 60_000 });
  await target.scrollIntoViewIfNeeded().catch(() => undefined);
  const b = (await target.boundingBox())!;
  await glide(page, b.x + b.width / 2 + (Math.random() - 0.5) * Math.min(20, b.width / 4), b.y + b.height / 2);
  await sleep(pause);
  await page.mouse.down();
  await sleep(70);
  await page.mouse.up();
}
async function type(page: Page, target: Locator, text: string) {
  await click(page, target, 150);
  await page.keyboard.press("Meta+A");
  await page.keyboard.press("Backspace");
  for (const ch of text) {
    await page.keyboard.type(ch);
    await sleep(28 + Math.random() * 45);
  }
}

async function newPage(ctx: BrowserContext) {
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  return page;
}
const CTX = { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3 };

// ------------------------------------------------------------- viewer
async function activeAd(page: Page) {
  return page.evaluate(() => {
    const v = Array.from(document.querySelectorAll("video")).find((x) => !x.paused && x.getBoundingClientRect().top > -20 && x.getBoundingClientRect().top < 200);
    if (!v) return null;
    const reel = v.closest(".reel");
    const brand = reel?.querySelector("span.text-lg, .font-bold")?.textContent ?? "";
    return { src: v.currentSrc.split("/").pop(), brand, t: v.currentTime, d: v.duration };
  });
}
async function onScreen(page: Page, text: RegExp) {
  return page.evaluate((src) => {
    const re = new RegExp(src);
    return Array.from(document.querySelectorAll("h3, h2, div, span")).some((e) => e.childElementCount === 0 && re.test(e.textContent ?? "") && e.getBoundingClientRect().top > 0 && e.getBoundingClientRect().top < innerHeight && e.getBoundingClientRect().width > 0);
  }, text.source);
}

async function watchReels(page: Page, rec: Recorder, count: number, opts: { untilBrand?: string } = {}) {
  const seen: string[] = [];
  let lastSrc = "";
  const deadline = Date.now() + 6 * 60_000;
  let recallDone = false;
  while (Date.now() < deadline) {
    const ad = await activeAd(page);
    if (ad && ad.src && ad.src !== lastSrc) {
      lastSrc = ad.src;
      const brand = (await page.evaluate(() => {
        const v = Array.from(document.querySelectorAll("video")).find((x) => !x.paused && x.getBoundingClientRect().top > -20 && x.getBoundingClientRect().top < 200);
        const reel = v?.closest(".reel");
        return Array.from(reel?.querySelectorAll("*") ?? []).map((e) => (e.childElementCount === 0 ? e.textContent ?? "" : "")).find((t) => /^[A-Z][\w' ]{2,20}$/.test(t) && t !== "Sponsored · sealed offer") ?? "";
      })) || ad.src;
      seen.push(brand);
      rec.mark("ad_start", { brand, src: ad.src });
      if (opts.untilBrand && brand.includes(opts.untilBrand)) return seen;
    }
    // Attention question on screen: read it, think, answer correctly.
    const q = await page.evaluate(() => {
      const tag = Array.from(document.querySelectorAll("*")).find((e) => e.childElementCount <= 1 && /^\s*Quick question from/.test(e.textContent ?? "") && e.getBoundingClientRect().top > 0 && e.getBoundingClientRect().top < innerHeight);
      if (!tag) return null;
      let card: Element | null = tag;
      for (let k = 0; k < 6 && card; k++) {
        const h = card.querySelector("h3, h4, .text-2xl, .text-xl");
        const btns = Array.from(card.querySelectorAll("button")).filter((b) => b.className.includes("rounded-2xl"));
        if (h && btns.length >= 2) return { q: h.textContent ?? "", options: btns.map((b) => b.textContent ?? ""), enabled: btns.some((b) => !b.disabled) };
        card = card.parentElement;
      }
      return null;
    });
    if (q && q.enabled) {
      rec.mark("question", { q: q.q });
      await sleep(1600);
      const want = ANSWERS.get(q.q) ?? q.options[0];
      await click(page, page.getByRole("button", { name: want, exact: true }).filter({ visible: true }).first(), 350);
      rec.mark("answered", { answer: want, correct: ANSWERS.has(q.q) });
      await sleep(2500);
      rec.mark("earned");
    }
    if (!recallDone && (await onScreen(page, /Tap the brand you just watched/))) {
      rec.mark("recall");
      await sleep(2200);
      const opts2 = await page.locator("button.h-24").allTextContents();
      const pickIdx = Math.max(0, opts2.findIndex((t) => seen.some((b) => b && t.startsWith(b[0]) && t.includes(b))));
      await click(page, page.locator("button.h-24").nth(pickIdx), 300);
      rec.mark("recall_answered");
      recallDone = true;
      await sleep(2500);
    }
    if (!opts.untilBrand && seen.length >= count && !(await activeAd(page))) return seen;
    if (!opts.untilBrand && seen.length > count) return seen;
    await sleep(400);
  }
  return seen;
}

async function viewerTake(browser: Awaited<ReturnType<typeof launch>>) {
  const ctx = await browser.newContext(CTX);
  const page = await newPage(ctx);
  await page.goto(BASE + "/app?judge=1");
  await page.getByText("Create my private vault").waitFor();
  await sleep(800);
  const rec = new Recorder(page, "viewer");
  await rec.start();
  await sleep(3000);
  rec.mark("welcome");
  await click(page, page.getByText("Create my private vault"));
  rec.mark("vault_created");
  await sleep(1800);
  // deck: gaming fitness travel food fashion tech ...
  const choices = [false, true, true, true, false];
  for (const yes of choices) {
    await click(page, page.getByLabel(yes ? "Yes" : "No"), 200);
    await sleep(900);
  }
  rec.mark("interests_done");
  await click(page, page.getByText("Skip"));
  await page.waitForFunction(() => /Start watching/.test(document.body.innerText) && !(document.querySelector("button.btn-primary") as HTMLButtonElement)?.disabled, null, { timeout: 180_000 });
  rec.mark("registered");
  const pq = await page.locator("a[href*='explore.qore.network/tx/']").first().getAttribute("href").catch(() => null);
  state.registerTx = pq;
  await sleep(2500);
  await click(page, page.getByRole("button", { name: /Start watching/ }));
  rec.mark("feed");
  const seen = await watchReels(page, rec, 3);
  state.viewerSeen = seen;
  await sleep(2000);
  // Batches on the side panel.
  state.batchTxs = await page.locator("aside a[href*='/tx/']").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)).catch(() => []);
  rec.mark("wallet_open");
  await click(page, page.getByRole("button", { name: "Wallet" }));
  const cash = page.getByRole("button", { name: /Cash out .*mQOR/ });
  await cash.waitFor({ timeout: 150_000 });
  rec.mark("unlocked");
  await sleep(2500);
  await click(page, cash);
  rec.mark("cashout_clicked");
  await page.getByText(/Sent .* mQOR to your account/).waitFor({ timeout: 120_000 });
  rec.mark("cashed_out");
  state.claimTx = await page.locator("a[href*='/tx/']").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)).catch(() => []);
  await sleep(4000);
  await click(page, page.getByRole("button", { name: "What Veil knows" }));
  rec.mark("privacy");
  await sleep(5000);
  await rec.stop();
  saveState();
  return page;
}

// --------------------------------------------------------- advertiser
async function advertiserTake(browser: Awaited<ReturnType<typeof launch>>) {
  const spec = STUDIO_DEMO[0];
  const ctx = await browser.newContext(CTX);
  const page = await newPage(ctx);
  await page.goto(BASE + "/studio");
  await page.getByRole("link", { name: /New campaign/ }).waitFor();
  await sleep(1500);
  const rec = new Recorder(page, "advertiser");
  await rec.start();
  rec.mark("studio_home");
  await sleep(3500);
  await click(page, page.getByRole("link", { name: /New campaign/ }));
  await page.getByText("Set up your advertiser account").waitFor({ timeout: 30_000 });
  rec.mark("gate");
  await sleep(1200);
  await type(page, page.getByPlaceholder("Brand name"), spec.brand);
  await click(page, page.getByRole("button", { name: /Use a sample advertiser/ }));
  rec.mark("adv_registering");
  await page.getByText(/Upload a short video/).waitFor({ timeout: 180_000 });
  rec.mark("wizard");
  await sleep(2000);
  await page.locator("input[type=file]").setInputFiles(path.join(OUT, "stackd-ad.mp4"));
  rec.mark("uploaded");
  await page.locator("aside video").waitFor({ timeout: 60_000 });
  await sleep(1500);
  await type(page, page.getByPlaceholder("Run lighter. Run longer."), spec.title);
  const fields = page.locator("label", { hasText: "Button" }).locator("input");
  await type(page, fields, spec.cta);
  await page.locator("input[type=color]").evaluate((el, v) => {
    const i = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(i, v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  }, spec.color);
  await sleep(1500);
  await click(page, page.getByRole("button", { name: "Next" }));
  rec.mark("audience");
  await type(page, page.locator("textarea"), spec.description);
  await sleep(500);
  for (const [label, taps] of [["Food", 3], ["Movies", 1], ["Gaming", 1]] as const) {
    for (let k = 0; k < taps; k++) {
      await click(page, page.getByRole("button", { name: new RegExp(label) }).first(), 120);
      await sleep(350);
    }
  }
  await sleep(1500);
  await click(page, page.getByRole("button", { name: "Next" }));
  rec.mark("budget");
  await type(page, page.getByLabel("Total escrow (QOR)"), String(spec.escrowQor));
  await type(page, page.getByLabel("Daily budget (QOR)"), String(spec.dailyQor));
  await type(page, page.getByLabel(/Max price per verified view/), String(spec.maxPriceMqor));
  await sleep(1800);
  await click(page, page.getByRole("button", { name: "Next" }));
  rec.mark("attention");
  const q = spec.questions[0];
  await type(page, page.getByPlaceholder("What colour were the shoes?"), q.q);
  for (let i = 0; i < q.options.length; i++) {
    if (i >= 3) await click(page, page.getByText("+ option"), 120);
    await type(page, page.getByPlaceholder(`Option ${i + 1}`), q.options[i]);
  }
  await click(page, page.getByTitle("correct answer").nth(q.correct));
  await sleep(1800);
  await click(page, page.getByRole("button", { name: "Next" }));
  rec.mark("review");
  await sleep(3500);
  await click(page, page.getByRole("button", { name: /Fund and launch/ }));
  rec.mark("launching");
  await page.waitForURL(/\/studio\/c\/\d+/, { timeout: 240_000 });
  const id = Number(page.url().split("/").pop());
  rec.mark("dashboard", { id });
  state.campaignId = id;
  state.launchTxs = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /txs|tx\//.test(n))).catch(() => []);
  await sleep(6000);
  await rec.stop();
  saveState();
}

// launch log txs are captured from the network panel of the wizard; read
// them back from the deployment-independent relayer/explorer later.

// ------------------------------------------- the new ad reaches the feed
async function freshFoodViewer(browser: Awaited<ReturnType<typeof launch>>) {
  const ctx = await browser.newContext(CTX);
  const page = await newPage(ctx);
  await page.goto(BASE + "/app?judge=1");
  await page.getByText("Create my private vault").click();
  for (const yes of [false, false, false, true, false, false]) {
    await page.getByLabel(yes ? "Yes" : "No").click();
    await sleep(350);
  }
  await page.getByText("Skip").click();
  await page.waitForFunction(() => /Start watching/.test(document.body.innerText) && !(document.querySelector("button.btn-primary") as HTMLButtonElement)?.disabled, null, { timeout: 180_000 });
  // Let the agent's next round seal the new campaign to this viewer.
  await page.waitForFunction(() => /Start watching · (\d+)/.test(document.body.innerText), null, { timeout: 60_000 }).catch(() => undefined);
  await sleep(8000);
  return page;
}

async function feedTake(page: Page) {
  await page.bringToFront();
  const rec = new Recorder(page, "feed");
  await rec.start();
  await sleep(1500);
  const start = page.getByRole("button", { name: /Start watching/ });
  if (await start.isVisible().catch(() => false)) await click(page, start);
  else await click(page, page.getByRole("button", { name: "Watch" }));
  // Scroll the feed like a person until the Stack'd reel arrives.
  const until = Date.now() + 150_000;
  while (Date.now() < until) {
    const found = await page.evaluate(() => Array.from(document.querySelectorAll(".reel")).some((r) => /Stack'd/.test(r.textContent ?? "") && Math.abs(r.getBoundingClientRect().top) < 80));
    if (found) break;
    await sleep(3500);
    await glide(page, 760, 520, 400);
    await page.mouse.wheel(0, 820);
    rec.mark("scroll");
  }
  rec.mark("stackd_on_screen");
  await sleep(11_000);
  await rec.stop();
}

// ----------------------------------------------- explorer + judge inserts
async function explorerTake() {
  const txs = (process.env.TXS ?? "").split(",").filter(Boolean);
  const browser = await launch();
  const ctx = await browser.newContext(CTX);
  const page = await newPage(ctx);
  for (const [i, tx] of txs.entries()) {
    await page.goto(`https://explore.qore.network/tx/${tx}?network=testnet`, { waitUntil: "networkidle" }).catch(() => undefined);
    await sleep(2500);
    const rec = new Recorder(page, `explorer-${i}`);
    await rec.start();
    await sleep(1000);
    await glide(page, 700, 420, 900);
    await sleep(3500);
    await rec.stop();
  }
  await browser.close();
}

async function judgeTake() {
  const browser = await launch();
  const ctx = await browser.newContext(CTX);
  const page = await newPage(ctx);
  await page.goto(BASE + "/judge");
  await sleep(4000);
  const rec = new Recorder(page, "judge");
  await rec.start();
  await sleep(1500);
  for (let k = 0; k < 6; k++) {
    await page.mouse.wheel(0, 220);
    await sleep(700);
  }
  await sleep(2500);
  await rec.stop();
  await browser.close();
}

console.log(`take: ${take} -> ${OUT}`);
if (take === "advertiser") {
  const browser = await launch();
  await advertiserTake(browser);
  await browser.close();
} else if (take === "main") {
  // viewer -> advertiser -> the new ad reaches the same viewer, one browser.
  const browser = await launch();
  const viewerPage = await viewerTake(browser);
  await advertiserTake(browser);
  await feedTake(viewerPage);
  await browser.close();
} else if (take === "studiohome") {
  const browser = await launch();
  const page = await newPage(await browser.newContext(CTX));
  await page.goto(BASE + "/studio");
  await page.getByRole("link", { name: /New campaign/ }).waitFor();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("a.card > div.relative")).filter((d) => getComputedStyle(d).backgroundImage !== "none").length >= 6, null, { timeout: 30_000 });
  await sleep(1500);
  const rec = new Recorder(page, "studiohome");
  await rec.start();
  await sleep(2500);
  await page.mouse.wheel(0, 300);
  await sleep(2200);
  await page.mouse.wheel(0, -300);
  await sleep(1200);
  await click(page, page.getByRole("link", { name: /New campaign/ }));
  await sleep(1500);
  await rec.stop();
  await browser.close();
} else if (take === "feed") {
  const browser = await launch();
  await feedTake(await freshFoodViewer(browser));
  await browser.close();
} else if (take === "explorer") await explorerTake();
else if (take === "judge") await judgeTake();
else throw new Error(`unknown take ${take}`);
