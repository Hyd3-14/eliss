import { expect, test } from "./fixtures";
import { TLNET_URL } from "./tlnet";

// 本番と同じ配信構成（ビルド成果物と workerd）で cross-origin isolation を確かめる（docs/adr/0005）。
const ISOLATION_HEADERS = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "credentialless",
};

test("HTML・スクリプト・/tlnet/ の応答に COOP と COEP が付く", async ({ request }) => {
  const html = await request.get("/");
  expect(html.headers()).toMatchObject(ISOLATION_HEADERS);

  const script = /<script[^>]+src="([^"]+)"/.exec(await html.text())![1];
  const paths = [script, "/some/spa/route", `${TLNET_URL}archive/no-such-package.tar.xz`];
  for (const path of paths) {
    expect((await request.get(path)).headers(), path).toMatchObject(ISOLATION_HEADERS);
  }
});

test("cross-origin isolated なページで、CDN から読み込む Typst が動く", async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
});
