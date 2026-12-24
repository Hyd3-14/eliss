import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import type { PdfSelection } from "../src/pdf-selection";
import { DEV_URL } from "../playwright.config";
import { expect, test } from "./fixtures";
import type * as SelectionPage from "./pdf-selection-page";

// 2段組みの左段に、行末で必ずハイフン分割される段落、短い行、数式を置く
const SOURCE = `#set page(paper: "a4", columns: 2)
#set text(font: "New Computer Modern", size: 10pt, lang: "en", hyphenate: true)
#set par(justify: true)
Alpha internationalization responsibilities characterization misunderstanding
incomprehensibility telecommunications omega.

Short line.

$ integral_0^1 (x^2 + 1) / (x + 2) dif x = sum_(k=0)^n sqrt(a_k) $

After the formula.
#colbreak()
Right column text stays outside of the selection. #lorem(60)
#pagebreak()
Second page text.
`;
const PARAGRAPH =
  "Alpha internationalization responsibilities characterization misunderstanding incomprehensibility telecommunications omega.";

const span = (page: Page, text: string) =>
  page.locator(".textLayer span", { hasText: text }).first();
const outline = (page: Page) => page.locator(".textglide-overlay path[d]");

async function drag(page: Page, from: [number, number], ...to: [number, number][]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  for (const point of to) await page.mouse.move(...point, { steps: 8 });
  await page.mouse.up();
}

async function edge(target: Locator, side: "start" | "end"): Promise<[number, number]> {
  const box = (await target.boundingBox())!;
  return [side === "start" ? box.x + 0.5 : box.x + box.width - 0.5, box.y + box.height / 2];
}

async function copy(page: Page): Promise<string> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.press("Control+c");
  return page.evaluate(() => navigator.clipboard.readText());
}

test.describe("エディタのプレビュー", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.addInitScript((source) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files: { "main.typ": source }, active: "main.typ", entry: "main.typ" }),
      );
    }, SOURCE);
    await page.goto("/");
    await expect(span(page, "Alpha")).toBeVisible();
    await expect(page.locator(".pdf-page").first().locator(".textglide-overlay")).toBeAttached();
  });

  test("折り返した段落を選ぶと、1つの輪郭で示し、ハイフンと改行をつないでコピーする", async ({
    page,
  }) => {
    await drag(
      page,
      await edge(span(page, "Alpha"), "start"),
      await edge(span(page, "omega."), "end"),
    );
    await expect(outline(page)).toHaveCount(1);
    // 原稿が、行末のハイフンを含む組み方になっている
    await expect(page.locator(".textLayer span", { hasText: /\p{L}-$/u })).not.toHaveCount(0);
    expect(await copy(page)).toBe(PARAGRAPH);
  });

  test("短い行の右の空白を通っても選択が続き、隣の段は入らない", async ({ page }) => {
    const [x, y] = await edge(span(page, "Short line."), "end");
    await drag(
      page,
      await edge(span(page, "Alpha"), "start"),
      [x + 60, y],
      await edge(span(page, "After the formula."), "end"),
    );
    await expect(outline(page)).toHaveCount(1);
    const text = await copy(page);
    // 段落は空行で分かれ、数式は文字として入り、右の段は入らない
    const paragraphs = text.split("\n\n");
    expect(paragraphs.slice(0, 2)).toEqual([PARAGRAPH, "Short line."]);
    expect(paragraphs.slice(2, -1).join()).toContain("∫");
    expect(paragraphs.at(-1)).toBe("After the formula.");
  });

  test("フォーカスの枠は、押したときには出さず、キーボードで移ったときに出す", async ({ page }) => {
    const preview = page.getByRole("region", { name: "PDFプレビュー" });
    await page.locator(".cm-content").click();
    await span(page, "Alpha").click();
    await expect(preview).toBeFocused();
    await expect(preview).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(preview).toBeFocused();
    await expect(preview).toHaveCSS("outline-style", "solid");
  });

  test("倍率を変えても選択が残り、同じ文字列をコピーできる", async ({ page }) => {
    await drag(
      page,
      await edge(span(page, "Alpha"), "start"),
      await edge(span(page, "omega."), "end"),
    );
    const canvas = await page.locator(".pdf-page canvas").first().elementHandle();
    await page.getByRole("button", { name: "縮小" }).click();
    await expect.poll(() => canvas!.evaluate((element) => element.isConnected)).toBe(false);
    await expect(outline(page)).toHaveCount(1);
    await page.getByRole("region", { name: "PDFプレビュー" }).focus();
    expect(await copy(page)).toBe(PARAGRAPH);
  });
});

test.describe("選択結果の通知", () => {
  const open = async (page: Page, source: string | number[]) => {
    const url = `${DEV_URL}/pdf-selection-blank`;
    await page.route(url, (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><body>" }),
    );
    await page.goto(url);
    await page.evaluate(async (input) => {
      const path = "/e2e/pdf-selection-page.tsx";
      const { mountViewer } = (await import(path)) as typeof SelectionPage;
      (window as unknown as { selections: unknown }).selections = await mountViewer(input);
    }, source);
  };
  const selections = (page: Page) =>
    page.evaluate(() => (window as unknown as { selections: (PdfSelection | null)[] }).selections);

  test("選び終えると本文と位置を1度だけ通知し、クリックで消すと null を通知する", async ({
    page,
  }) => {
    await open(page, SOURCE);
    await expect(page.locator(".pdf-page").first().locator(".textglide-overlay")).toBeAttached();
    const start = span(page, "Alpha");
    const end = span(page, "omega.");
    await drag(page, await edge(start, "start"), await edge(end, "end"));
    const selected = (await selections(page)).filter((selection) => selection !== null);
    expect(selected).toHaveLength(1);
    expect(selected[0]).toMatchObject({ text: PARAGRAPH, incompletePages: [] });
    expect(selected[0].pages).toHaveLength(1);
    const { page: number, rects, ranges } = selected[0].pages[0];
    expect(number).toBe(1);
    expect(ranges[0].start).toBe(0);

    // 矩形はページに対する割合で、選んだ行に重なる
    const sheet = (await page.locator(".pdf-page").first().boundingBox())!;
    const first = (await start.boundingBox())!;
    const last = (await end.boundingBox())!;
    const top = sheet.y + Math.min(...rects.map((rect) => rect.y)) * sheet.height;
    const bottom = sheet.y + Math.max(...rects.map((rect) => rect.y + rect.height)) * sheet.height;
    expect(Math.abs(top - first.y)).toBeLessThan(first.height);
    expect(Math.abs(bottom - (last.y + last.height))).toBeLessThan(last.height);

    await start.click();
    expect((await selections(page)).at(-1)).toBeNull();
  });

  test("和文の段落を4回クリックで選び、折り返しに空白を入れずに受け取る", async ({ page }) => {
    const first =
      "一つ目の段落は、二段組みの欄の幅で何度も折り返すように、少し長めの文を続けて書いておく。";
    await open(
      page,
      `#set page(columns: 2)\n#set text(lang: "ja")\n#set par(justify: true)\n${first}\n\n二つ目の段落。\n`,
    );
    await expect(page.locator(".textglide-overlay")).toBeAttached();
    const [x, y] = await edge(page.locator(".textLayer span").first(), "end");
    for (let i = 0; i < 4; i++) await page.mouse.click(x, y);
    expect((await selections(page)).at(-1)!.text).toBe(first);
  });

  test("全選択は、まだ描いていないページの文字も含む", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 200 });
    await open(page, SOURCE + "#pagebreak()\nThird page text.\n#pagebreak()\nLast page text.");
    await expect(page.locator(".pdf-page").first().locator(".textglide-overlay")).toBeAttached();
    await expect(page.locator(".pdf-page").last().locator(".textLayer")).toHaveCount(0);
    await page.getByRole("region", { name: "PDFプレビュー" }).focus();
    await page.keyboard.press("Control+a");
    await expect
      .poll(async () => (await selections(page)).at(-1)?.pages.map((entry) => entry.page))
      .toEqual([1, 2, 3, 4]);
    expect((await selections(page)).at(-1)!.text).toContain("Last page text.");
  });

  test("コピーを禁じた PDF では textglide を使わず、選択を通知しない", async ({ page }) => {
    const pdf = readFileSync(new URL("./copy-forbidden.pdf", import.meta.url));
    await open(page, [...pdf]);
    const text = span(page, "Copying is not allowed");
    await expect(text).toBeVisible();
    await expect(page.locator(".pdf-page canvas")).toBeVisible();
    await text.dblclick({ position: { x: 5, y: 5 } });
    expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe("Copying");
    await expect(page.locator(".textglide-overlay")).toHaveCount(0);
    await expect(page.locator("[data-textglide-owning]")).toHaveCount(0);
    expect(await selections(page)).toEqual([]);
  });
});
