import { expect, test } from "./fixtures";

const FILES = {
  "main.typ": '= はじめに\n// コメント\n#let title = "Eliss"\n$x^2 + 1$',
  "paper.tex": "\\section{Intro}\n% comment\n\\cite{doe2026}\n$a + b$",
  "refs.bib": '@article{doe2026,\n  title = "Sample Paper",\n  year = 2026\n}',
  "README.md": [
    "# 論文メモ",
    "",
    "- **概要**: 構成の確認",
    "- [参考リンク](https://example.com)",
    "",
    "```typst",
    "= Sample",
    "```",
    "",
    "<script>window.__xss = true;</script>",
    "[危険リンク](javascript:alert(1))",
  ].join("\n"),
  ".review/threads/sample.json": '{\n  "id": "thr-1",\n  "status": "open",\n  "count": 1\n}',
};

async function openProjectWithFiles(page: import("@playwright/test").Page) {
  await page.addInitScript((files) => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files, active: "main.typ", entry: "main.typ" }),
    );
    localStorage.setItem("eliss-web:theme", "light");
    localStorage.setItem("eliss-web:layout", JSON.stringify({ treeOpen: true }));
    localStorage.setItem("eliss-web:settings", JSON.stringify({ showInternalFiles: true }));
  }, FILES);
  await page.goto("/");
  await expect(page.locator(".cm-content")).toBeVisible();
}

test("開いたファイル種別に応じてシンタックスハイライトが切り替わる", async ({ page }) => {
  await openProjectWithFiles(page);

  for (const path of ["main.typ", "paper.tex", "refs.bib", "README.md"]) {
    await page.locator(`.file-name[data-path="${path}"]`).click();
    await expect(page.locator(".cm-line span[class]").first()).toBeVisible();
  }

  // .review フォルダ内の JSON ファイルを開いて確認する
  await page.locator('.file-name[data-path=".review/threads/sample.json"]').click();
  await expect(page.locator(".cm-line span[class]").first()).toBeVisible();

  // テーマ切替（ライト → ダーク）に追従し、背景色とトークン色が変わる
  const lightBg = await page
    .locator(".cm-editor")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  const lightToken = await page
    .locator(".cm-line span[class]")
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: /ダークに切り替え/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const darkBg = await page
    .locator(".cm-editor")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  const darkToken = await page
    .locator(".cm-line span[class]")
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  expect(darkBg).not.toBe(lightBg);
  expect(darkToken).not.toBe(lightToken);
});

test("Markdown ファイルを開いたとき右ペインでプレビューできる", async ({ page }) => {
  await openProjectWithFiles(page);

  await page.locator('.file-name[data-path="README.md"]').click();
  const preview = page.locator(".markdown-preview");
  await expect(preview).toBeVisible();
  await expect(preview.locator("h1")).toHaveText("論文メモ");
  await expect(preview.locator("strong")).toHaveText("概要");
  await expect(preview.locator("pre code")).toContainText("= Sample");
  await expect(preview.locator('a[href="https://example.com"]')).toBeVisible();

  // 生 HTML / script / javascript: URL が無害化されている
  await expect(preview.locator("script")).toHaveCount(0);
  await expect(preview.locator('a[href^="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean((window as { __xss?: boolean }).__xss))).toBe(false);

  // .typ に戻すと PDF プレビュー側へ戻る
  await page.locator('.file-name[data-path="main.typ"]').click();
  await expect(page.locator(".markdown-preview")).toHaveCount(0);
});
