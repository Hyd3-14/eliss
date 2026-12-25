import { expect, test } from "./fixtures";

test("提出前チェックは PDF のページ数と「??」を調べ、コメントへ移れる", async ({ page }) => {
  const source = "= 題\n\n参照は ?? のまま。\n\n#pagebreak()\n\n次のページ。\n";
  const quote = "次のページ。";
  const thread = {
    version: 1,
    id: "thr-00000000000a",
    target: "main.typ",
    anchor: { type: "TextQuoteSelector", exact: quote, prefix: "", suffix: "" },
    position: { start: source.indexOf(quote), end: source.indexOf(quote) + quote.length, line: 7 },
    status: "open",
    blocking: true,
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    comments: [
      {
        id: "cmt-00000000000a",
        author: "reviewer",
        created_at: "2026-12-25T00:00:00Z",
        body: "根拠を足してください",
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
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: "提出前チェック" }).click();
  const dialog = page.getByRole("dialog", { name: "提出前チェック" });
  await dialog.getByLabel("ページ上限").fill("1");
  await expect(dialog.locator('[data-check="pages"]')).toContainText("2ページ（上限 1）");
  await expect(dialog.locator('[data-check="references"]')).toContainText("PDF 1ページに「??」");
  await expect(dialog.locator('[data-check="compile"]')).toHaveAttribute("data-ok", "true");

  await dialog.getByRole("button", { name: /根拠を足してください/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".review-item.selected")).toBeVisible();
});
