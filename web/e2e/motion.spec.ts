import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

function buildFixtureFiles() {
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
  return {
    "main.typ": source,
    "sections/intro.typ": "= 序論\n\n本文です。\n",
    ".review/threads/thr-00000000000a.json": JSON.stringify(thread),
  };
}

async function seedFixture(page: Page) {
  const files = buildFixtureFiles();
  await page.addInitScript((seeded) => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files: seeded, active: "main.typ", entry: "main.typ" }),
    );
  }, files);
}

test("モーダル・ドロワー・コマンドパレットが控えめに開閉遷移する", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixture(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  // 設定モーダルの開閉とトークン時間（200ms）およびフォーカス復帰
  const settingsBtn = page.getByRole("button", { name: "設定" });
  await settingsBtn.click();
  const settingsDialog = page.locator("dialog.settings-dialog");
  await expect(settingsDialog).toBeVisible();
  const settingsStyle = await settingsDialog.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { prop: cs.transitionProperty, duration: cs.transitionDuration };
  });
  expect(settingsStyle.prop).toContain("opacity");
  expect(settingsStyle.prop).toContain("translate");
  expect(settingsStyle.duration).toContain("0.2s");
  await settingsDialog.getByRole("button", { name: "閉じる" }).click();
  await expect(settingsDialog).toBeHidden();
  await expect(settingsBtn).toBeFocused();

  // コマンドパレットの開閉とトークン時間（200ms）およびフォーカス復帰
  const paletteBtn = page.getByRole("button", { name: "コマンドパレット" });
  await paletteBtn.click();
  const paletteDialog = page.locator("dialog.command-palette");
  await expect(paletteDialog).toBeVisible();
  const paletteStyle = await paletteDialog.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { prop: cs.transitionProperty, duration: cs.transitionDuration };
  });
  expect(paletteStyle.prop).toContain("opacity");
  expect(paletteStyle.prop).toContain("translate");
  expect(paletteStyle.duration).toContain("0.2s");
  await page.keyboard.press("Escape");
  await expect(paletteDialog).toBeHidden();
  await expect(paletteBtn).toBeFocused();

  // コメントドロワーの開閉
  await page.getByRole("button", { name: /未対応 1件/ }).click();
  const reviewSidebar = page.locator(".sidebar-review");
  await expect(reviewSidebar).not.toHaveClass(/collapsed/);
  const drawerBodyStyle = await reviewSidebar
    .locator(".review-panel")
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(drawerBodyStyle).toContain("opacity");
  await page.getByRole("button", { name: "コメント欄を閉じる" }).click();
  await expect(reviewSidebar).toHaveClass(/collapsed/);

  // モバイルボトムシートの遷移設定
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".tab-bar").getByRole("button", { name: "コメント" }).click();
  const sheetStyle = await reviewSidebar.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { prop: cs.transitionProperty, duration: cs.transitionDuration };
  });
  expect(sheetStyle.prop).toContain("opacity");
  expect(sheetStyle.prop).toContain("translate");
  expect(sheetStyle.duration).toContain("0.2s");
});

test("ツリー開閉・モード切替・保存状態の変化がレイアウトシフトなく視覚反映される", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixture(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  // フォルダ開閉アイコンの回転と配下フェード
  await page.getByRole("button", { name: "ファイル一覧を開く" }).click();
  const folderToggle = page.locator(".file-tree .folder-toggle").first();
  await expect(folderToggle).toHaveAttribute("aria-expanded", "true");
  const openRotate = await folderToggle
    .locator(".icon")
    .evaluate((el) => getComputedStyle(el).rotate);
  expect(openRotate).toBe("90deg");
  const childrenStyle = await page
    .locator(".file-tree .folder-children")
    .first()
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(childrenStyle).toContain("opacity");

  await folderToggle.click();
  await expect(folderToggle).toHaveAttribute("aria-expanded", "false");
  await folderToggle.click();
  await expect(folderToggle).toHaveAttribute("aria-expanded", "true");

  // モード切替ボタンの横幅が切り替えてもずれない（太字変更によるレイアウトシフトなし）
  const modeButtons = page.locator(".header-modes [data-purpose]");
  const widthsBefore = await modeButtons.evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width)),
  );
  await page.locator('.header-modes [data-purpose="review"]').click();
  const widthsAfter = await modeButtons.evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width)),
  );
  expect(widthsAfter).toEqual(widthsBefore);

  // 保存状態要素の色・背景遷移設定が定義されている
  const saveStyle = await page.locator(".save-state").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { prop: cs.transitionProperty, duration: cs.transitionDuration };
  });
  expect(saveStyle.prop).toContain("background-color");
  expect(saveStyle.prop).toContain("color");
  expect(saveStyle.duration).toContain("0.12s");

  // 執筆モードへ戻し、編集後の保存状態変化が観測できる
  await page.locator('.header-modes [data-purpose="write"]').click();
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.type(" 追記。");
  await expect(page.locator(".save-state")).toContainText("保存済み");
});

test("Suggestion 採用時に分かりやすい完了フィードバックが出る", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixture(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: /未対応 1件/ }).click();
  const item = page.locator('.review-item[data-thread-id="thr-00000000000a"]');
  await expect(item).toBeVisible();

  await item.getByRole("button", { name: "採用" }).click();

  await expect(page.locator(".cm-content")).toContainText("最初の文です。二番目の長い文です。");
  await expect(item).toHaveClass(/status-resolved/);
  await expect(item).toHaveClass(/is-accepted/);
  await expect(item).toHaveAttribute("data-accepted", "true");
  await expect(item.getByRole("button", { name: "採用" })).toHaveCount(0);
});

test("prefers-reduced-motion が reduce のときはモーションを抑止する", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedFixture(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  // 設定モーダルに空間移動・透明度の遷移が付かない
  await page.getByRole("button", { name: "設定" }).click();
  const settingsDialog = page.locator("dialog.settings-dialog");
  await expect(settingsDialog).toBeVisible();
  const settingsProp = await settingsDialog.evaluate(
    (el) => getComputedStyle(el).transitionProperty,
  );
  expect(settingsProp).not.toContain("translate");
  expect(settingsProp).not.toContain("opacity");
  await settingsDialog.getByRole("button", { name: "閉じる" }).click();

  // コマンドパレットに空間移動・透明度の遷移が付かない
  await page.getByRole("button", { name: "コマンドパレット" }).click();
  const paletteDialog = page.locator("dialog.command-palette");
  await expect(paletteDialog).toBeVisible();
  const paletteProp = await paletteDialog.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(paletteProp).not.toContain("translate");
  expect(paletteProp).not.toContain("opacity");
  await page.keyboard.press("Escape");

  // コメントドロワーとフォルダ開閉アイコンに空間移動・回転・透明度の遷移が付かない
  await page.getByRole("button", { name: /未対応 1件/ }).click();
  const reviewPanelProp = await page
    .locator(".sidebar-review .review-panel")
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(reviewPanelProp).not.toContain("translate");
  expect(reviewPanelProp).not.toContain("opacity");

  const folderIconProp = await page
    .locator(".file-tree .folder-toggle .icon")
    .first()
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(folderIconProp).not.toContain("rotate");

  // モード切替と Suggestion 採用は即座に最終状態へ切り替わる
  const item = page.locator('.review-item[data-thread-id="thr-00000000000a"]');
  await item.getByRole("button", { name: "採用" }).click();
  await expect(page.locator(".cm-content")).toContainText("最初の文です。二番目の長い文です。");
  await expect(item).toHaveClass(/status-resolved/);
  await expect(item).toHaveAttribute("data-accepted", "true");
  const itemProp = await item.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(itemProp).not.toContain("translate");
  expect(itemProp).not.toContain("opacity");
});
