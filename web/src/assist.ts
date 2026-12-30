/**
 * 編集支援（#62）の文字列処理。見出し・ラベル・引用キーの抽出、補完、折りたたみ、
 * 横断検索置換、プレビューの文字から原稿の位置を探す処理。画面は持たない。
 */

import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { binaryTypeOf, dirOf, engineOf, PDF_TYPE, relativePath, type Files } from "./files";

export interface Heading {
  level: number;
  title: string;
  /** 行頭の文字位置 */
  from: number;
}

const TEX_LEVELS = { section: 1, subsection: 2, subsubsection: 3 } as const;

function headingOf(path: string, line: string): { level: number; title: string } | undefined {
  if (path.endsWith(".tex")) {
    const match = /^\s*\\(section|subsection|subsubsection)\*?(?:\[[^\]]*\])?\{(.*)\}/.exec(line);
    if (!match) return undefined;
    // 見出しの後ろの \label{...} まで取り込まないよう、対応する閉じ括弧で切る
    let depth = 0;
    let end = 0;
    for (const char of match[2]) {
      if (char === "{") depth++;
      if (char === "}" && depth-- === 0) break;
      end += char.length;
    }
    return {
      level: TEX_LEVELS[match[1] as keyof typeof TEX_LEVELS],
      title: match[2].slice(0, end),
    };
  }
  const match = /^(={1,4})\s+(.*?)(?:\s*<[^<>\s]+>)?\s*$/.exec(line);
  return match ? { level: match[1].length, title: match[2] } : undefined;
}

export function outlineOf(path: string, text: string): Heading[] {
  if (!engineOf(path)) return [];
  const headings: Heading[] = [];
  let from = 0;
  let raw = false;
  for (const line of text.split("\n")) {
    // Typst の ``` の中の = は見出しではない
    if (path.endsWith(".typ") && (line.match(/```/g)?.length ?? 0) % 2 === 1) raw = !raw;
    const heading = raw ? undefined : headingOf(path, line);
    if (heading) headings.push({ ...heading, from });
    from += line.length + 1;
  }
  return headings;
}

const textFiles = (files: Files) =>
  Object.entries(files).filter(([path]) => !binaryTypeOf(path) && !path.startsWith(".review/"));

function collect(files: Files, extension: string, pattern: RegExp): string[] {
  const found = textFiles(files)
    .filter(([path]) => path.endsWith(extension))
    .flatMap(([, text]) => [...text.matchAll(pattern)].map((match) => match[1]));
  return [...new Set(found)];
}

const TYPST_LABEL = /<([\p{L}\p{N}_][\p{L}\p{N}_:.-]*)>/gu;
const TEX_LABEL = /\\label\{([^}]+)\}/g;
const BIB_KEY = /@(?!string\b|preamble\b|comment\b)[a-z]+\s*\{\s*([^,\s{}]+)\s*,/gi;

const TYPST_FUNCTIONS = [
  "align",
  "bibliography",
  "cite",
  "figure",
  "footnote",
  "grid",
  "heading",
  "image",
  "import",
  "include",
  "let",
  "link",
  "lorem",
  "outline",
  "page",
  "pagebreak",
  "par",
  "quote",
  "raw",
  "ref",
  "set",
  "show",
  "table",
  "text",
];

/** from のファイルから見た path。同じフォルダの下なら相対、それ以外はルートからの指定 */
function typstPathFrom(from: string, path: string): string {
  const dir = from.slice(0, from.lastIndexOf("/") + 1);
  return path.startsWith(dir) ? path.slice(dir.length) : `/${path}`;
}

/** entry はコンパイル対象。LaTeX はそのディレクトリで実行するので、パスの基準にする */
export function completionsFor(path: string, files: Files, entry?: string) {
  return (context: CompletionContext): CompletionResult | null => {
    const tex = path.endsWith(".tex");
    if (!engineOf(path)) return null;
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const result = (typed: string, options: Completion[]): CompletionResult => ({
      from: context.pos - typed.length,
      options,
      validFor: /^[^\s{}"'<>@#\\,]*$/,
    });
    const entries = (labels: string[], type: string) => labels.map((label) => ({ label, type }));
    const paths = (accept: (candidate: string) => boolean) =>
      entries(
        Object.keys(files)
          .filter((p) => p !== path && !p.startsWith(".review/") && accept(p))
          .map((p) =>
            tex
              ? relativePath(dirOf(entry?.endsWith(".tex") ? entry : path), p)
              : typstPathFrom(path, p),
          ),
        "text",
      );
    const headings = () =>
      entries([...new Set(outlineOf(path, files[path] ?? "").map((h) => h.title))], "text");

    let match: RegExpExecArray | null;
    if (tex) {
      if ((match = /\\[a-z]*cite[a-z]*(?:\[[^\]]*\])*\{(?:[^{}]*,)?\s*([^{},]*)$/.exec(before))) {
        return result(match[1], entries(collect(files, ".bib", BIB_KEY), "constant"));
      }
      if ((match = /\\(?:eq|page|auto|c)?ref\{([^{}]*)$/.exec(before))) {
        return result(match[1], entries(collect(files, ".tex", TEX_LABEL), "constant"));
      }
      if ((match = /\\(?:input|include)\{([^{}]*)$/.exec(before))) {
        return result(
          match[1],
          paths((p) => p.endsWith(".tex")),
        );
      }
      if ((match = /\\include(graphics|pdf)(?:\[[^\]]*\])?\{([^{}]*)$/.exec(before))) {
        const pdfOnly = match[1] === "pdf";
        return result(
          match[2],
          paths((p) => (pdfOnly ? binaryTypeOf(p) === PDF_TYPE : binaryTypeOf(p) !== undefined)),
        );
      }
      if ((match = /\\(?:sub)*section\*?\{([^{}]*)$/.exec(before))) {
        return result(match[1], headings());
      }
      return null;
    }
    if ((match = /(?:#import|#?include|image|bibliography|read)\s*\(?\s*"([^"]*)$/.exec(before))) {
      return result(
        match[1],
        paths(() => true),
      );
    }
    if ((match = /@([\p{L}\p{N}_:.-]*)$/u.exec(before))) {
      return result(match[1], [
        ...entries(collect(files, ".typ", TYPST_LABEL), "constant"),
        ...entries(collect(files, ".bib", BIB_KEY), "variable"),
      ]);
    }
    if ((match = /#([a-z]*)$/.exec(before))) {
      return result(match[1], entries(TYPST_FUNCTIONS, "function"));
    }
    if ((match = /^={1,4}\s+(.*)$/.exec(before))) {
      return result(match[1], headings());
    }
    return null;
  };
}

/** 見出しの節、行末の開き括弧、\begin の環境を畳める範囲にする */
export function foldRange(
  path: string,
  state: EditorState,
  lineStart: number,
): { from: number; to: number } | null {
  const doc = state.doc;
  const line = doc.lineAt(lineStart);
  const range = (to: number) => (to > line.to ? { from: line.to, to } : null);

  const heading = headingOf(path, line.text);
  if (heading) {
    let to = line.to;
    for (let n = line.number + 1; n <= doc.lines; n++) {
      const next = doc.line(n);
      const other = headingOf(path, next.text);
      if ((other && other.level <= heading.level) || /^\s*\\end\{document\}/.test(next.text)) break;
      if (next.text.trim() !== "") to = next.to;
    }
    return range(to);
  }

  const env = /\\begin\{([^}]+)\}/.exec(line.text);
  const open = /[([{]\s*$/.exec(line.text)?.[0].trim();
  if (!env && !open) return null;
  const opening = env ? `\\begin{${env[1]}}` : open!;
  const closing = env ? `\\end{${env[1]}}` : { "(": ")", "[": "]", "{": "}" }[open!]!;
  let depth = 1;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const next = doc.line(n);
    for (let i = 0; i < next.length; i++) {
      if (next.text.startsWith(closing, i)) {
        if (--depth === 0) return range(next.from + i);
      } else if (next.text.startsWith(opening, i)) depth++;
    }
  }
  return null;
}

export interface Hit {
  from: number;
  to: number;
  line: number;
  before: string;
  match: string;
  after: string;
}

export interface FileHits {
  path: string;
  hits: Hit[];
}

/** 大文字と小文字を区別した文字列の一致。画像と .review/ は対象外 */
export function searchFiles(files: Files, query: string): FileHits[] {
  if (query === "") return [];
  return textFiles(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, text]) => {
      const hits: Hit[] = [];
      let line = 1;
      let lineStart = 0;
      for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) {
        for (let nl = text.indexOf("\n", lineStart); nl >= 0 && nl < at;) {
          line++;
          lineStart = nl + 1;
          nl = text.indexOf("\n", lineStart);
        }
        const to = at + query.length;
        const end = text.indexOf("\n", to);
        hits.push({
          from: at,
          to,
          line,
          before: text.slice(Math.max(lineStart, at - 20), at),
          match: query,
          after: text.slice(to, end < 0 ? to + 40 : Math.min(end, to + 40)),
        });
      }
      return { path, hits };
    })
    .filter((file) => file.hits.length > 0);
}

/** 対象ファイルの置換後の内容だけを返す */
export function replaceInFiles(
  files: Files,
  query: string,
  replacement: string,
  paths: string[],
): Files {
  // replaceAll は置換文字列の $ を解釈するため、split と join を使う
  return Object.fromEntries(paths.map((p) => [p, files[p].split(query).join(replacement)]));
}

export interface NormalizeOptions {
  /** true のとき、エスケープされていない % から行末までを LaTeX コメントとして除く */
  tex?: boolean;
}

const TEX_DROP_ARG_COMMANDS = new Set([
  "label",
  "cite",
  "citep",
  "citet",
  "citealp",
  "citealt",
  "citeauthor",
  "citeyear",
  "autocite",
  "parencite",
  "textcite",
  "ref",
  "eqref",
  "pageref",
  "autoref",
  "cref",
  "Cref",
  "begin",
  "end",
  "footnote",
  "footnotetext",
  "documentclass",
  "usepackage",
  "input",
  "include",
  "bibliography",
  "bibliographystyle",
  "includegraphics",
]);

function skipBalanced(text: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === open) depth++;
    else if (char === close && --depth === 0) return i + 1;
  }
  return start;
}

function skipWhitespace(text: string, start: number): number {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function skipOptionalArgs(text: string, start: number): number {
  let i = start;
  while (true) {
    const next = skipWhitespace(text, i);
    if (text[next] !== "[") return i;
    const end = skipBalanced(text, next, "[", "]");
    if (end === next) return i;
    i = end;
  }
}

/** 空白と記法の記号（および options.tex 時は LaTeX コマンドと % コメント）を除き、残した文字が元のどこかを覚えておく */
export function normalize(
  text: string,
  options: NormalizeOptions = {},
): { value: string; at: number[] } {
  let value = "";
  const at: number[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (options.tex && char === "%") {
      const nl = text.indexOf("\n", index);
      index = nl < 0 ? text.length : nl + 1;
      continue;
    }
    if (options.tex && char === "\\") {
      // \\ は強制改行。2文字まとめて消費し、直後の英単語や % コメントを誤解釈しない
      if (text[index + 1] === "\\") {
        index += 2;
        continue;
      }
      const cmd = /^\\([a-zA-Z]+)\*?/.exec(text.slice(index));
      if (cmd) {
        let next = index + cmd[0].length;
        const afterOpts = skipOptionalArgs(text, next);
        if (TEX_DROP_ARG_COMMANDS.has(cmd[1])) {
          next = afterOpts;
          const cursor = skipWhitespace(text, next);
          if (text[cursor] === "{") {
            const end = skipBalanced(text, cursor, "{", "}");
            if (end > cursor) {
              next = cmd[1] === "begin" && text[end] === "[" ? skipOptionalArgs(text, end) : end;
            }
          }
        } else if (afterOpts > next && text[skipWhitespace(text, afterOpts)] === "{") {
          next = afterOpts;
        }
        index = next;
        continue;
      }
      // \% などのエスケープ文字は \ だけ飛ばし、次の文字を本文として扱う
      index++;
      if (index < text.length && text[index] === "%") {
        at.push(index);
        value += "%";
        index++;
      }
      continue;
    }
    const codePoint = String.fromCodePoint(text.codePointAt(index)!);
    const kept = codePoint.normalize("NFKC").replace(/[\s*_#$`"'“”‘’{}~\\–—-]/g, "");
    for (let i = 0; i < kept.length; i++) at.push(index);
    value += kept;
    index += codePoint.length;
  }
  return { value, at };
}

/** .tex 原稿の \footnote{...} / \footnotetext{...} の中身を独立した検索対象として取り出す */
export function extractTexFootnotes(text: string): { value: string; at: number[] }[] {
  const footnotes: { value: string; at: number[] }[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "%") {
      const nl = text.indexOf("\n", index);
      index = nl < 0 ? text.length : nl + 1;
      continue;
    }
    if (char === "\\") {
      if (text[index + 1] === "\\") {
        index += 2;
        continue;
      }
      const cmd = /^\\(footnote|footnotetext)\b/.exec(text.slice(index));
      if (cmd) {
        let cursor = skipOptionalArgs(text, index + cmd[0].length);
        cursor = skipWhitespace(text, cursor);
        if (text[cursor] === "{") {
          const end = skipBalanced(text, cursor, "{", "}");
          if (end > cursor) {
            const innerStart = cursor + 1;
            const inner = text.slice(innerStart, end - 1);
            const normalized = normalize(inner, { tex: true });
            if (normalized.value !== "") {
              footnotes.push({
                value: normalized.value,
                at: normalized.at.map((offset) => offset + innerStart),
              });
            }
            index = end;
            continue;
          }
        }
      }
      index++;
      continue;
    }
    index++;
  }
  return footnotes;
}

/**
 * PDF の文字列に一致する原稿の位置を、paths の順に探す。
 * PDF の1行は原稿の改行や記法をまたぐことがあるため、見つからなければ短い部分で探し直す。
 */
export function locateText(
  files: Files,
  paths: string[],
  text: string,
): { path: string; from: number; to: number } | undefined {
  const needle = normalize(text).value;
  const bodySources = paths.map((path) => ({
    path,
    ...normalize(files[path] ?? "", { tex: path.endsWith(".tex") }),
  }));
  const footnoteSources = paths.flatMap((path) =>
    path.endsWith(".tex")
      ? extractTexFootnotes(files[path] ?? "").map((note) => ({ path, ...note }))
      : [],
  );
  const sources = [...bodySources, ...footnoteSources];
  const shortest = Math.min(4, needle.length);
  for (let size = needle.length; size >= shortest && size > 0; size = Math.floor(size * 0.7)) {
    for (let start = 0; start + size <= needle.length; start++) {
      const part = needle.slice(start, start + size);
      for (const { path, value, at } of sources) {
        const found = value.indexOf(part);
        if (found >= 0) return { path, from: at[found], to: at[found + size - 1] + 1 };
      }
    }
  }
  return undefined;
}
