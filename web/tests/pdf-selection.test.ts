import { afterEach, expect, test, vi } from "vitest";
import * as textglide from "textglide";
import {
  canCopy,
  joinJapanese,
  splitParagraphs,
  startSelection,
  type PdfSelection,
} from "../src/pdf-selection";
import { restoreHyphens } from "../src/pdf-text";

type Pages = Parameters<typeof startSelection>[2];
type Items = Parameters<typeof restoreHyphens>[1];

const WIDTH = 200;
const HEIGHT = 100;

/** 1行に1つの文字列を、左上から 12pt 間隔で並べたページ */
function page(lines: string[]): Pages[number] {
  return {
    getTextContent: async () => ({
      items: lines.map((str, index) => ({
        str,
        dir: "ltr",
        width: str.length * 5,
        height: 10,
        transform: [10, 0, 0, 10, 20, HEIGHT - 20 - index * 12],
        fontName: "f",
        hasEOL: index < lines.length - 1,
      })),
      styles: {},
      lang: null,
    }),
    getViewport: () => ({ width: WIDTH, height: HEIGHT, transform: [1, 0, 0, -1, 0, HEIGHT] }),
  } as unknown as Pages[number];
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  document.body.replaceChildren();
});

function start(pages: Pages) {
  const onSelect = vi.fn<(selection: PdfSelection | null) => void>();
  const scroller = document.createElement("div");
  document.body.append(scroller);
  const selection = startSelection(textglide, scroller, pages, onSelect);
  stop = selection.stop;
  return { controller: selection.controller, onSelect };
}

test("選択すると、本文と、ページごとの矩形と文字範囲を受け取る", async () => {
  const { controller, onSelect } = start([page(["A para-", "graph here"]), page(["Next page"])]);
  controller.selectAll();
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalled());

  const selection = onSelect.mock.lastCall![0]!;
  expect(selection.text).toContain("A paragraph here");
  expect(selection.text).toContain("Next page");
  expect(selection.incompletePages).toEqual([]);
  expect(selection.pages.map(({ page }) => page)).toEqual([1, 2]);
  // 1行目の7文字と改行、2行目の10文字
  expect(selection.pages[0].ranges[0].start).toBe(0);
  expect(selection.pages[0].ranges.at(-1)!.end).toBe(18);
  for (const { rects } of selection.pages) {
    expect(rects.length).toBeGreaterThan(0);
    for (const { x, y, width, height } of rects) {
      expect(Math.min(x, y, width, height)).toBeGreaterThanOrEqual(0);
      expect(Math.max(x + width, y + height)).toBeLessThanOrEqual(1);
    }
  }
  // DOM や getter を含まず、そのまま保存できる
  expect(structuredClone(selection)).toEqual(selection);
});

test("選択を消すと null を受け取る", async () => {
  const { controller, onSelect } = start([page(["text"])]);
  controller.selectAll();
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalled());
  controller.clear();
  expect(onSelect).toHaveBeenLastCalledWith(null);
});

test("制限の無い PDF とコピーを許した PDF だけをコピーできるとみなす", () => {
  expect(canCopy(null)).toBe(true);
  expect(canCopy(new Set([0x04, 0x10]))).toBe(true);
  expect(canCopy(new Set([0x04]))).toBe(false);
  expect(canCopy(new Set())).toBe(false);
});

test("和文の折り返しに入った空白だけを詰める", () => {
  expect(joinJapanese("右 側に PDF として、 表示する。\n\n次の English words")).toBe(
    "右側に PDF として、表示する。\n\n次の English words",
  );
});

test("文字の箱が高く測られてつながった段落を、文字の大きさから分け直す", () => {
  const layout = (height: number) =>
    textglide.buildPageLayout(
      1,
      ["First line", "second line.", "Next paragraph"].map((text, index) => ({
        itemIndex: index,
        text,
        // 行送り 1.3em、段落の間 1.86em
        rect: { x: 0.1, y: [0.1, 0.126, 0.1632][index], width: 0.5, height },
      })),
    );
  const measured = layout(0.025);
  expect(measured.paragraphs).toHaveLength(1);
  splitParagraphs(measured, layout(0.02));
  expect(measured.paragraphs.map(({ runIndices }) => runIndices)).toEqual([[0, 1], [2]]);
  expect(textglide.extractSliceText(measured, 0, 0, 2, 14).text).toBe(
    "First line second line.\n\nNext paragraph",
  );
});

const pdfjs = {
  OPS: { beginText: 1, showText: 2 },
  normalizeUnicode: (text: string) => text.normalize("NFKC"),
} as unknown as Parameters<typeof restoreHyphens>[0];

/** 引数1つがテキストオブジェクト1つ。~ は PDF.js が捨てる U+00AD のハイフン */
function restore(objects: string[], texts: string[]) {
  const operators = {
    fnArray: objects.flatMap(() => [1, 2]),
    argsArray: objects.flatMap((text) => [
      null,
      [[...text].map((char) => ({ unicode: char === "~" ? "\u00AD" : char, width: 300 }))],
    ]),
  } as unknown as Parameters<typeof restoreHyphens>[2];
  const items = texts.map((str) => ({ str, width: 100, height: 10 })) as unknown as Items;
  const restored = restoreHyphens(pdfjs, items, operators);
  return {
    texts: restored.map((item) => item.str),
    widths: restored.map((item) => item.width),
    unchanged: restored === items,
  };
}

test("行末のハイフンを前の行へ戻し、幅も足す", () => {
  const { texts, widths } = restore(["the re", "~", "sponse"], ["the re", "", "sponse"]);
  expect(texts).toEqual(["the re-", "", "sponse"]);
  expect(widths).toEqual([103, 100, 100]);
});

test("語中のハイフンを戻し、代わりに入った空白を除く", () => {
  expect(restore(["a well~known ﬁx"], ["a well", " ", "known fix"]).texts).toEqual([
    "a well-",
    "",
    "known fix",
  ]);
});

test("負号やオプションのハイフンは、後ろの文字に付ける", () => {
  expect(restore(["3", "~5", "a ~~b"], ["3", "5", "a b"]).texts).toEqual(["3", "-5", "a --b"]);
});

test("描画命令と文字の並びが合わないページは変えない", () => {
  expect(restore(["cba~"], ["abc"]).unchanged).toBe(true);
  expect(restore(["abc"], ["abc"]).unchanged).toBe(true);
});
