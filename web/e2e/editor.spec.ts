import { expect, test } from "./fixtures";

const STATUS = '[role="status"]';

// 実ブラウザでしか検出できない回帰（コンパイラ初期化の失敗、Solid の
// マウント失敗）を捕まえるための最小の3本。happy-dom の test:mount と違い、
// WASM とフォントの実取得を含む経路を通す。
test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("コンパイラの初期化が完了し、エディタが操作できる", async ({ page }) => {
  const editor = page.locator(".cm-content");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("contenteditable", "true");
  // 初期化に失敗すると outcome はエラーのままになり、ここへ到達しない。
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});

test("既定の原稿でコンパイルが成功し、PDF プレビューが出る", async ({ page }) => {
  await expect(page.locator(".pdf-page canvas")).toBeVisible();
  await expect(page.locator(".pdf-page")).toContainText("はじめに");
  await page.getByRole("button", { name: "その他の操作" }).click();
  await expect(page.getByRole("menuitem", { name: "PDFを保存" })).toHaveAttribute("href", /^blob:/);
});

test("壊れた原稿で診断マーカーとエラー表示が出る", async ({ page }) => {
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type('#include "nope.typ"');
  await expect(page.locator(STATUS)).toHaveText(/^エラー \d+件$/);
  await expect(page.locator(".diagnostics li.severity-error").first()).toBeVisible();
  await expect(page.locator(".cm-lint-marker-error").first()).toBeVisible();
});
