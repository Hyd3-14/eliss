import { expect, test } from "./fixtures";

const TEX_MAIN = String.raw`\documentclass[lualatex]{jlreq}
\begin{document}
\section{はじめに}\label{sec:intro}
% コメント行
これは \textbf{重要な} 結果です。次の文です。
\end{document}
`;

test("LaTeX 原稿でコメントを作成し、Suggestion を 1 クリックで採用できる", async ({ page }) => {
  const quote = String.raw`これは \textbf{重要な} 結果です。`;
  const suggestion = String.raw`これは \textbf{極めて重要な} 結果です。`;
  const thread = {
    version: 1,
    id: "thr-00000000000e",
    target: "main.tex",
    anchor: {
      type: "TextQuoteSelector",
      exact: quote,
      prefix: TEX_MAIN.slice(0, TEX_MAIN.indexOf(quote)),
      suffix: "次の文です。\n",
    },
    position: {
      start: TEX_MAIN.indexOf(quote),
      end: TEX_MAIN.indexOf(quote) + quote.length,
      line: 5,
    },
    status: "open",
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:00Z",
    comments: [
      {
        id: "cmt-00000000000e",
        author: "reviewer",
        created_at: "2026-12-29T00:00:00Z",
        body: "表現を強めてください",
        suggestion,
      },
    ],
  };

  await page.addInitScript(
    (files) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files, active: "main.tex", entry: "main.tex" }),
      );
    },
    {
      "main.typ": "= Typst\n",
      "main.tex": TEX_MAIN,
      ".review/threads/thr-00000000000e.json": JSON.stringify(thread),
    },
  );
  await page.goto("/");
  await page.locator(".open-comments").click();

  // Suggestion を 1 クリック採用すると .tex 原稿が置換され、解決状態になる
  await page.getByRole("button", { name: "採用" }).click();
  await expect(page.locator(".cm-content")).toContainText(suggestion);
  await expect(page.locator(".review-item.status-resolved")).toBeVisible();

  // エディタ上で .tex 行を選んで新規コメントを作成できる
  const line = page.locator(".cm-line", { hasText: "次の文です。" });
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.locator(".comment-trigger").click();
  const composer = page.getByRole("form", { name: "選択範囲へのコメント" });
  await composer.getByRole("textbox").fill("LaTeX 本文へのコメント");
  await composer.getByRole("button", { name: "保存" }).click();

  await expect(composer).toBeHidden();
  await expect(page.locator(".review-item.selected")).toContainText("LaTeX 本文へのコメント");
});
