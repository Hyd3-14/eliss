import type { FrameBounds, NormalizedRect, PageDomIndex, PageLayout } from "textglide";
import { normalize } from "./assist";
import { originalRange, type PdfRange } from "./pdf-source";

export type TextItems = readonly { str: string }[];

export function textOf(items: TextItems): string {
  return items.map(({ str }) => str).join("");
}

/**
 * ページ内の範囲を囲む矩形。ページに対する割合なので、表示倍率に依存しない。
 * dom と frame を渡すと、表示中の文字の幅に合わせる。
 */
export function highlightRects(
  { computePageHighlightRects }: Pick<typeof import("textglide"), "computePageHighlightRects">,
  items: TextItems,
  layout: PageLayout,
  { start, end }: Pick<PdfRange, "start" | "end">,
  dom?: PageDomIndex,
  frame?: FrameBounds,
): NormalizedRect[] {
  const text = textOf(items);
  const { from, to } = originalRange(text, normalize(text).at, start, end);

  // 読む順に続く run をまとめて渡し、行の中の語間に隙間を作らない
  const slices: { run: number; from: number; lastRun: number; to: number }[] = [];
  let offset = 0;
  const parts = items.flatMap(({ str }, index) => {
    const base = offset;
    offset += str.length;
    const run = layout.itemToRun.get(index);
    const part = { from: Math.max(from - base, 0), to: Math.min(to - base, str.length) };
    return run !== undefined && part.from < part.to ? [{ run, ...part }] : [];
  });
  for (const part of parts.sort((a, b) => a.run - b.run)) {
    const last = slices.at(-1);
    if (last?.lastRun === part.run - 1) {
      last.lastRun = part.run;
      last.to = part.to;
    } else {
      slices.push({ run: part.run, from: part.from, lastRun: part.run, to: part.to });
    }
  }
  return slices.flatMap((slice) =>
    computePageHighlightRects(
      layout,
      slice.run,
      slice.from,
      slice.lastRun,
      slice.to,
      layout.viewportSize,
      dom,
      frame,
    ),
  );
}
