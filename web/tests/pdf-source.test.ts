import * as textglide from "textglide";
import { describe, expect, it } from "vitest";
import { locateText, normalize } from "../src/assist";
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

describe("LaTeX 原稿の正規化と照合", () => {
  const TEX_MAIN = String.raw`\documentclass[lualatex]{jlreq}
\title{論文タイトル}
\begin{document}
\section[短縮]{はじめに}\label{sec:intro}
% これは行コメントで、PDF には出ない
この手法は \textbf{高精度} かつ \emph{高速} に動作する\footnote{補足の \textit{注記} です}。
達成率は 50\% を超える。
詳細は \cite{tanaka} および図~\ref{fig:arch} と式~\eqref{eq:loss} を参照。
\begin{figure}[htbp]
\caption{全体構成の \texttt{pipeline} 図}\label{fig:arch}
\end{figure}
\input{sections/method}
\end{document}
`;
  const TEX_METHOD = String.raw`\subsection{提案手法}\label{sec:method}
\subsubsection{特徴抽出}
\paragraph{正規化処理}
We use \underline{normalized} features and \citet{smith} with \citep{jones}.
同じ文です。手法側の文。
`;

  it("装飾・見出しコマンド名を除き、本文テキストだけを残す", () => {
    const input = String.raw`\section[短縮]{見出し}\subsection{小}\subsubsection{細}\paragraph{段}\title{題}\caption{図}\textbf{太}\textit{斜}\emph{強}\underline{下}\texttt{等}`;
    expect(normalize(input, { tex: true }).value).toBe("見出し小細段題図太斜強下等");
  });

  it("行コメントとメタコマンドを除き、エスケープされた \\% と PDF の % は残す", () => {
    const source = String.raw`達成率 50\% です % コメント
\label{sec:a}\cite[p.~1]{k}\citep{a}\citet{b}\ref{f}\eqref{e}\begin{itemize}[leftmargin=*]\end{itemize}\footnote{ネスト\emph{あり}}次行`;
    expect(normalize(source, { tex: true }).value).toBe("達成率50%です次行");
    expect(normalize("達成率 50% です").value).toBe("達成率50%です");
    expect(normalize(String.raw`\noindent [1] 本文`, { tex: true }).value).toBe("[1]本文");
  });

  it("PDF テキスト選択から複数 .tex ファイルの正確な範囲を返す", () => {
    const files = { "main.tex": TEX_MAIN, "sections/method.tex": TEX_METHOD };
    const foundMain = locateSelection(
      files,
      ["main.tex", "sections/method.tex"],
      quote("この手法は高精度かつ高速に動作する。"),
    );
    expect(foundMain).toMatchObject({ path: "main.tex", exact: true });
    expect(files[foundMain!.path].slice(foundMain!.from, foundMain!.to)).toBe(
      String.raw`この手法は \textbf{高精度} かつ \emph{高速} に動作する\footnote{補足の \textit{注記} です}。`,
    );

    const foundPct = locateSelection(
      files,
      ["main.tex", "sections/method.tex"],
      quote("達成率は 50% を超える。"),
    );
    expect(foundPct).toMatchObject({ path: "main.tex", exact: true });
    expect(files[foundPct!.path].slice(foundPct!.from, foundPct!.to)).toBe(
      String.raw`達成率は 50\% を超える。`,
    );

    const foundMethod = locateSelection(
      files,
      ["main.tex", "sections/method.tex"],
      quote("We use normalized features"),
    );
    expect(foundMethod).toMatchObject({ path: "sections/method.tex", exact: true });
    expect(files[foundMethod!.path].slice(foundMethod!.from, foundMethod!.to)).toBe(
      String.raw`We use \underline{normalized} features`,
    );

    const foundAmbig = locateSelection(
      files,
      ["main.tex", "sections/method.tex"],
      quote("同じ文です。", "with [2].", "手法側の文。"),
    );
    expect(foundAmbig).toMatchObject({ path: "sections/method.tex", exact: true });
  });

  it("サロゲートペアで終わる .tex 範囲を文字の途中で切らない", () => {
    const files = { "main.tex": String.raw`\textbf{正しくは𠮷野と書く𠮷}。` };
    const found = locateSelection(files, ["main.tex"], quote("正しくは𠮷野と書く𠮷"));
    expect(found).toMatchObject({ path: "main.tex", exact: true });
    expect(files[found!.path].slice(found!.from, found!.to)).toBe("正しくは𠮷野と書く𠮷");
  });

  it("locateInPdf は LaTeX コメントや装飾コマンドを含む引用を PDF テキストから探せる", () => {
    const pages = ["1 はじめにこの手法は高精度かつ高速に動作する。達成率は 50% を超える。"];
    const ranges = locateInPdf(
      pages,
      quote(String.raw`% コメント
この手法は \textbf{高精度} かつ \emph{高速} に動作する\footnote{補足}。`),
      { tex: true },
    );
    expect(
      ranges.map(({ page, start, end }) => [page, normalize(pages[page]).value.slice(start, end)]),
    ).toEqual([[0, "この手法は高精度かつ高速に動作する。"]]);
  });

  it("B1: Typst 原稿と PDF 文字列の \\alpha や Windows パスを壊さない", () => {
    const typ = "raw の `\\alpha` と `C:\\Users\\name` を含む文。";
    expect(locateSelection({ "main.typ": typ }, ["main.typ"], quote("\\alpha"))).toMatchObject({
      path: "main.typ",
      exact: true,
    });
    const pathFound = locateSelection({ "main.typ": typ }, ["main.typ"], quote("C:\\Users\\name"))!;
    expect(pathFound.exact).toBe(true);
    expect(typ.slice(pathFound.from, pathFound.to)).toBe("C:\\Users\\name");
    expect(locateSelection({ "main.typ": typ }, ["main.typ"], quote("Users"))).toMatchObject({
      path: "main.typ",
      exact: true,
    });
    expect(locateInPdf([typ], quote("`\\alpha`"))).toHaveLength(1);
  });

  it("B2: \\\\ 強制改行の直後の英単語と % コメントを正しく扱う", () => {
    expect(normalize(String.raw`First line\\Second line`, { tex: true }).value).toBe(
      "FirstlineSecondline",
    );
    expect(normalize(String.raw`A & B\\Cell & D`, { tex: true }).value).toBe("A&BCell&D");
    expect(normalize("行末\\\\% comment\n次行", { tex: true }).value).toBe("行末次行");

    const tex = "We propose a method.\\\\Experiments show gains.";
    const found = locateSelection(
      { "main.tex": tex },
      ["main.tex"],
      quote("Experiments show gains."),
    )!;
    expect(found).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(found.from, found.to)).toBe("Experiments show gains.");
    const jumped = locateText({ "main.tex": tex }, ["main.tex"], "Experiments show gains.")!;
    expect(tex.slice(jumped.from, jumped.to)).toBe("Experiments show gains.");
  });

  it("B3: \\footnote{...} 内の文章を PDF で選んでも原稿を特定でき、本文の連続性も保つ", () => {
    const tex = String.raw`本文です\footnote{脚注に書いた補足説明の文章です}。次の文です。`;
    const body = locateSelection(
      { "main.tex": tex },
      ["main.tex"],
      quote("本文です。次の文です。"),
    )!;
    expect(body).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(body.from, body.to)).toBe(tex);

    const foot = locateSelection(
      { "main.tex": tex },
      ["main.tex"],
      quote("脚注に書いた補足説明の文章です"),
    )!;
    expect(foot).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(foot.from, foot.to)).toBe("脚注に書いた補足説明の文章です");

    const jumped = locateText({ "main.tex": tex }, ["main.tex"], "脚注に書いた補足説明の文章です")!;
    expect(tex.slice(jumped.from, jumped.to)).toBe("脚注に書いた補足説明の文章です");
  });

  it("B4: \\textbf{...} を跨ぐ選択で波括弧が壊れない範囲へ広げる", () => {
    const tex = String.raw`これは\textbf{重要な}結果です。`;
    const left = locateSelection({ "main.tex": tex }, ["main.tex"], quote("これは重要な"))!;
    expect(left).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(left.from, left.to)).toBe(String.raw`これは\textbf{重要な}`);

    const right = locateSelection({ "main.tex": tex }, ["main.tex"], quote("重要な結果です。"))!;
    expect(right).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(right.from, right.to)).toBe(String.raw`\textbf{重要な}結果です。`);
  });

  it("B5: \\end{...} や \\ref{...} の後ろの [...] を本文から消さない", () => {
    expect(normalize("\\end{itemize}\n\n[重要] 本文", { tex: true }).value).toBe("[重要]本文");
    expect(normalize(String.raw`\ref{x} [mm]`, { tex: true }).value).toBe("[mm]");

    const tex = "\\end{itemize}\n\n[重要] この点に注意すること。";
    const found = locateSelection(
      { "main.tex": tex },
      ["main.tex"],
      quote("[重要] この点に注意すること。"),
    )!;
    expect(found).toMatchObject({ path: "main.tex", exact: true });
    expect(tex.slice(found.from, found.to)).toBe("[重要] この点に注意すること。");
  });

  it("locateText は .tex の装飾コマンドと % コメントを跨いで特定する", () => {
    const tex = "% コメント\nこれは \\textbf{重要な} 結果です。";
    const jumped = locateText({ "main.tex": tex }, ["main.tex"], "これは重要な結果です。")!;
    expect(jumped.path).toBe("main.tex");
    expect(tex.slice(jumped.from, jumped.to)).toBe(String.raw`これは \textbf{重要な} 結果です。`);
  });
});
