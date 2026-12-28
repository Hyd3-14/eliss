import { expect, test } from "./fixtures";

test("孤児コメントを類似候補へ1クリックで付け直すとハイライトが戻る", async ({ page }) => {
  const source = "= 題\n\n最初の文です。対象の文章はそこに在る。\n";
  const thread = {
    version: 1,
    id: "thr-00000000000c",
    target: "main.typ",
    anchor: {
      type: "TextQuoteSelector",
      exact: "対象の文章はここにある。",
      prefix: "= 題\n\n最初の文です。",
      suffix: "\n",
    },
    position: { start: 12, end: 24, line: 3 },
    status: "orphaned",
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    comments: [
      {
        id: "cmt-00000000000c",
        author: "reviewer",
        created_at: "2026-12-25T00:00:00Z",
        body: "根拠を示してください",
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
    { "main.typ": source, ".review/threads/thr-00000000000c.json": JSON.stringify(thread) },
  );
  await page.goto("/");
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
  await page.locator(".open-comments").click();

  await page.locator(".review-item-head").click();
  await page.getByRole("button", { name: "ここに再アンカー" }).click();

  await expect(page.locator(".review-item.status-open")).toBeVisible();
  await expect(page.locator(".cm-review-highlight")).toHaveText("対象の文章はそこに在る。");
});
