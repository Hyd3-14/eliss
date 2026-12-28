import { describe, expect, it } from "vitest";
import {
  PDF_MB,
  acceptSuggestion,
  createThread,
  escapeMarkdown,
  hunksTouching,
  isStaleSuggestion,
  locateAnchor,
  nearestToLabel,
  preflightResult,
  reanchorCandidates,
  reanchorThread,
  renderReport,
  resolveThread,
  scanPdf,
  sectionOf,
  unresolvedReferences,
  type PdfFacts,
  type RebuttalRow,
} from "../src/index.ts";

const anchor = (exact: string, prefix = "", suffix = "", label?: string) => ({
  exact,
  prefix,
  suffix,
  ...(label ? { label } : {}),
});

describe("アンカー解決（仕様の再アンカー手順）", () => {
  it("通常の引用文は完全一致の位置へ解決する", () => {
    const text = "前置き。対象の文章はここにある。後書き。";
    expect(locateAnchor(text, anchor("対象の文章はここにある。"))).toEqual({ start: 4, end: 16 });
  });

  it("重複する引用文は文脈で1件に絞り、文脈で絞れなければ前回の位置に近いほうを採る", () => {
    expect(locateAnchor("a x b x c", anchor("x", "b ", " c"), { start: 2 })).toEqual({
      start: 6,
      end: 7,
    });
    expect(locateAnchor("AAA x BBB x CCC x", anchor("x"), { start: 10 })).toEqual({
      start: 10,
      end: 11,
    });
  });

  it("重複する引用文で、前回の位置が無いか等距離なら決めずに孤児にする", () => {
    expect(locateAnchor("x . x", anchor("x"))).toBeNull();
    expect(locateAnchor("x . x", anchor("x"), { start: 2 })).toBeNull();
  });

  it("Typst のラベルが1件だけあれば、引用文より優先する", () => {
    const text = "[a]\n[a]\n#figure(table([a])) <tab:results>\n";
    const found = locateAnchor(text, anchor("[a]", "", "", "tab:results"));
    expect(text.slice(found!.start)).toMatch(/^<tab:results>/);
  });

  it("ラベルが消えれば引用文へ戻り、どちらも曖昧なら孤児にする", () => {
    expect(locateAnchor("結果の文。\n", anchor("結果の文。", "", "", "tab:results"))).toEqual({
      start: 0,
      end: 5,
    });
    expect(
      locateAnchor("[a]\n[a]\n", anchor("[a]", "", "", "tab:missing"), { start: 2 }),
    ).toBeNull();
  });

  it("引用文が重複するときは、ラベルの直前の候補、無ければ直後で一番近い候補を採る", () => {
    const before = "[a]\n[x] 前の文脈 [a]<tab:results>[a] 後の文脈\n";
    const label = before.indexOf("<tab:results>");
    expect(nearestToLabel(before, "[a]", label)).toEqual({ start: label - 3, end: label });
    const after = "#figure(x) <tab:results>\n[a]\n[a]\n";
    const first = after.indexOf("[a]");
    expect(nearestToLabel(after, "[a]", after.indexOf("<tab:results>"))).toEqual({
      start: first,
      end: first + 3,
    });
    expect(nearestToLabel("無し", "[a]", 0)).toBeNull();
  });
});

describe("孤児の再アンカー候補", () => {
  const paper =
    "= 論文\n\n== 序論\n\n対象の文章はそこに在る。\n次の行は別の内容である。\n\n== 結論\n\nまとめの文章。\n";

  it("書き換えた文を最上位にし、良い順に最大3件返す", () => {
    const found = reanchorCandidates(
      paper,
      anchor("対象の文章はここにある。", "== 序論\n\n", "\n次の行"),
    );
    expect(found[0]).toMatchObject({ text: "対象の文章はそこに在る。", line: 5 });
    expect(found.length).toBeLessThanOrEqual(3);
    expect(found.map((c) => c.score)).toEqual(found.map((c) => c.score).sort((a, b) => b - a));
  });

  it("類似度がしきい値未満の箇所と、短すぎる引用文には候補を出さない", () => {
    expect(reanchorCandidates(paper, anchor("全く無関係な実験条件の記述"))).toEqual([]);
    expect(reanchorCandidates(paper, anchor("文章"))).toEqual([]);
  });

  it("同じ類似度なら、前回の位置に近い候補を先にする", () => {
    const text = "似た文です。\n間の行。\n似た文です。\n";
    const near = reanchorCandidates(text, anchor("似た文でした。"), {
      start: text.lastIndexOf("似た"),
    });
    expect(near[0].start).toBe(text.lastIndexOf("似た"));
  });
});

describe("修正案（Suggestion）の採用", () => {
  const text = "対象の文章はここにある。\n";
  const base = () =>
    createThread({
      target: "main.typ",
      text,
      start: 0,
      end: 12,
      body: "直して",
      createdAt: "2026-12-27T00:00:00Z",
    });

  it("引用文を修正案で置き換え、スレッドを解決にする", () => {
    const thread = base();
    thread.comments.push({
      id: "cmt-000000000002",
      author: "a",
      created_at: "x",
      body: "案",
      suggestion: "直した文。",
    });
    const accepted = acceptSuggestion(
      resolveThread({ path: "p", thread }, text),
      text,
      "直した文。",
    );
    expect(accepted?.text).toBe("直した文。\n");
    expect(accepted?.thread.status).toBe("resolved");
  });

  it("再アンカー前の引用文に向けた修正案（stale）は採用しない", () => {
    const thread = base();
    thread.comments.push({
      id: "cmt-000000000002",
      author: "a",
      created_at: "x",
      body: "案",
      suggestion: "新しい文。",
    });
    const moved = "別の文章はここにある。\n";
    const reanchored = reanchorThread(thread, moved, 0, 11);
    const comment = reanchored.comments[1];
    expect(comment.suggestion_for).toBe("対象の文章はここにある。");
    expect(isStaleSuggestion(reanchored, comment)).toBe(true);
    expect(
      acceptSuggestion(
        resolveThread({ path: "p", thread: reanchored }, moved),
        moved,
        "新しい文。",
      ),
    ).toBeNull();
  });
});

describe("Markdown と修正対照表", () => {
  it("プレーンテキストを Markdown として解釈させない", () => {
    expect(escapeMarkdown("# 見出しではない\n- 箇条書き <b>x</b>\n1. 番号\n\n    字下げ")).toBe(
      "\\# 見出しではない\\\n\\- 箇条書き \\<b\\>x\\</b\\>\\\n1\\. 番号\n\n&nbsp;&nbsp;&nbsp;&nbsp;字下げ",
    );
  });

  it("節の見出しと、引用文の行に重なる差分だけを拾う", () => {
    expect(sectionOf("= 論文\n== 序論 <intro>\n本文\n", 3, ".typ")).toBe("序論");
    expect(sectionOf("\\section{はじめに}\n本文\n", 2, ".tex")).toBe("はじめに");
    const diff = "@@ -5 +5 @@\n-古い文。\n+新しい文。\n@@ -20,0 +21 @@\n+無関係\n";
    expect(hunksTouching(diff, [5, 5], 0)).toEqual(["- 古い文。", "+ 新しい文。"]);
  });

  it("md / typ / tex の3形式で表にし、空なら空と書く", () => {
    const row: RebuttalRow = {
      id: "thr-000000000001",
      target: "main.typ",
      section: "序論",
      line: 5,
      start: 0,
      quote: "対象",
      comment: "根拠を示す | 必要",
      author: "sensei",
      replies: [{ author: "student", body: "根拠を追記した" }],
      changes: [],
      omitted_changes: 0,
    };
    expect(renderReport([row], "md", "v1")).toContain("根拠を示す \\| 必要");
    expect(renderReport([row], "typ", "v1")).toContain('#"根拠を追記した"');
    expect(renderReport([row], "tex", "v1")).toContain("\\begin{longtable}");
    expect(renderReport([], "md", "v1")).toContain("基準点以降に解決されたコメントはありません。");
  });
});

describe("提出前検査の判定", () => {
  const facts = (overrides: Partial<PdfFacts> = {}): PdfFacts => ({
    name: "main.pdf",
    pages: 1,
    sizeBytes: 1_400_000,
    outline: false,
    annotations: false,
    ...overrides,
  });
  const empty = { open: [], orphaned: [], references: [] };
  const byId = (pdf: PdfFacts | undefined, options: Parameters<typeof preflightResult>[1]) =>
    Object.fromEntries(preflightResult({ ...empty, pdf }, options).checks.map((c) => [c.id, c]));

  it("--max-size-mb は 1MB を 1,000,000 バイトとして上限と比べる", () => {
    expect(PDF_MB).toBe(1_000_000);
    expect(byId(facts(), { maxSizeMb: 1.5 }).size).toMatchObject({
      ok: true,
      detail: "1.40MB（上限 1.5MB、main.pdf）",
    });
    expect(byId(facts(), { maxSizeMb: 1.4 }).size.ok).toBe(true);
    expect(byId(facts(), { maxSizeMb: 1.39 }).size.ok).toBe(false);
    expect(byId(undefined, { maxSizeMb: 1.5 }).size.ok).toBe(false);
  });

  it("--forbid-outline はしおりか注釈があれば NG、PDF が無くても NG にする", () => {
    expect(byId(facts(), { forbidOutline: true }).outline).toMatchObject({
      ok: true,
      detail: "なし（main.pdf）",
    });
    expect(
      byId(facts({ outline: true, annotations: true }), { forbidOutline: true }).outline,
    ).toMatchObject({
      ok: false,
      detail: "しおり・注釈あり（main.pdf）",
    });
    expect(byId(undefined, { forbidOutline: true }).outline.ok).toBe(false);
  });

  it("PDF を使う検査は、指定されたときだけ行う", () => {
    expect(Object.keys(byId(facts(), {}))).toEqual(["open", "orphaned", "references"]);
  });

  it("PDF 本体と展開済みストリームから、ページ数・しおり・注釈を数える", () => {
    expect(
      scanPdf(["<< /Type /Pages >> << /Type /Page >>", "<< /Type/Page /Annots [] >>"]),
    ).toEqual({
      pages: 2,
      outline: false,
      annotations: true,
    });
    expect(scanPdf(["<< /Type /Catalog /Outlines 9 0 R >>"]).outline).toBe(true);
  });

  it("未解決の参照を、Typst と LaTeX の原稿・文献・log から拾う", () => {
    const refs = unresolvedReferences([
      {
        name: "main.typ",
        text: "詳細は@tab:none。mail@example.com と `@raw`。\n== 表 <tab:ok>\n@tab:ok. と @smith。// @c\n",
      },
      { name: "refs.bib", text: "@article{smith, title={x}}" },
      { name: "main.tex", text: "\\label{a}\\ref{a} \\ref{b} \\cite{k} % \\ref{c}\n" },
      {
        name: "main.log",
        text: "LaTeX Warning: Reference `z' on page 1 undefined on input line 3.\n",
      },
    ]);
    expect(refs.map((r) => `${r.file}:${r.line} ${r.reference}`)).toEqual([
      "main.typ:1 @tab:none",
      "main.tex:1 \\ref{b}",
      "main.tex:1 \\cite{k}",
      "main.log:1 Reference `z' on page 1 undefined",
    ]);
  });
});
