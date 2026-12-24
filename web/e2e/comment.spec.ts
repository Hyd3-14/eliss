import { expect, test } from "./fixtures";

test("選んだ範囲にその場でコメントする", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
  const trigger = page.locator(".comment-trigger");
  const composer = page.getByRole("form", { name: "選択範囲へのコメント" });
  const line = page.locator(".cm-line").first();

  // Escape で閉じられる
  await line.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  const quote = (await line.innerText()).trim();
  await trigger.click();
  await composer.getByRole("textbox").press("Escape");
  await expect(composer).toBeHidden();

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await trigger.click();
  await composer.getByRole("textbox").fill("その場で書いたコメント");
  await composer.getByRole("button", { name: "保存" }).click();

  await expect(composer).toBeHidden();
  const card = page.locator(".review-item.selected");
  await expect(card).toContainText("その場で書いたコメント");
  await expect(card.locator("blockquote")).toHaveText(quote);
  await expect(page.locator(".cm-review-selected").first()).toBeVisible();
});
