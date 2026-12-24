import type { PDFPageProxy } from "pdfjs-dist";

type Pdfjs = Pick<typeof import("pdfjs-dist"), "OPS" | "normalizeUnicode">;
type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type TextItem = Extract<TextContent["items"][number], { str: string }>;
type OperatorList = Awaited<ReturnType<PDFPageProxy["getOperatorList"]>>;

const SOFT_HYPHEN = "\u00AD";

interface Glyph {
  char: string;
  /** 文字の大きさを 1 とした幅 */
  width: number;
  /** 直前の文字と別のテキストオブジェクトにある */
  detached: boolean;
}

function readGlyphs({ OPS, normalizeUnicode }: Pdfjs, { fnArray, argsArray }: OperatorList) {
  const glyphs: Glyph[] = [];
  let detached = true;
  fnArray.forEach((fn, index) => {
    if (fn === OPS.beginText) detached = true;
    if (fn !== OPS.showText) return;
    for (const glyph of argsArray[index][0]) {
      if (typeof glyph?.unicode !== "string") continue;
      const { unicode } = glyph;
      // PDF.js が文字の層に入れない、見えない書式文字
      if (unicode !== SOFT_HYPHEN && /^\p{Cf}+$/u.test(unicode)) continue;
      for (const char of normalizeUnicode(unicode)) {
        glyphs.push({ char, width: glyph.width / 1000, detached });
        detached = false;
      }
    }
  });
  return glyphs;
}

/**
 * 描かれているのに文字の層から落ちたハイフンを、描画命令と照らして items へ戻す。
 * Typst はハイフンを U+00AD として書き出して正しい文字を ActualText に置くが、
 * PDF.js 6.5 は U+00AD を捨て、ActualText も読まない。
 */
export function restoreHyphens(
  pdfjs: Pdfjs,
  items: TextItem[],
  operators: OperatorList,
): TextItem[] {
  const glyphs = readGlyphs(pdfjs, operators);
  if (!glyphs.some(({ char }) => char === SOFT_HYPHEN)) return items;
  const isSpace = (index: number) => /\s/.test(glyphs[index]?.char ?? "");
  const isLetter = (index: number) => /\p{L}/u.test(glyphs[index]?.char ?? "");
  let next = 0;
  let restored = false;
  const result: TextItem[] = [];
  for (const item of items) {
    let str = "";
    let width = item.width;
    const restore = () => {
      str += "-";
      width += glyphs[next].width * item.height;
      restored = true;
      next++;
    };
    /** 直前の文字に続くハイフン。行末のハイフンは前後と離れて置かれる */
    const restoreTrailing = () => {
      while (glyphs[next]?.char === SOFT_HYPHEN) {
        const endsRun = glyphs[next + 1]?.detached ?? true;
        // shortcut: 位置は見ないので、語に挟まれた表のセルの「-」は前の語に付く。表のコピーが要るなら座標で分ける
        const atLineEnd = endsRun && isLetter(next - 1) && isLetter(next + 1);
        if (glyphs[next].detached && !atLineEnd) return;
        restore();
      }
    };
    for (const char of item.str) {
      if (/\s/.test(char)) {
        // ハイフンの幅を PDF.js が空白とみなしたもの
        if (restored && !isSpace(next)) continue;
        str += char;
        while (isSpace(next)) next++;
        restored = false;
        restoreTrailing();
        continue;
      }
      while (isSpace(next) || glyphs[next]?.char === SOFT_HYPHEN) {
        const startsRun = glyphs[next + 1]?.detached === false;
        if (glyphs[next].char === SOFT_HYPHEN && startsRun) restore();
        else next++;
      }
      // shortcut: 右から左の文字やページ外の文字があると並びが合わず、そのページでは何も戻さない。必要になったら途中から合わせ直す
      if (glyphs[next]?.char !== char) return items;
      str += char;
      next++;
      restored = false;
      restoreTrailing();
    }
    result.push({ ...item, str, width });
  }
  return result;
}

/** ページの文字。選択の文字範囲もこの items を基準にする */
export async function readText(pdfjs: Pdfjs, page: PDFPageProxy) {
  const [content, operators] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  const items = content.items.filter((item) => "str" in item);
  return { ...content, items: restoreHyphens(pdfjs, items, operators) };
}
