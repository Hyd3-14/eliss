import * as textglide from "textglide";
import { describe, expect, it } from "vitest";
import { normalize } from "../src/assist";
import { highlightRects } from "../src/pdf-highlight";
import { locateInPdf, locateSelection, type Quote } from "../src/pdf-source";

const quote = (exact: string, prefix = "", suffix = ""): Quote => ({ exact, prefix, suffix });

const SOURCE = `= はじめに

これは *強調* を含む最初の段落で、
途中で改行している。

数式の前の文章はここで終わる。

$ integral_0^1 x^2 dif x = 1/3 $

変数 $x_1$ は時刻を表し、@tanaka の定義に従って更新される。

同じ文です。その一つ目。

同じ文です。その二つ目。
`;

describe("PDF の選択から原稿の範囲を探す", () => {
  const locate = (selection: Quote, files: Record<string, string> = { "main.typ": SOURCE }) => {
    const found = locateSelection(files, Object.keys(files), selection);
    return found && { ...found, text: files[found.path].slice(found.from, found.to) };
  };

  it("記法と改行をまたいで、原稿の文字列に一致させる", () => {
    expect(locate(quote("これは強調を含む最初の段落で、途中で改行している。"))).toMatchObject({
      path: "main.typ",
      exact: true,
      text: "これは *強調* を含む最初の段落で、\n途中で改行している。",
    });
  });

  it("同じ文字列が複数あるときは、前後の文脈で見分ける", () => {
    const found = locate(quote("同じ文です。", "その一つ目。", "その二つ目。"))!;
    expect(found).toMatchObject({ exact: true, from: SOURCE.lastIndexOf("同じ文です。") });
  });

  it("文脈でも見分けられない文字列には、対象を決めない", () => {
    expect(locate(quote("同じ文です。"))).toBeUndefined();
  });

  it("数式や引用番号を含んで一致しないときは、その段落を一致ではないものとして返す", () => {
    expect(locate(quote("変数𝑥1は時刻を表し、[1]の定義に従って更新される。"))).toMatchObject({
      exact: false,
      text: "変数 $x_1$ は時刻を表し、@tanaka の定義に従って更新される。",
    });
  });

  it("別行立ての数式だけを選ぶと、直前の文に続く段落を返す", () => {
    const found = locate(quote("∫01𝑥2d𝑥=13", "数式の前の文章はここで終わる。", "変数𝑥1は"));
    expect(found).toMatchObject({ exact: false, text: "$ integral_0^1 x^2 dif x = 1/3 $" });
  });

  it("短い文字列が偶然一致しても、文脈が合わなければ対象にしない", () => {
    const files = { "main.typ": "#set page(margin: 13mm)\n\n本文です。\n" };
    expect(locate(quote("13", "上の式は", "になる"), files)).toBeUndefined();
  });

  it("原稿に無い文字列には、対象を決めない", () => {
    expect(locate(quote("どこにも書いていない文章を選んだ場合"))).toBeUndefined();
    expect(locate(quote(" \n "))).toBeUndefined();
  });

  it("取り込んだ別のファイルからも探し、文脈の合うファイルを選ぶ", () => {
    const files = {
      "main.typ": '#include "a.typ"\n\n共通の一文を書いておく。',
      "a.typ": "章の冒頭。共通の一文を書いておく。続き。",
    };
    const found = locate(quote("共通の一文を書いておく。", "章の冒頭。", "続き。"), files);
    expect(found).toMatchObject({ path: "a.typ", exact: true });
  });

  it("サロゲートペアで終わる範囲を、文字の途中で切らない", () => {
    const files = { "main.typ": "吉野家ではなく正しくは𠮷野と書く𠮷。" };
    expect(locate(quote("正しくは𠮷野と書く𠮷"), files)!.text).toBe("正しくは𠮷野と書く𠮷");
  });
});

describe("原稿の引用から PDF の範囲を探す", () => {
  const PAGES = [
    "1 はじめに同じ文です。一つ目。ページの終わ",
    "りまで続く文。同じ文です。二つ目。",
  ];
  const texts = (anchor: Quote, pages = PAGES) =>
    locateInPdf(pages, anchor).map(({ page, start, end }) => [
      page,
      normalize(pages[page]).value.slice(start, end),
    ]);

  it("ページをまたぐ引用は、ページごとの範囲に分ける", () => {
    expect(texts(quote("ページの終わりまで続く文。"))).toEqual([
      [0, "ページの終わ"],
      [1, "りまで続く文。"],
    ]);
  });

  it("同じ文字列は、前後の文脈が合う方だけを返す", () => {
    expect(texts(quote("同じ文です。", "続く文。\n\n", "二つ目。"))).toEqual([[1, "同じ文です。"]]);
  });

  it("数式を含む引用は、一致する部分だけを返す", () => {
    const pages = ["ここで、変数𝑥2は時刻を表す。次の文は一致する。無関係な文。"];
    expect(texts(quote("ここで、変数 $x^2$ は時刻を表す。次の文は一致する。"), pages)).toEqual([
      [0, "ここで、変数"],
      [0, "は時刻を表す。"],
      [0, "次の文は一致する。"],
    ]);
  });

  it("PDF に無い引用では何も返さない", () => {
    expect(texts(quote('#image("a.png")'))).toEqual([]);
    expect(texts(quote("どこにも無い文章"))).toEqual([]);
  });
});

describe("ハイライトの矩形", () => {
  const items = ["Alpha beta", "gamma delta"].map((str, index) => ({
    str,
    dir: "ltr",
    width: str.length * 5,
    height: 10,
    transform: [10, 0, 0, 10, 20, 80 - index * 12],
    fontName: "f",
    hasEOL: index === 0,
  }));
  // 倍率の違いは viewport に出る
  const rects = (scale: number) => {
    const layout = textglide.buildPageLayoutFromTextContent(
      1,
      { items, styles: {} },
      {
        width: 200 * scale,
        height: 100 * scale,
        transform: [scale, 0, 0, -scale, 0, 100 * scale],
      },
    );
    const [range] = locateInPdf([items.map(({ str }) => str).join("")], quote("beta gamma"));
    return highlightRects(textglide, items, layout, range);
  };

  it("行ごとに、引用した文字だけをページに対する割合で囲む", () => {
    const [first, second] = rects(1);
    // 1行目は "Alpha " の6文字の後から、2行目は行頭から始まる
    expect(first.x).toBeCloseTo((20 + 6 * 5) / 200, 1);
    expect(second.x).toBeCloseTo(20 / 200, 1);
    expect(second.y).toBeGreaterThan(first.y);
    expect(second.x + second.width).toBeLessThan((20 + 8 * 5) / 200);
  });

  it("表示倍率が変わっても、同じ割合になる", () => {
    const base = rects(1);
    rects(3).forEach((rect, index) => {
      expect(rect.x).toBeCloseTo(base[index].x, 5);
      expect(rect.y).toBeCloseTo(base[index].y, 5);
      expect(rect.width).toBeCloseTo(base[index].width, 5);
    });
  });
});
