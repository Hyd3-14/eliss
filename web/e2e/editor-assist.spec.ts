import { expect, test } from "./fixtures";

const SOURCE =
  "= First heading\n\nalpha paragraph\n\n#pagebreak()\n= Second heading\n\nThe *quick* brown fox jumps.\n";

test("プレビューの文字を Alt+クリックすると、原稿の一致する位置へ戻る", async ({ page }) => {
  await page.addInitScript((source) => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files: { "main.typ": source }, active: "main.typ", entry: "main.typ" }),
    );
  }, SOURCE);
  await page.goto("/");
  const preview = page.getByRole("region", { name: "PDFプレビュー" });
  const word = preview.locator(".textLayer span", { hasText: "brown fox" }).first();
  await word.scrollIntoViewIfNeeded();

  // Alt の無いクリックでは動かない
  await word.click();
  await expect(page.locator(".cm-content")).not.toBeFocused();

  await word.click({ modifiers: ["Alt"] });
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".cm-activeLine")).toContainText("brown fox");
});
