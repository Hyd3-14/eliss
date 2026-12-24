import { existsSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { fulfillTlnet, TLNET_DIR, TLNET_URL } from "./tlnet";

// ビルド済みの画面で LaTeX 原稿を編集する。コンパイラ単体の確認は tex.spec.ts にある。
test.skip(!existsSync(TLNET_DIR), `TeX Live スナップショットが無い: ${TLNET_DIR}`);

const STATUS = '[role="status"]';
const PDF_PAGE = ".pdf-page";
const MAIN = String.raw`\documentclass[lualatex]{jlreq}
\begin{document}
\input{sections/intro}
\end{document}
`;

test.beforeEach(async ({ page }) => {
  await page.route(`**${TLNET_URL}**`, fulfillTlnet);
});

async function openTexProject(page: Page, intro: string) {
  await page.addInitScript(
    (files) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files, active: "sections/intro.tex", entry: "main.tex" }),
      );
    },
    { "main.typ": "= Typst", "main.tex": MAIN, "sections/intro.tex": intro },
  );
  await page.goto("/");
}

test("LaTeX に切り替えると main.tex ができ、進捗のあとに PDF が出る", async ({ page }) => {
  const tlnetRequestTypes = new Set<string>();
  page.on("request", (request) => {
    if (request.url().includes(TLNET_URL)) tlnetRequestTypes.add(request.resourceType());
  });
  await page.goto("/");
  await page.getByRole("combobox", { name: "コンパイル対象" }).selectOption("main.tex");
  await expect(page.getByRole("button", { name: "main.tex", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.locator(STATUS)).toHaveText("パッケージを取得中…");
  await expect(page.locator(".status-detail")).not.toBeEmpty();
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(".diagnostics li")).toHaveCount(0);
  await expect(page.locator(PDF_PAGE)).toHaveCount(1);
  await expect(page.locator(PDF_PAGE)).toContainText("LaTeX のサンプル原稿");
  // SharedArrayBuffer 経路はメインスレッドの fetch、フォールバックは Worker の同期 XHR で取得する
  expect([...tlnetRequestTypes]).toEqual(["fetch"]);

  // 再読み込み後も LaTeX の原稿として開く
  await page.reload();
  await expect(page.getByRole("combobox", { name: "コンパイル対象" })).toHaveValue("main.tex");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  // Typst の原稿は残っていて、切り替えるとそのまま動く
  await page.getByRole("button", { name: "main.typ", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "コンパイル対象" })).toHaveValue("main.typ");
  await expect(page.locator(".cm-content")).toContainText("#set document");
  await expect(page.locator(PDF_PAGE)).toContainText("おわりに");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});

test("\\input で取り込むファイルを編集すると、プレビューに反映される", async ({ page }) => {
  await openTexProject(page, "導入です。\n");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(PDF_PAGE)).toHaveCount(1);

  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\\newpage\n次のページです。\n");
  await expect(page.locator(STATUS)).toHaveText("コンパイル中…");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(PDF_PAGE)).toHaveCount(2);
});

test("未定義の命令はファイルと行つきの診断になり、PDF も表示される", async ({ page }) => {
  await openTexProject(page, "導入です。\n\\undefinedcommand\n");
  await expect(page.locator(STATUS)).toHaveText(/^エラー \d+件$/);
  await expect(page.locator(".diagnostics li.severity-error").first()).toContainText(
    /sections\/intro\.tex 2行 1列.*\\undefinedcommand/,
  );
  await expect(page.locator(".cm-lint-marker-error").first()).toBeVisible();
  await expect(page.locator(PDF_PAGE)).toHaveCount(1);
});

test("サブディレクトリの単体の .tex を対象にしてプレビューできる（#98）", async ({ page }) => {
  // main.tex は取り込まないため、chapters/one.tex はそれだけで完結する文書にする
  const doc = (body: string) =>
    `\\documentclass[lualatex]{jlreq}\n\\begin{document}\n${body}\n\\end{document}\n`;
  await page.addInitScript(
    (files) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files, active: "main.tex", entry: "main.tex" }),
      );
    },
    {
      "main.typ": "= Typst",
      "main.tex": doc("本文です。"),
      "chapters/one.tex": doc("単体の章です。\\newpage 2ページ目です。"),
    },
  );
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(PDF_PAGE)).toHaveCount(1);

  await page.getByRole("button", { name: "chapters/one.tex をコンパイル対象にする" }).click();
  await expect(page.locator(PDF_PAGE)).toHaveCount(2);
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});
