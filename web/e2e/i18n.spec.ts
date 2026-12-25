import { expect, test } from "./fixtures";

test.describe("ブラウザ言語 en-US", () => {
  test.use({ locale: "en-US" });

  test("初回アクセス時にブラウザ言語から en または ja が自動選択される", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(".header-status .status")).toContainText("Compiled");
    await expect(page.getByRole("button", { name: "Write", exact: true })).toBeVisible();
  });
});

test.describe("ブラウザ言語 ja-JP", () => {
  test.use({ locale: "ja-JP" });

  test("初回アクセス時にブラウザ言語から en または ja が自動選択される（ja-JP）", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.locator(".header-status .status")).toContainText("コンパイル成功");
    await expect(page.getByRole("button", { name: "執筆", exact: true })).toBeVisible();
  });

  test("設定モーダルから言語を切り替えると主要 UI が即座に切り替わる", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.locator(".header-status .status")).toContainText("コンパイル成功");

    await page.locator("button.settings-open").click();
    const settings = page.locator(".settings-dialog");
    await expect(settings).toBeVisible();
    await settings.locator('[data-setting-locale="en"]').click();

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(settings.locator("#settings-title")).toHaveText("Settings");
    await expect(settings.locator("#settings-cat-appearance")).toHaveText("Appearance & Type");
    await expect(settings.locator('[data-setting-locale="en"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await settings.getByRole("button", { name: "Close" }).click();

    await expect(page.locator(".header-status .save-state")).toContainText("Saved");
    await expect(page.locator(".header-status .status")).toContainText("Compiled");
    await expect(page.locator(".header-status .open-comments")).toContainText("open");
    await expect(page.getByRole("button", { name: "Write", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Compare", exact: true })).toBeVisible();
    await expect(page.locator(".file-tree")).toHaveAttribute("aria-label", "Files");
    await expect(page.locator(".review-panel")).toHaveAttribute("aria-label", "Review comments");

    await page.keyboard.press("Control+Shift+KeyP");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette).toBeVisible();
    await expect(palette).toContainText("Search & replace in files");
    await expect(palette).toContainText("Preflight check");
    await expect(palette).toContainText("Open settings");
    await page.keyboard.press("Escape");

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `en ${viewport.width}px`).toBeLessThanOrEqual(0);
      if (viewport.width >= 1280) {
        const headerMetrics = await page.locator(".app-header").evaluate((header) => {
          const hRect = header.getBoundingClientRect();
          return {
            height: hRect.height,
            overflowX: header.scrollWidth - header.clientWidth,
          };
        });
        expect(headerMetrics.height, `en header height ${viewport.width}px`).toBeLessThanOrEqual(
          52,
        );
        expect(
          headerMetrics.overflowX,
          `en header overflow ${viewport.width}px`,
        ).toBeLessThanOrEqual(0);
      }
    }
  });

  test("選択した言語が localStorage に永続化されリロード後も維持される", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");

    await page.locator("button.settings-open").click();
    await page.locator('[data-setting-locale="en"]').click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(".header-status .status")).toContainText("Compiled");
    await expect(page.getByRole("button", { name: "Write", exact: true })).toBeVisible();
  });
});
