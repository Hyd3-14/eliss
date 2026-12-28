import { existsSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { fulfillTlnet, TLNET_DIR, TLNET_URL } from "./tlnet";

const STATUS = '[role="status"]';

/** 一色だけの PNG。PDF に描かれたことを画素の色で確かめる */
function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array<Buffer>(height).fill(row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CHART = { name: "chart.png", mimeType: "image/png", buffer: solidPng(120, 80, [255, 0, 0]) };
const BIB = {
  name: "refs.bib",
  mimeType: "text/plain",
  buffer: Buffer.from(
    "@book{knuth, author = {Donald Knuth}, title = {The TeXbook}, year = {1984}, publisher = {Addison-Wesley}}\n",
  ),
};

/** プレビューの canvas に描かれた赤い画素の数 */
function redPixels(page: Page) {
  return page.evaluate(() => {
    let count = 0;
    for (const canvas of document.querySelectorAll<HTMLCanvasElement>(".pdf-page canvas")) {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 240 && data[i + 1]! < 20 && data[i + 2]! < 20) count++;
      }
    }
    return count;
  });
}

async function writeMain(page: Page, file: string, source: string) {
  await page.getByRole("button", { name: file, exact: true }).click();
  await page.locator(".cm-content").fill(source);
}

test("画像を入れて図を出す（#63）", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await page.getByRole("button", { name: "ファイル一覧を開く" }).click();
  await page.getByLabel("新しいファイルのパス").fill("figures/note.typ");
  await page.getByRole("button", { name: "追加" }).click();
  await page.getByRole("button", { name: "figures にファイルを追加" }).click();
  await expect(page.locator(".file-add-target")).toHaveText("追加先: figures/");
  await page.locator('input[type="file"]').setInputFiles(CHART);
  await expect(page.locator(".image-preview figcaption")).toContainText("chart.png・");
  await expect(page.locator(".image-preview img")).toBeVisible();
  await expect(page.locator(".editor-pane")).toBeHidden();

  await writeMain(page, "main.typ", '= 図\n\n#image("figures/chart.png", width: 60%)');
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect.poll(() => redPixels(page)).toBeGreaterThan(1000);

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("eliss-web:project")))
    .toContain("data:image/png;base64,");
  await page.reload();
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect.poll(() => redPixels(page)).toBeGreaterThan(1000);
});

test("文献を引く（#63）", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await page.getByRole("button", { name: "ファイル一覧を開く" }).click();
  await page.locator('input[type="file"]').setInputFiles(BIB);
  await expect(page.locator(".cm-content")).toContainText("@book{knuth");

  await writeMain(page, "main.typ", '= 引用\n\n本文で引く @knuth。\n\n#bibliography("refs.bib")');
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(".pdf-page")).toContainText("[1]");
  await expect(page.locator(".pdf-page")).toContainText("The TeXbook");
});

const TEX = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
\includegraphics[width=5cm]{chart.png}

Cite~\cite{knuth}.
\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

test("LaTeX でも画像と文献を参照できる（#63）", async ({ page }) => {
  test.skip(!existsSync(TLNET_DIR), `TeX Live スナップショットが無い: ${TLNET_DIR}`);
  await page.route(`**${TLNET_URL}**`, fulfillTlnet);
  await page.addInitScript((tex) => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({
        files: { "main.typ": "= Typst", "main.tex": tex },
        active: "main.tex",
        entry: "main.tex",
      }),
    );
  }, TEX);
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles([CHART, BIB]);
  const preview = page.locator(".pdf-page");
  await expect(preview).toContainText("[1]", { timeout: 110_000 });
  await expect(preview).toContainText("The TeXbook");
  await expect.poll(() => redPixels(page)).toBeGreaterThan(1000);
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});
