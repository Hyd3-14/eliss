import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const [prefix, themesCsv] = process.argv.slice(2);
if (!prefix || !themesCsv) {
  console.error("usage: node capture-harness-2x.mjs <prefix> <theme,theme,...>");
  process.exit(1);
}
const outDir = join(homedir(), "eliss-shots");
mkdirSync(outDir, { recursive: true });

const port = process.env.HARNESS_PORT ?? "5199";
const browser = await chromium.launch({ args: ["--no-proxy-server"] });
for (const theme of themesCsv.split(",")) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: 2,
  });
  await page.goto(`http://127.0.0.1:${port}/harness.html?theme=${theme}`, {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".catalog-title");
  await page.waitForSelector(".harness-swatch");
  await page.waitForSelector(".review-item.selected");
  await page.waitForSelector(".review-add button[type='submit']");
  await page.waitForSelector(".motion-demo-box");
  // 項目出現アニメーション（--duration-base）で途中状態を撮らないよう少し待つ
  await page.waitForTimeout(900);
  const path = join(outDir, `${prefix}-${theme}-2x.png`);
  await page.screenshot({ path, fullPage: true });
  console.log("captured", path);
  await page.close();
}
await browser.close();
