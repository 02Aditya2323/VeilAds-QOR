// Headless Chromium helper for spikes and UI checks (uses a local Chromium).
import { chromium, type Browser } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function chromiumPath(): string {
  const base = path.join(os.homedir(), "Library/Caches/ms-playwright");
  const candidates = [
    process.env.CHROMIUM_PATH ?? "",
    ...(fs.existsSync(base)
      ? fs.readdirSync(base).flatMap((d) => [
          path.join(base, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
          path.join(base, d, "chrome-headless-shell-mac-arm64/chrome-headless-shell"),
          path.join(base, d, "chrome-linux/chrome"),
        ])
      : []),
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error("no Chromium found: set CHROMIUM_PATH");
  return found;
}

export async function launch(headed = false): Promise<Browser> {
  return chromium.launch({ executablePath: chromiumPath(), headless: !headed, args: ["--autoplay-policy=no-user-gesture-required"] });
}
