import { expect, test } from "./fixtures";

// ドラッグは実ブラウザでしか確かめられない（PDF の上を通るポインターと、幅の実測が要る）
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
});

test("境界を PDF の上までドラッグすると幅が追従し、再読み込み後も保たれる", async ({ page }) => {
  const editor = page.locator(".editor-column");
  const before = (await editor.boundingBox())!.width;
  const handle = (await page.locator(".handle-split").boundingBox())!;
  await page.mouse.move(handle.x + 2, handle.y + 100);
  await page.mouse.down();
  await page.mouse.move(handle.x + 122, handle.y + 100, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await editor.boundingBox())!.width).toBeGreaterThan(before + 100);
  const after = (await editor.boundingBox())!.width;
  await page.reload();
  await expect.poll(async () => (await editor.boundingBox())!.width).toBeCloseTo(after, 0);
});

test("表示モードと左右入れ替えが画面の並びに反映される", async ({ page }) => {
  // ツリーとコメント欄が閉じた既定状態からテストを始めるため、比較モードへ切り替える
  await page.getByRole("button", { name: "比較", exact: true }).click();
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitemradio", { name: "PDFのみ" }).click();
  await expect(page.locator(".editor-column")).toBeHidden();
  await expect(page.locator(".pdf-page canvas")).toBeVisible();
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitemradio", { name: "エディタのみ" }).click();
  await expect(page.locator(".preview-pane")).toBeHidden();
  await page.getByRole("button", { name: "サイドバーの左右を入れ替える" }).click();
  const tree = (await page.locator(".sidebar-tree").boundingBox())!;
  const review = (await page.locator(".sidebar-review").boundingBox())!;
  expect(review.x).toBe(0);
  expect(tree.x + tree.width).toBe(1280);
});

test("控えめにした操作はホバーとキーボードフォーカスで現れる", async ({ page }) => {
  await page.getByRole("button", { name: "比較", exact: true }).click();
  const swap = page.getByRole("button", { name: "サイドバーの左右を入れ替える" });
  await page.locator(".cm-content").click();
  await expect(swap).toHaveCSS("opacity", "0");
  await page.locator(".sidebar-tree").hover();
  await expect(swap).toHaveCSS("opacity", "1");
  await page.locator(".pdf-toolbar").hover();
  await expect(swap).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "ファイル一覧を閉じる" }).focus();
  await page.keyboard.press("Tab");
  await expect(swap).toBeFocused();
  await expect(swap).toHaveCSS("opacity", "1");
  await expect(swap).toHaveCSS("outline-style", "solid");
});

test("広いペインでも原稿は読みやすい行長で折り返す", async ({ page }) => {
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitemradio", { name: "エディタのみ" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText("あ".repeat(120));
  const line = page.locator(".cm-line").first();
  const lines = () =>
    line.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
  await expect.poll(lines).toBe(3);
});

test("目的別モードは1クリックとショートカットで切り替わり、再読み込み後も保たれる", async ({
  page,
}) => {
  await page.getByRole("button", { name: "添削", exact: true }).click();
  await expect(page.locator(".editor-column")).toBeHidden();
  await expect(page.locator(".pdf-page canvas").first()).toBeVisible();
  await expect(page.locator(".review-panel")).toBeVisible();
  await page.locator(".review-item-head").first().click();
  await expect(page.locator(".editor-column")).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "添削", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".editor-column")).toBeHidden();
  await page.keyboard.press("Control+Shift+Digit1");
  await expect(page.locator(".editor-column")).toBeVisible();
  await expect(page.locator(".preview-pane")).toBeVisible();
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);
  await page.keyboard.press("Control+Shift+Digit3");
  await expect(page.locator(".editor-column")).toBeVisible();
  await expect(page.locator(".preview-pane")).toBeVisible();
  await expect(page.locator(".sidebar-tree")).not.toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
});
