import { expect, test } from "./fixtures";

// ドラッグは実ブラウザでしか確かめられない（PDF の iframe がポインターを奪う、幅の実測が要る）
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
  await page.getByRole("button", { name: "PDFのみ" }).click();
  await expect(page.locator(".editor-column")).toBeHidden();
  await expect(page.locator(".preview-pane iframe")).toBeVisible();
  await page.getByRole("button", { name: "エディタのみ" }).click();
  await expect(page.locator(".preview-pane")).toBeHidden();
  await page.getByRole("button", { name: "サイドバーの左右を入れ替える" }).click();
  const tree = (await page.locator(".sidebar-tree").boundingBox())!;
  const review = (await page.locator(".sidebar-review").boundingBox())!;
  expect(review.x).toBe(0);
  expect(tree.x + tree.width).toBe(1280);
});

test("狭い画面では縦積みになり、横にはみ出さない", async ({ page }) => {
  await page.getByRole("button", { name: "サイドバーの左右を入れ替える" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  expect(await top(".sidebar-tree")).toBeLessThan(await top(".editor-column"));
  expect(await top(".editor-column")).toBeLessThan(await top(".sidebar-review"));
  expect(await top(".sidebar-review")).toBeLessThan(await top(".preview-pane"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
