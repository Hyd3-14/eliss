import type { Locator, Page } from "@playwright/test";
import { createThread, serializeThread, threadPath } from "../src/review";
import { expect, test } from "./fixtures";

const LAST = "The closing sentence sits on the second page.";
const FORMULA = "$ integral_0^1 (x^2 + 1) / (x + 2) dif x $";
// 先頭の行は組版で大文字になり、原稿の文字列と一致しない
const SOURCE = `#set page(width: 14cm, height: 20cm)
#set text(font: "New Computer Modern", size: 11pt, lang: "en")
#upper[generated words]

The first sentence is here. A *bold* claim follows
in the same paragraph.

Text before the displayed formula.

${FORMULA}

After the formula.
#pagebreak()
#v(14cm)
${LAST}
`;

const THREAD_ID = "thr-00000000000a";
const start = SOURCE.indexOf(LAST);
const thread = createThread({
  target: "main.typ",
  text: SOURCE,
  start,
  end: start + LAST.length,
  body: "結びを直してください",
  threadId: THREAD_ID,
});

const span = (page: Page, text: string | RegExp) =>
  page.locator(".textLayer span", { hasText: text }).first();
const trigger = (page: Page) => page.locator(".pdf-comment .comment-trigger");
const composer = (page: Page) =>
  page.locator(".pdf-comment").getByRole("form", { name: "選択範囲へのコメント" });
const marks = (page: Page) => page.locator(".pdf-highlight > div");

async function box(target: Locator) {
  return (await target.boundingBox())!;
}

async function drag(page: Page, from: Locator, to: Locator) {
  const [a, b] = [await box(from), await box(to)];
  await page.mouse.move(a.x + 0.5, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 0.5, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}

/** 示した箇所が、文字の位置に重なる */
async function expectMarked(page: Page, text: string) {
  await expect
    .poll(async () => {
      const [mark, target] = [await box(marks(page).first()), await box(span(page, text))];
      return Math.max(Math.abs(mark.x - target.x), Math.abs(mark.y - target.y));
    })
    .toBeLessThan(6);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.addInitScript(
    (files) => {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({ files, active: "main.typ", entry: "main.typ" }),
      );
      localStorage.setItem(
        "eliss-web:layout",
        JSON.stringify({ purpose: "compare", mode: "split", treeOpen: true, reviewOpen: true }),
      );
    },
    { "main.typ": SOURCE, [threadPath(THREAD_ID)]: serializeThread(thread) },
  );
  await page.goto("/");
  await expect(span(page, "GENERATED")).toBeVisible();
  await expect(page.locator(".pdf-page").first().locator(".textglide-overlay")).toBeAttached();
});

test("PDF の文を選んでコメントすると、エディタ・コメント欄・PDF に示す", async ({ page }) => {
  await drag(page, span(page, "The first sentence"), span(page, "paragraph."));
  await trigger(page).click();
  const textbox = composer(page).getByRole("textbox");
  await expect(textbox).toBeFocused();
  await expect(composer(page).getByRole("alert")).toHaveCount(0);
  await textbox.fill("PDF から付けたコメント");
  await composer(page).getByRole("button", { name: "保存" }).click();

  await expect(composer(page)).toBeHidden();
  const card = page.locator(".review-item.selected");
  await expect(card).toContainText("PDF から付けたコメント");
  await expect(card.locator("blockquote")).toHaveText(
    "The first sentence is here. A *bold* claim follows in the same paragraph.",
  );
  await expect(page.locator(".cm-review-selected").first()).toContainText("The first sentence");
  await expectMarked(page, "The first sentence");

  // 原稿の一部として保存され、読み込み直しても残る
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { files } = JSON.parse(localStorage.getItem("eliss-web:project")!);
        return Object.keys(files).filter((path) => path.startsWith(".review/threads/")).length;
      }),
    )
    .toBe(2);
});

test("入力中に原稿が変わっても下書きが残り、Escape で閉じる", async ({ page }) => {
  await drag(page, span(page, "Text before"), span(page, "formula."));
  await trigger(page).click();
  const textbox = composer(page).getByRole("textbox");
  await textbox.fill("書きかけ");

  const canvas = await page.locator(".pdf-page canvas").first().elementHandle();
  await page.locator(".cm-line", { hasText: "After the formula." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Added.");
  await expect.poll(() => canvas!.evaluate((element) => element.isConnected)).toBe(false);
  await expect(textbox).toHaveValue("書きかけ");

  await textbox.press("Escape");
  await expect(page.locator(".pdf-comment")).toHaveCount(0);
});

test("別行立ての数式は、一致しないことを示して原稿の数式の段落に付ける", async ({ page }) => {
  await drag(page, span(page, "∫"), span(page, /^d$/));
  await trigger(page).click();
  await expect(composer(page).getByRole("alert")).toContainText("完全には一致しない");
  await expect(composer(page).locator("blockquote")).toHaveText(FORMULA);
  await composer(page).getByRole("textbox").fill("式の範囲を確認");
  await composer(page).getByRole("button", { name: "保存" }).click();
  await expect(page.locator(".review-item.selected blockquote")).toHaveText(FORMULA);
});

test("原稿に対応が無い選択は、コメントを作らずエディタへ案内する", async ({ page }) => {
  await span(page, "GENERATED").dblclick();
  await trigger(page).click();
  await expect(page.locator(".pdf-comment").getByRole("alert")).toContainText("見つかりません");
  await expect(page.locator(".pdf-comment textarea")).toHaveCount(0);
  await page.getByRole("button", { name: "エディタで選ぶ" }).click();
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".pdf-comment")).toHaveCount(0);
  await expect(page.locator(".review-item")).toHaveCount(1);
});

test("コメントを選ぶと、PDF の該当箇所までスクロールして示し、倍率を変えても追従する", async ({
  page,
}) => {
  await expect(marks(page)).toHaveCount(0);
  await page.locator(`[data-thread-id="${THREAD_ID}"] .review-item-head`).click();
  await expect(marks(page).first()).toBeInViewport();
  await expectMarked(page, "The closing");
  const before = await box(marks(page).first());

  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "縮小" }).click();
  await expect.poll(async () => (await box(marks(page).first())).width).toBeLessThan(before.width);
  await expectMarked(page, "The closing");

  // 離れた所を見ていても、選び直すと戻る
  await page.getByRole("button", { name: "幅に合わせる" }).click();
  await page.locator(".pdf-scroll").evaluate((element) => (element.scrollTop = 0));
  await expect(marks(page).first()).not.toBeInViewport();
  await page.locator(`[data-thread-id="${THREAD_ID}"] .review-item-head`).click();
  await expect(marks(page).first()).toBeInViewport();
});
