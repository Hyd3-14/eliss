import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const STATUS = '[role="status"]';
const SOURCE = ["First", "Second", "Third", "Fourth"]
  .map((name) => `= ${name} page\n#lorem(200)`)
  .join("\n#pagebreak()\n");

const scroller = (page: Page) => page.getByRole("region", { name: "PDFプレビュー" });
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "PDFの表示" });
const pageCount = (page: Page) => toolbar(page).locator(".pdf-page-count");
const zoom = (page: Page) => toolbar(page).locator(".pdf-zoom");
const click = (page: Page, name: string) => toolbar(page).getByRole("button", { name }).click();
const scrollTop = (page: Page) => scroller(page).evaluate((element) => element.scrollTop);

/** 2ページ目を 125% にし、ページの途中までスクロールする */
async function openSecondPageAt125(page: Page) {
  await click(page, "次のページ");
  await expect(pageCount(page)).toHaveText("2 / 4");
  while ((await zoom(page).textContent()) !== "125%") {
    const percent = parseInt((await zoom(page).textContent())!, 10);
    await click(page, percent < 125 ? "拡大" : "縮小");
  }
  await scroller(page).evaluate((element) => {
    element.scrollTop += 150;
  });
  await expect(pageCount(page)).toHaveText("2 / 4");
}

/** 1ページ目の本文の先頭に1文字足す */
async function typeOneCharacter(page: Page) {
  await page.locator(".cm-line").nth(1).click();
  await page.keyboard.press("Home");
  await page.keyboard.type("Z");
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.addInitScript((source) => {
    if (localStorage.getItem("eliss-web:project") !== null) return;
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files: { "main.typ": source }, active: "main.typ", entry: "main.typ" }),
    );
  }, SOURCE);
  await page.goto("/");
  await expect(pageCount(page)).toHaveText("1 / 4");
});

test("複数ページを canvas と選択できる文字で描画し、離れたページは近づいたときに描く", async ({
  page,
}) => {
  const pages = page.locator(".pdf-page");
  await expect(pages).toHaveCount(4);
  await expect(pages.first().locator("canvas")).toBeVisible();
  await expect(pages.first()).toContainText("First page");
  await expect(pages.last().locator("canvas")).toHaveCount(0);

  // 文字の層が、描かれた文字と同じ大きさで重なる
  const word = pages.first().locator(".textLayer span", { hasText: "First page" });
  await word.dblclick({ position: { x: 5, y: 5 } });
  expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe("First");

  await scroller(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(pageCount(page)).toHaveText("4 / 4");
  await expect(pages.last().locator("canvas")).toBeVisible();
  await expect(pages.last()).toContainText("Fourth page");
  await expect(pages.first().locator("canvas")).toHaveCount(0);
});

test.describe("高解像度の画面", () => {
  test.use({ deviceScaleFactor: 2 });

  test("画素密度に合わせて描画する", async ({ page }) => {
    const canvas = page.locator(".pdf-page canvas").first();
    const ratio = () =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).width / element.clientWidth);
    await expect.poll(ratio).toBeCloseTo(2, 2);
    await click(page, "拡大");
    await expect.poll(ratio).toBeCloseTo(2, 2);
  });
});

test("2ページ目を125%で見ながら1文字編集しても、位置と倍率が保たれ、白い画面を挟まない", async ({
  page,
}) => {
  await openSecondPageAt125(page);
  const before = await scrollTop(page);

  // 差し替えを毎フレーム監視し、見えているページに canvas が無い瞬間を数える
  await scroller(page).evaluate((element) => {
    const record = window as unknown as { blankFrames: number };
    record.blankFrames = 0;
    const watch = () => {
      const box = element.getBoundingClientRect();
      const blank = [...element.querySelectorAll(".pdf-page")].some((slot) => {
        const { top, bottom } = slot.getBoundingClientRect();
        return bottom > box.top && top < box.bottom && !slot.querySelector("canvas");
      });
      if (blank || !element.querySelector(".pdf-page")) record.blankFrames++;
      requestAnimationFrame(watch);
    };
    watch();
  });
  const link = page.locator("a[download]");
  const oldPdf = (await link.getAttribute("href"))!;
  const oldPage = await page.locator(".pdf-page").first().elementHandle();
  await typeOneCharacter(page);
  await expect(link).not.toHaveAttribute("href", oldPdf);
  await expect.poll(() => oldPage!.evaluate((element) => element.isConnected)).toBe(false);
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  expect(Math.abs((await scrollTop(page)) - before)).toBeLessThanOrEqual(2);
  await expect(pageCount(page)).toHaveText("2 / 4");
  await expect(zoom(page)).toHaveText("125%");
  expect(
    await page.evaluate(() => (window as unknown as { blankFrames: number }).blankFrames),
  ).toBe(0);

  // 表示しているのは編集後の PDF
  await click(page, "前のページ");
  await expect(page.locator(".pdf-page").first()).toContainText("ZLorem");
});

test("プレビューを隠している間に再コンパイルしても、戻したときに位置と倍率が保たれる", async ({
  page,
}) => {
  await openSecondPageAt125(page);
  const before = await scrollTop(page);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitemradio", { name: "エディタのみ" }).click();
  const oldPage = await page.locator(".pdf-page").first().elementHandle();
  await typeOneCharacter(page);
  await expect.poll(() => oldPage!.evaluate((element) => element.isConnected)).toBe(false);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitemradio", { name: "分割" }).click();
  await expect(page.locator(".pdf-page").nth(1).locator("canvas")).toBeVisible();
  expect(Math.abs((await scrollTop(page)) - before)).toBeLessThanOrEqual(2);
  await expect(pageCount(page)).toHaveText("2 / 4");
  await expect(zoom(page)).toHaveText("125%");
});

test("幅に合わせる・ページ全体は、ペインの大きさに追従する", async ({ page }) => {
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const fitsWidth = async () => {
    const gap = (await box(".pdf-scroll")).width - (await box(".pdf-page")).width;
    return gap >= 32 && gap < 60;
  };
  await expect.poll(fitsWidth).toBe(true);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect.poll(fitsWidth).toBe(true);

  await click(page, "ページ全体");
  await click(page, "次のページ");
  await expect(pageCount(page)).toHaveText("2 / 4");
  const scroll = await box(".pdf-scroll");
  const second = (await page.locator(".pdf-page").nth(1).boundingBox())!;
  expect(second.y).toBeGreaterThanOrEqual(scroll.y);
  expect(second.y + second.height).toBeLessThanOrEqual(scroll.y + scroll.height);
});

test("最後のページまで、ボタンだけで順に移動できる", async ({ page }) => {
  // 複数のページが同時に見える倍率まで縮める
  while ((await zoom(page).textContent()) !== "25%") await click(page, "縮小");
  for (const expected of ["2 / 4", "3 / 4", "4 / 4"]) {
    await click(page, "次のページ");
    await expect(pageCount(page)).toHaveText(expected);
  }
  await expect(toolbar(page).getByRole("button", { name: "次のページ" })).toBeDisabled();
});
