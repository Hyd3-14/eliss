import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

const tabBar = (page: Page) => page.getByRole("navigation", { name: "画面の切り替え" });
const openTab = (page: Page, name: string) =>
  tabBar(page).getByRole("button", { name, exact: true }).click();
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
});

test("タブで画面を切り替える", async ({ page }) => {
  await expect(page.locator(".editor-column")).toBeVisible();
  await expect(page.locator(".preview-pane")).toBeHidden();
  await openTab(page, "プレビュー");
  await expect(page.locator(".pdf-page canvas").first()).toBeVisible();
  await expect(page.locator(".editor-column")).toBeHidden();
  await expect(page.locator(".sidebar-tree")).toBeHidden();
  await expect(page.locator(".sidebar-review")).toBeHidden();

  // ファイルを選ぶと編集タブへ移る
  await openTab(page, "ファイル");
  await page.getByRole("button", { name: "main.typ", exact: true }).click();
  await expect(page.locator(".editor-column")).toBeVisible();
  await expect(page.locator(".sidebar-tree")).toBeHidden();
});

test("デスクトップで閉じた欄と PDFのみの表示は、スマホのタブに持ち込まない", async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem(
      "eliss-web:layout",
      JSON.stringify({ mode: "preview", treeOpen: false, reviewOpen: false }),
    ),
  );
  await page.reload();
  await expect(page.locator(".editor-column")).toBeVisible();
  await openTab(page, "ファイル");
  await expect(page.getByRole("navigation", { name: "ファイル", exact: true })).toBeVisible();
  await openTab(page, "コメント");
  await expect(page.locator(".review-panel")).toBeVisible();
});

test("スマホでコメントを読む", async ({ page }) => {
  await openTab(page, "コメント");
  const card = page.locator(".review-item").first();
  await expect(card.locator("blockquote")).toBeVisible();
  await expect(card.locator(".review-body").first()).toBeVisible();
  // 下半分のシートで、上に原稿が残る
  const editor = (await page.locator(".editor-column").boundingBox())!;
  const sheet = (await page.locator(".sidebar-review").boundingBox())!;
  expect(editor.y + editor.height).toBeLessThanOrEqual(sheet.y + 1);

  // シートから選んでも画面は切り替わらず、返信欄が出る
  await card.locator(".review-item-head").click();
  await expect(card.getByRole("textbox", { name: "返信" })).toBeVisible();
  await expect(page.locator(".cm-review-selected").first()).toBeInViewport();

  // ヘッダーの件数からも同じシートを開ける
  await openTab(page, "プレビュー");
  await page.getByRole("button", { name: /^未対応 \d+件$/ }).click();
  await expect(page.locator(".review-panel")).toBeVisible();
});

test("スマホでコメントを付ける", async ({ page }) => {
  await page.locator(".cm-line").first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.locator(".comment-trigger").click();
  const composer = page.getByRole("form", { name: "選択範囲へのコメント" });
  await composer.getByRole("textbox").fill("スマホで書いたコメント");
  await composer.getByRole("button", { name: "保存" }).click();
  await expect(page.locator(".cm-review-highlight").first()).toBeVisible();

  await openTab(page, "コメント");
  await expect(page.locator(".review-item.selected")).toContainText("スマホで書いたコメント");
});

test("横スクロールが出ない", async ({ page }) => {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(`\n\n${"long".repeat(200)} ${"長い行".repeat(200)}\n`);
  await openTab(page, "ファイル");
  await page
    .getByRole("textbox", { name: "新しいファイルのパス" })
    .fill(`${"deep/".repeat(8)}${"name".repeat(20)}.typ`);
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");
  for (const name of ["ファイル", "編集", "プレビュー", "コメント"]) {
    await openTab(page, name);
    expect(await overflow(page), name).toBeLessThanOrEqual(0);
    // body が隠れた場合も、はみ出しを見逃さない
    expect(
      await page.evaluate(() => document.querySelector(".app")!.scrollWidth - window.innerWidth),
      name,
    ).toBeLessThanOrEqual(0);
  }
});

test("モバイル幅でもヘッダーまたはメニューからプロジェクト一覧へ戻れる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");

  // 保存済み時は左上のチェックアイコンだけが孤立しない
  await expect(page.locator(".save-saved")).toBeHidden();

  // 水平スクロールなし
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // ブランド戻るボタンが 44px 以上のタップ領域を持ち、プロジェクト一覧へ戻れる
  const backLink = page.locator(".header-projects-link");
  await expect(backLink).toBeVisible();
  const box = (await backLink.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  await backLink.click();
  await expect(page.locator(".projects-view")).toBeVisible();
});
