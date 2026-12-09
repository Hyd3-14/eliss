import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test as base } from "@playwright/test";

// ローカル専用の逃がし（CI では使わない）。
// この VM では egress プロキシの都合で Chromium から jsDelivr へ直接出られない
// （ERR_TUNNEL_CONNECTION_FAILED になる）ため、ELISS_E2E_CDN_CACHE=1 のときだけ
// cdn.jsdelivr.net へのリクエストを横取りし、curl で取得したキャッシュから返す。
// キャッシュの置き場は ELISS_E2E_CACHE_DIR で上書きできる。
const CACHE_ENABLED = process.env.ELISS_E2E_CDN_CACHE === "1";
const CACHE_DIR =
  process.env.ELISS_E2E_CACHE_DIR ?? join(homedir(), "workspace", "eliss-diag", "cache");

function contentTypeFor(url: string): string {
  if (url.endsWith(".wasm")) return "application/wasm";
  if (url.endsWith(".otf")) return "font/otf";
  if (url.endsWith(".ttf")) return "font/ttf";
  if (url.endsWith(".js") || url.endsWith(".mjs")) return "text/javascript";
  return "application/octet-stream";
}

function fetchViaCurl(url: string): Buffer {
  const key = Buffer.from(url).toString("base64url");
  const path = join(CACHE_DIR, key);
  if (!existsSync(path)) {
    execFileSync("curl", ["-sL", "--fail", "-o", path, url], { timeout: 120_000 });
  }
  return readFileSync(path);
}

export const test = base.extend({
  page: async ({ page }, use) => {
    if (CACHE_ENABLED) {
      mkdirSync(CACHE_DIR, { recursive: true });
      await page.route("https://cdn.jsdelivr.net/**", async (route) => {
        const url = route.request().url();
        try {
          await route.fulfill({
            status: 200,
            contentType: contentTypeFor(url),
            body: fetchViaCurl(url),
            headers: { "Access-Control-Allow-Origin": "*" },
          });
        } catch {
          await route.abort();
        }
      });
    }
    await use(page);
  },
});

export { expect } from "@playwright/test";
