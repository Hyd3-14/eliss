import type { ReviewThread } from "./review.ts";

/** 提出前検査（CLI の preflight）の判定。ファイルと PDF の読み取りは呼び出し側が行う */

/** 容量の 1MB。提出要件の「1.5MB」は小数の MB と読み、1,000,000 バイトで数える */
export const PDF_MB = 1_000_000;

export interface SourceFile {
  /** プロジェクトルートからの相対パス（`/` 区切り） */
  name: string;
  text: string;
}

export interface UnresolvedReference {
  file: string;
  line: number;
  reference: string;
}

const W = String.raw`\p{L}\p{N}_`;

function blank(match: string): string {
  // 行番号がずれないよう、改行だけを残して消す
  return "\n".repeat(match.split("\n").length - 1);
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/**
 * コンパイルせずに分かる未解決参照。原稿の参照とラベル・文献キーの突き合わせと、LaTeX の log を見る。
 * sources には `.bib` `.yml` `.yaml` `.typ` `.tex` `.log` を渡す（それ以外は無視する）。
 */
export function unresolvedReferences(sources: readonly SourceFile[]): UnresolvedReference[] {
  // shortcut: 静的な突き合わせなので、マクロが作るラベルは知らない。誤検知が出るならコンパイラの診断に切り替える
  const bySuffix = (...suffixes: string[]) =>
    sources.filter((s) => suffixes.some((suffix) => s.name.endsWith(suffix)));
  const keys = new Set<string>();
  for (const { text } of bySuffix(".bib")) {
    for (const m of text.matchAll(new RegExp(String.raw`@[${W}]+\s*\{\s*([^,\s]+)\s*,`, "gu"))) {
      keys.add(m[1]);
    }
  }
  for (const { text } of bySuffix(".yml", ".yaml")) {
    for (const m of text.matchAll(new RegExp(String.raw`^([${W}.:-]+):\s*$`, "gmu")))
      keys.add(m[1]);
  }
  const typst: SourceFile[] = [];
  const latex: SourceFile[] = [];
  const typstLabels = new Set(keys);
  const latexLabels = new Set<string>();
  for (const source of bySuffix(".typ", ".tex")) {
    if (source.name.endsWith(".typ")) {
      const text = source.text.replace(/```.*?```|`[^`\n]*`|\/\*.*?\*\/|(?<!:)\/\/[^\n]*/gs, blank);
      for (const m of text.matchAll(new RegExp(String.raw`<([${W}.:-]+)>`, "gu"))) {
        typstLabels.add(m[1]);
      }
      typst.push({ name: source.name, text });
    } else {
      const text = source.text
        .replace(/\\begin\{(verbatim|lstlisting)\}.*?\\end\{\1\}/gs, blank)
        .replace(/(?<!\\)%[^\n]*/g, "");
      for (const m of text.matchAll(/\\label\{([^}]*)\}/g)) latexLabels.add(m[1]);
      for (const m of text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]*)\}/g)) keys.add(m[1]);
      latex.push({ name: source.name, text });
    }
  }

  const found: UnresolvedReference[] = [];
  const add = (name: string, text: string, start: number, reference: string) =>
    found.push({ file: name, line: lineAt(text, start), reference });

  const typstRef = new RegExp(String.raw`(?<![A-Za-z0-9_\\@/."])@([${W}][${W}.:-]*)`, "gu");
  for (const { name, text } of typst) {
    for (const m of text.matchAll(typstRef)) {
      const label = m[1].replace(/[.:]+$/, "");
      if (!typstLabels.has(label)) add(name, text, m.index, `@${label}`);
    }
  }
  const latexRef = /\\((?:eq|auto|page|c|C)?ref|[a-z]*cite[a-z]*)\*?(?:\[[^\]]*\])*\{([^}#]*)\}/g;
  for (const { name, text } of latex) {
    for (const m of text.matchAll(latexRef)) {
      const known = m[1].includes("cite") ? keys : latexLabels;
      for (const key of m[2].split(",").map((k) => k.trim())) {
        if (key && key !== "*" && !known.has(key)) add(name, text, m.index, `\\${m[1]}{${key}}`);
      }
    }
  }
  for (const { name, text } of [...typst, ...latex]) {
    for (const m of text.matchAll(/\?\?/g)) add(name, text, m.index, "??");
  }
  const stems = new Set(latex.map((s) => s.name.slice(0, -4)));
  for (const { name, text } of bySuffix(".log")) {
    if (!stems.has(name.slice(0, -4))) continue;
    for (const m of text.matchAll(/(?:Reference|Citation) [`']([^']+)' [^\n]*?undefined/g)) {
      add(name, text, m.index, m[0]);
    }
  }
  return found;
}

/** PDF のバイト列から読んだ事実。読めなかった PDF は渡さない */
export interface PdfFacts {
  /** 表示用のファイル名 */
  name: string;
  /** 数えられなければ 0 */
  pages: number;
  sizeBytes: number;
  outline: boolean;
  annotations: boolean;
}

export interface PreflightOptions {
  maxPages?: number;
  /** PDF 容量の上限（MB。1MB は 1,000,000 バイト） */
  maxSizeMb?: number;
  /** PDF にしおり（アウトライン）か注釈があれば NG にする */
  forbidOutline?: boolean;
}

export interface PreflightCheck {
  id: "open" | "orphaned" | "references" | "pages" | "size" | "outline";
  label: string;
  ok: boolean;
  detail: string;
  items: string[];
}

export interface PreflightResult {
  ok: boolean;
  checks: PreflightCheck[];
}

export function needsPdf(options: PreflightOptions): boolean {
  return (
    options.maxPages !== undefined || options.maxSizeMb !== undefined || !!options.forbidOutline
  );
}

/**
 * 提出前検査の結果をまとめる。
 * open と orphaned は、解決済みを除いたスレッドを「引用文を引き直せるか」で分けたもの。
 * pdf は、PDF を使う検査があり、PDF を読めたときだけ渡す。
 */
export function preflightResult(
  input: {
    open: readonly ReviewThread[];
    orphaned: readonly ReviewThread[];
    references: readonly UnresolvedReference[];
    pdf?: PdfFacts;
  },
  options: PreflightOptions = {},
): PreflightResult {
  const { open, orphaned, references, pdf } = input;
  const checks: PreflightCheck[] = [];
  const check = (
    id: PreflightCheck["id"],
    label: string,
    ok: boolean,
    detail: string,
    items: string[] = [],
  ) => checks.push({ id, label, ok, detail, items });
  const described = (t: ReviewThread) =>
    `${t.id} ${t.target}:${t.position.line}${t.blocking === true ? " [ブロッカー]" : ""} ${t.anchor.exact}`;

  const blocking = open.filter((t) => t.blocking === true).length;
  check(
    "open",
    "未対応コメント",
    open.length === 0,
    `${open.length}件（ブロッカー ${blocking}件）`,
    open.map(described),
  );
  check(
    "orphaned",
    "孤児コメント",
    orphaned.length === 0,
    `${orphaned.length}件`,
    orphaned.map(described),
  );
  check(
    "references",
    "未解決参照",
    references.length === 0,
    `${references.length}件`,
    references.map((r) => `${r.file}:${r.line} ${r.reference}`),
  );
  const { maxPages, maxSizeMb, forbidOutline } = options;
  if (maxPages !== undefined) {
    if (pdf && pdf.pages) {
      check(
        "pages",
        "ページ数",
        pdf.pages <= maxPages,
        `${pdf.pages}ページ（上限 ${maxPages}、${pdf.name}）`,
      );
    } else {
      check("pages", "ページ数", false, "PDF のページ数を確認できない（--pdf で指定する）");
    }
  }
  if (maxSizeMb !== undefined) {
    if (pdf && pdf.sizeBytes) {
      const sizeMb = pdf.sizeBytes / PDF_MB;
      check(
        "size",
        "PDF 容量",
        sizeMb <= maxSizeMb,
        `${sizeMb.toFixed(2)}MB（上限 ${maxSizeMb}MB、${pdf.name}）`,
      );
    } else {
      check("size", "PDF 容量", false, "PDF の容量を確認できない（--pdf で指定する）");
    }
  }
  if (forbidOutline) {
    if (pdf && pdf.sizeBytes) {
      const found = [
        ["しおり", pdf.outline],
        ["注釈", pdf.annotations],
      ]
        .filter(([, hit]) => hit)
        .map(([name]) => name);
      check(
        "outline",
        "しおり・注釈",
        found.length === 0,
        found.length > 0 ? `${found.join("・")}あり（${pdf.name}）` : `なし（${pdf.name}）`,
      );
    } else {
      check(
        "outline",
        "しおり・注釈",
        false,
        "PDF のしおり・注釈を確認できない（--pdf で指定する）",
      );
    }
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export function renderPreflight(result: PreflightResult): string {
  return result.checks
    .map(
      (c) =>
        `${c.ok ? "OK" : "NG"} ${c.label}: ${c.detail}${c.items.map((item) => `\n  - ${item}`).join("")}`,
    )
    .join("\n");
}

/** PDF の本体と、展開したストリームの中身から、ページ数としおり・注釈の有無を数える */
export function scanPdf(
  chunks: readonly string[],
): Pick<PdfFacts, "pages" | "outline" | "annotations"> {
  // shortcut: 追記保存や暗号化された PDF は正しく数えられない。必要になったら PDF ライブラリを使う
  return {
    pages: chunks.reduce(
      (sum, c) => sum + (c.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0),
      0,
    ),
    outline: chunks.some((c) =>
      /\/Type\s*\/Outlines(?![A-Za-z])|\/Outlines\s+\d+\s+\d+\s+R/.test(c),
    ),
    annotations: chunks.some((c) => /\/Annots(?![A-Za-z])/.test(c)),
  };
}

/** PDF 中のストリームの範囲（`stream` 直後から `endstream` 直前まで）。展開は呼び出し側が行う */
export function pdfStreams(data: string): string[] {
  return [...data.matchAll(/stream\r?\n(.*?)endstream/gs)].map((m) => m[1]);
}
