import { expect, test } from "./fixtures";

test("修正案を採用すると原稿が置き換わり、解決して再コンパイルされる", async ({ page }) => {
  const source = "= 題\n\n最初の文です。次の文です。\n";
  const quote = "次の文です。";
  const suggestion = "二番目の長い文です。";
  const thread = {
    version: 1,
    id: "thr-00000000000a",
    target: "main.typ",
    anchor: {
      type: "TextQuoteSelector",
      exact: quote,
      prefix: source.slice(0, source.indexOf(quote)),
      suffix: "\n",
    },
    position: { start: source.indexOf(quote), end: source.indexOf(quote) + quote.length, line: 3 },
    status: "open",
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    comments: [
      {
        id: "cmt-00000000000a",
        author: "reviewer",
        created_at: "2026-12-25T00:00:00Z",
        body: "言い換えてください",
        suggestion,
      },
    ],
  };
  await page.addInitScript(
    (files) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files, active: "main.typ", entry: "main.typ" }),
      );
    },
    { "main.typ": source, ".review/threads/thr-00000000000a.json": JSON.stringify(thread) },
  );
  await page.goto("/");
  const status = page.locator('[role="status"]');
  await expect(status).toHaveText("コンパイル成功");
  await page.locator(".open-comments").click();

  await page.getByRole("button", { name: "採用" }).click();

  await expect(page.locator(".cm-content")).toContainText("最初の文です。二番目の長い文です。");
  await expect(page.locator(".review-item.status-resolved")).toBeVisible();
  await expect(page.getByRole("button", { name: "採用" })).toHaveCount(0);
  await expect(page.locator(".textLayer").first()).toContainText("二番目の長い文です");
});
