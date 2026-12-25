import { expect, test } from "./fixtures";

test.use({ locale: "ja-JP" });

test("HackGen 未導入環境でも分割配信の Eliss Mono で和文・欧文等幅が表示される", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // ローカルに HackGen 系が入っている検証環境でも「未導入環境」を再現するため、
  // CSS 内の HackGen 参照を存在しない名前に置き換えて Eliss Mono の配信経路を必ず通す。
  await page.route("**/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    const body = css
      .replaceAll("HackGen Console NF", "__AbsentHackGenNF__")
      .replaceAll("HackGen35 Console NF", "__AbsentHackGen35NF__")
      .replaceAll("HackGen Console", "__AbsentHackGenConsole__")
      .replaceAll('"HackGen"', '"__AbsentHackGen__"');
    await route.fulfill({ response, body });
  });

  const fontResponses: Array<{ url: string; status: number }> = [];
  page.on("response", (response) => {
    const url = response.url();
    if (url.includes("/fonts/eliss-mono/") && url.endsWith(".woff2")) {
      fontResponses.push({ url, status: response.status() });
    }
  });

  await page.goto("/");
  await page.waitForSelector(".editor-pane .cm-content");

  const sampleTypst = [
    "= 論文タイトル: 和文と欧文の等幅検証",
    "",
    "ひらがな・カタカナ・漢字と ASCII 0123456789 の混在行です。",
    "#let alpha(x) = $x^2 + 2x + 1$",
    "/* Typst symbols: => -> != == {} [] () */",
  ].join("\n");

  const editor = page.locator(".editor-pane .cm-content");
  await editor.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(sampleTypst);

  await page.waitForFunction(() => {
    return [...document.fonts].some(
      (font) => font.family.includes("Eliss Mono") && font.status === "loaded",
    );
  });

  await expect
    .poll(() => fontResponses.filter((entry) => entry.status === 200).length)
    .toBeGreaterThan(0);

  const okChunks = fontResponses.filter((entry) => entry.status === 200);
  expect(okChunks.length).toBeLessThan(40);
  expect(okChunks.some((entry) => entry.url.includes("-latin.woff2"))).toBe(true);
  expect(okChunks.some((entry) => entry.url.includes("-kana.woff2"))).toBe(true);

  const fontFamily = await editor.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(fontFamily).toContain("Eliss Mono");

  const loadedFamilies = await page.evaluate(() =>
    [...document.fonts]
      .filter((font) => font.status === "loaded")
      .map((font) => `${font.family}:${font.weight}`),
  );
  expect(
    loadedFamilies.some(
      (entry) => entry.startsWith('"Eliss Mono"') || entry.startsWith("Eliss Mono"),
    ),
  ).toBe(true);

  await page.locator("button.settings-open").click();
  const settings = page.locator(".settings-dialog");
  await expect(settings).toBeVisible();
  const monoButton = settings.locator('[data-setting-font="mono"]');
  await expect(monoButton).toHaveAttribute("aria-pressed", "true");
  await settings.getByRole("button", { name: "閉じる" }).click();
});
