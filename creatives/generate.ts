// npx tsx creatives/generate.ts
// Renders the seeded campaigns' video creatives (9:16, ~10 s, H.264) frame by
// frame with @napi-rs/canvas and pipes them into ffmpeg. Every fact an
// attention question asks about (colour, code, number) is shown on screen.
import { createCanvas, ImageData, type SKRSContext2D } from "@napi-rs/canvas";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CREATIVES, STUDIO_DEMO, type CreativeSpec } from "./specs.ts";

const W = 720;
const H = 1280;
const FPS = 30;
const OUT = path.resolve(import.meta.dirname, "../apps/web/public/creatives");
fs.mkdirSync(OUT, { recursive: true });

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 3));
const win = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const FONT = "Avenir Next";

function text(ctx: SKRSContext2D, s: string, x: number, y: number, size: number, color: string, weight = "800", align: CanvasTextAlign = "center", alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${weight} ${size}px "${FONT}", "Helvetica Neue"`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(s, x, y);
  ctx.restore();
}

function blob(ctx: SKRSContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

function product(ctx: SKRSContext2D, spec: CreativeSpec, cx: number, cy: number, s: number, rot: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(s, s);
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 30;
  ctx.fillStyle = spec.productColor;
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 8;
  const p = new Path2DLike(ctx);
  switch (spec.shape) {
    case "shoe":
      ctx.beginPath();
      ctx.moveTo(-200, 40);
      ctx.quadraticCurveTo(-210, -60, -120, -70);
      ctx.lineTo(-40, -120);
      ctx.quadraticCurveTo(20, -60, 80, -40);
      ctx.quadraticCurveTo(200, -20, 210, 50);
      ctx.lineTo(210, 80);
      ctx.lineTo(-200, 80);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-205, 60, 420, 34);
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(-60 + i * 30, -90 + i * 12);
        ctx.lineTo(-20 + i * 30, -60 + i * 12);
        ctx.stroke();
      }
      break;
    case "controller":
      p.round(-230, -110, 460, 220, 110);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillRect(-150, -18, 90, 36);
      ctx.fillRect(-123, -45, 36, 90);
      for (const [x, y] of [[110, -30], [160, 0], [110, 30], [60, 0]]) {
        ctx.beginPath();
        ctx.arc(x, y, 18, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case "can":
      p.round(-110, -200, 220, 400, 40);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(-110, -40, 220, 80);
      text(ctx, spec.brand.toUpperCase(), 0, 2, 40, spec.productColor);
      break;
    case "backpack":
      p.round(-150, -170, 300, 360, 70);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      p.round(-100, 30, 200, 120, 30);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.beginPath();
      ctx.arc(0, -170, 60, Math.PI, 0);
      ctx.stroke();
      break;
    case "headphones":
      ctx.lineWidth = 34;
      ctx.strokeStyle = spec.productColor;
      ctx.beginPath();
      ctx.arc(0, 0, 170, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      ctx.shadowBlur = 0;
      p.round(-215, -20, 90, 170, 40);
      ctx.fill();
      p.round(125, -20, 90, 170, 40);
      ctx.fill();
      break;
    case "bottle":
      p.round(-90, -170, 180, 360, 60);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      p.round(-50, -230, 100, 70, 20);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fillRect(-60, -120, 30, 260);
      break;
  }
  ctx.restore();
}

class Path2DLike {
  constructor(private ctx: SKRSContext2D) {}
  round(x: number, y: number, w: number, h: number, r: number) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
}

function frame(ctx: SKRSContext2D, spec: CreativeSpec, t: number, dur: number, footage?: Uint8Array) {
  if (footage) {
    // Live-action: real footage underneath, a dark wash at the top so the text reads.
    ctx.putImageData(new ImageData(new Uint8ClampedArray(footage.buffer, footage.byteOffset, footage.byteLength), W, H), 0, 0);
    const wash = ctx.createLinearGradient(0, 0, 0, H);
    wash.addColorStop(0, "rgba(0,0,0,0.72)");
    wash.addColorStop(0.42, "rgba(0,0,0,0.15)");
    wash.addColorStop(0.75, "rgba(0,0,0,0)");
    wash.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
    overlay(ctx, spec, t, dur);
    return;
  }
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, spec.bg[0]);
  bg.addColorStop(1, spec.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  blob(ctx, 120 + Math.sin(t * 0.7) * 80, 260 + Math.cos(t * 0.5) * 60, 420, spec.accent, 0.35);
  blob(ctx, 600 + Math.cos(t * 0.6) * 60, 1000 + Math.sin(t * 0.8) * 80, 460, spec.productColor, 0.3);
  // moving stripes
  ctx.save();
  ctx.globalAlpha = 0.07;
  ctx.fillStyle = "#fff";
  for (let i = -2; i < 12; i++) {
    const x = ((i * 140 + t * 90) % (W + 400)) - 200;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 60, 0);
    ctx.lineTo(x - 340, H);
    ctx.lineTo(x - 400, H);
    ctx.fill();
  }
  ctx.restore();

  // Product, always on stage
  const enter = win(t, 0.3, 1.4);
  const bob = Math.sin(t * 2.4) * 18;
  product(ctx, spec, W / 2 + (1 - enter) * 500, 760 + bob, 1.05 + 0.08 * Math.sin(t * 1.3), Math.sin(t * 1.1) * 0.12 - (1 - enter) * 0.6);
  overlay(ctx, spec, t, dur);
}

/** The text scenes every question is answerable from (shared by both styles). */
function overlay(ctx: SKRSContext2D, spec: CreativeSpec, t: number, dur: number) {
  if (spec.footage) {
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 18;
  }

  // Scene 1 (0-3 s): brand and headline
  const a1 = win(t, 0.1, 0.8) * (1 - win(t, 2.8, 3.3));
  text(ctx, spec.brand, W / 2, 230 - (1 - a1) * 60, 92, "#ffffff", "900", "center", a1);
  spec.headline.forEach((line, i) => text(ctx, line, W / 2, 360 + i * 70 - (1 - a1) * 40, 52, "rgba(255,255,255,0.92)", "700", "center", a1));

  // Scene 2 (3-6 s): the fact
  const a2 = win(t, 3.1, 3.7) * (1 - win(t, 5.9, 6.4));
  text(ctx, spec.fact[0], W / 2, 220, 56, "rgba(255,255,255,0.9)", "700", "center", a2);
  text(ctx, spec.fact[1], W / 2, 320 + (1 - a2) * 30, 110, spec.factColor, "900", "center", a2);

  // Scene 3 (6-8.6 s): the offer
  const a3 = win(t, 6.2, 6.8) * (1 - win(t, 8.5, 9));
  ctx.save();
  ctx.globalAlpha = a3;
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  new Path2DLike(ctx).round(90, 150, W - 180, 260, 40);
  ctx.fill();
  ctx.restore();
  text(ctx, spec.offer[0], W / 2, 215, 48, "#ffffff", "700", "center", a3);
  text(ctx, spec.offer[1], W / 2, 320, 108, "#ffffff", "900", "center", a3);

  // Scene 4 (8.8 s-end): call to action
  const a4 = win(t, 8.8, 9.3);
  text(ctx, spec.brand, W / 2, 230, 96, "#ffffff", "900", "center", a4);
  ctx.save();
  ctx.globalAlpha = a4;
  ctx.fillStyle = "#ffffff";
  new Path2DLike(ctx).round(W / 2 - 200, 320, 400, 100, 50);
  ctx.fill();
  ctx.restore();
  text(ctx, spec.cta, W / 2, 371, spec.cta.length > 14 ? 38 : 46, spec.bg[0], "900", "center", a4);
  ctx.shadowBlur = 0;
  // fade in/out
  const fade = Math.min(win(t, 0, 0.3), 1 - win(t, dur - 0.3, dur));
  if (fade < 1) {
    ctx.fillStyle = `rgba(0,0,0,${1 - fade})`;
    ctx.fillRect(0, 0, W, H);
  }
}

async function render(spec: CreativeSpec) {
  const dur = spec.seconds;
  const file = path.join(OUT, `${spec.id}.mp4`);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const src = spec.footage ? decodeFootage(spec, dur) : undefined;
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
  const done = new Promise<void>((ok, fail) => ff.on("close", (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg ${c}`)))));
  for (let i = 0; i < dur * FPS; i++) {
    frame(ctx, spec, i / FPS, dur, src ? await src.next() : undefined);
    const buf = canvas.data();
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await done;
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "4.5", "-i", file, "-frames:v", "1", "-q:v", "4", path.join(OUT, `${spec.id}.jpg`)]);
  console.log(`${spec.id}.mp4  ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}

const STOCK = path.resolve(import.meta.dirname, "stock");

/** Cuts the spec's clips (equal shares of the duration) into 720x1280 RGBA frames. */
function decodeFootage(spec: CreativeSpec, dur: number) {
  const clips = spec.footage!;
  const len = dur / clips.length;
  const args = ["-loglevel", "error"];
  clips.forEach((c) => {
    const file = path.join(STOCK, `${c.clip}.mp4`);
    if (!fs.existsSync(file)) {
      // Mixkit free licence: commercial use, no attribution required.
      const r = spawnSync("curl", ["-sfL", "-o", file, `https://assets.mixkit.co/videos/${c.clip}/${c.clip}-720.mp4`]);
      if (r.status !== 0) throw new Error(`download ${c.clip} failed`);
    }
    args.push("-ss", String(c.from), "-t", String(len + 0.1), "-i", file);
  });
  const chains = clips.map((_, i) => `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1,trim=duration=${len},setpts=PTS-STARTPTS,eq=saturation=1.12:contrast=1.05[v${i}]`);
  const filter = `${chains.join(";")};${clips.map((_, i) => `[v${i}]`).join("")}concat=n=${clips.length}:v=1:a=0[out]`;
  args.push("-filter_complex", filter, "-map", "[out]", "-f", "rawvideo", "-pix_fmt", "rgba", "-");
  const dec = spawn("ffmpeg", args);
  const size = W * H * 4;
  let buf = Buffer.alloc(0);
  let ended = false;
  let last: Uint8Array | undefined;
  const waiters: (() => void)[] = [];
  dec.stdout.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    if (buf.length > size * 8) dec.stdout.pause();
    waiters.splice(0).forEach((w) => w());
  });
  dec.stdout.on("end", () => {
    ended = true;
    waiters.splice(0).forEach((w) => w());
  });
  return {
    async next(): Promise<Uint8Array> {
      while (buf.length < size && !ended) await new Promise<void>((r) => waiters.push(r));
      if (buf.length >= size) {
        last = new Uint8Array(buf.subarray(0, size));
        buf = buf.subarray(size);
        if (buf.length < size * 4) dec.stdout.resume();
      }
      if (!last) throw new Error(`no footage frames for ${spec.id}`);
      return last; // hold the last frame if the cut runs a frame short
    },
  };
}

// npx tsx creatives/generate.ts [id ...]   (no ids: render all)
const only = process.argv.slice(2);
for (const s of [...CREATIVES, ...STUDIO_DEMO]) if (only.length ? only.includes(s.id) : CREATIVES.includes(s)) await render(s);
