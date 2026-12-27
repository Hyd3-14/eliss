import {
  STATUSES,
  locateAnchor,
  makePosition,
  type ReviewAnchor,
  type ReviewPosition,
  type ReviewStatus,
  type ReviewThread,
} from "./review.ts";

/** 読み取り専用の出力（文脈パック・集計・Markdown 書き出し・修正対照表・ダッシュボード）の組み立て */

export const CONTEXT_LINES = 20;
export const SUMMARY_LEN = 80;
export const DIFF_LINES = 6;

const LINE_BREAK = /\r\n|[\n\r\v\f\x85\u2028\u2029]/;

/** Python の str.splitlines と同じく、空文字なら空配列、末尾の改行は行を増やさない */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function words(text: string): string {
  return text.split(/\s+/).filter(Boolean).join(" ");
}

function countNewlines(text: string): number {
  return text.split("\n").length - 1;
}

function truncate(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length)}…`;
}

/** 現在の本文にアンカーを引き直した位置。引き直せなければ null */
export function currentPosition(text: string, thread: ReviewThread): ReviewPosition | null {
  const found = locateAnchor(text, thread.anchor, thread.position);
  return found ? makePosition(text, found.start, found.end) : null;
}

export interface OtherThread {
  id: string;
  line: number;
  exact: string;
  author: string;
  summary: string;
  comment_count: number;
}

export interface ContextPack {
  thread: ReviewThread;
  current_position: ReviewPosition | null;
  excerpt: {
    start_line: number;
    end_line: number;
    lines: { line: number; text: string }[];
    text: string;
  };
  other_open_threads: OtherThread[];
}

/**
 * 1スレッドに対応するために要る情報をまとめる。
 * 抜粋と行番号は現在の本文にアンカーを引き直した位置が基準。引き直せなければ
 * current_position を null にして、保存済みの position の行を使う。
 * others には、同じファイルを指す他のスレッドを渡す（未対応だけを拾う）。
 */
export function contextPack(
  thread: ReviewThread,
  text: string,
  others: readonly ReviewThread[],
  lines: number = CONTEXT_LINES,
): ContextPack {
  const body = text.split("\n");
  if (body[body.length - 1] === "") body.pop();
  const position = currentPosition(text, thread);
  const first = (position ?? thread.position).line;
  let last = first;
  if (position) {
    last += countNewlines(text.slice(position.start, position.end).replace(/\n+$/, ""));
  }
  const begin = Math.max(1, Math.min(first, body.length) - lines);
  const end = Math.min(body.length, last + lines);
  const excerpt = body.slice(begin - 1, Math.max(begin - 1, end));
  const openOthers = others
    .filter((other) => other.id !== thread.id && other.status === "open")
    .map((other) => {
      const comment = other.comments[0];
      return {
        id: other.id,
        line: (currentPosition(text, other) ?? other.position).line,
        exact: other.anchor.exact,
        author: comment.author,
        summary: truncate(words(comment.body), SUMMARY_LEN),
        comment_count: other.comments.length,
      };
    })
    .sort((a, b) => a.line - b.line || compare(a.id, b.id));
  return {
    thread,
    current_position: position,
    excerpt: {
      start_line: begin,
      end_line: end,
      lines: excerpt.map((row, i) => ({ line: begin + i, text: row })),
      text: excerpt.join("\n"),
    },
    other_open_threads: openOthers,
  };
}

export function renderContext(pack: ContextPack): string {
  const { thread, current_position: position, excerpt } = pack;
  const where = position
    ? `${position.line}行目`
    : `現在の本文に見つからない（以前は${thread.position.line}行目）`;
  const out = [
    `${thread.id} [${thread.status}] ${thread.target} ${where}`,
    `引用: ${thread.anchor.exact}`,
    "",
    "## コメント",
  ];
  for (const comment of thread.comments) {
    out.push(`- ${comment.author} (${comment.created_at}): ${comment.body}`);
    if (comment.suggestion !== undefined) out.push(`  修正案: ${comment.suggestion || "（削除）"}`);
  }
  out.push("", `## 本文（${excerpt.start_line}〜${excerpt.end_line}行目）`);
  for (const row of excerpt.lines) out.push(`${String(row.line).padStart(5)} | ${row.text}`);
  out.push("", "## 同じファイルの他の未対応スレッド");
  const others = pack.other_open_threads.map(
    (o) => `- ${o.id} ${o.line}行目「${o.exact}」${o.author}: ${o.summary}`,
  );
  out.push(...(others.length > 0 ? others : ["なし"]));
  return out.join("\n");
}

export interface ProjectStats {
  project: string;
  threads: number;
  open: number;
  resolved: number;
  orphaned: number;
  comments: number;
  oldest_waiting_days: number | null;
  by_author: Record<string, number>;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** CLI の時刻形式（UTC、秒精度、末尾 Z）だけを受け付ける */
export function parseIso(value: string): Date {
  const date = new Date(value);
  if (!ISO_RE.test(value) || Number.isNaN(date.getTime())) {
    throw new Error(`時刻の形式が不正: ${value}`);
  }
  return date;
}

export function projectStats(
  project: string,
  threads: readonly ReviewThread[],
  now: Date = new Date(),
): ProjectStats {
  const open = threads.filter((t) => t.status === "open");
  const byAuthor: Record<string, number> = {};
  for (const thread of threads) {
    for (const comment of thread.comments) {
      byAuthor[comment.author] = (byAuthor[comment.author] ?? 0) + 1;
    }
  }
  let oldestWaitingDays: number | null = null;
  if (open.length > 0) {
    const oldest = Math.min(...open.map((t) => parseIso(t.created_at).getTime()));
    oldestWaitingDays = Math.round((now.getTime() - oldest) / 8_640_000) / 10;
  }
  return {
    project,
    threads: threads.length,
    open: open.length,
    resolved: threads.filter((t) => t.status === "resolved").length,
    orphaned: threads.filter((t) => t.status === "orphaned").length,
    comments: threads.reduce((sum, t) => sum + t.comments.length, 0),
    oldest_waiting_days: oldestWaitingDays,
    by_author: byAuthor,
  };
}

export function renderStats(stats: ProjectStats): string {
  const authors = Object.keys(stats.by_author)
    .sort(compare)
    .map((k) => `${k}=${stats.by_author[k]}`)
    .join(", ");
  return [
    `プロジェクト: ${stats.project}`,
    `スレッド: ${stats.threads}（未対応 ${stats.open} / 解決 ${stats.resolved} / 孤児 ${stats.orphaned}）`,
    `コメント: ${stats.comments}`,
    `最古の未対応の経過日数: ${stats.oldest_waiting_days ?? "-"}`,
    `著者別コメント数: ${authors || "-"}`,
  ].join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

/** 複数プロジェクトの集計を静的 HTML 1枚にまとめる。name はプロジェクトの表示名 */
export function renderDashboard(
  rows: readonly (ProjectStats & { name: string })[],
  generated: string,
): string {
  const body = rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.name)}</td><td>${r.threads}</td><td>${r.open}</td><td>${r.resolved}</td><td>${r.orphaned}</td><td>${r.oldest_waiting_days ?? "-"}</td></tr>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="ja">
<head><meta charset="utf-8"><title>Eliss レビュー状況</title></head>
<body>
<h1>Eliss レビュー状況</h1>
<p>生成日時: ${escapeHtml(generated)}</p>
<table border="1" cellspacing="0" cellpadding="6">
<thead><tr><th>プロジェクト</th><th>スレッド</th><th>未対応</th><th>解決</th><th>孤児</th><th>最古の未対応の経過日数</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</body>
</html>
`;
}

const STATUS_LABELS: Record<ReviewStatus, string> = {
  open: "🔴 未対応",
  resolved: "✅ 解決済み",
  orphaned: "⚠️ 孤児（引用文が原稿に見つからない）",
};

function expandTabs(text: string, size: number): string {
  let out = "";
  for (const ch of text) out += ch === "\t" ? " ".repeat(size - (out.length % size)) : ch;
  return out;
}

/** プレーンテキストを、GitHub で書いたとおりに見える Markdown にする（改行も保つ） */
export function escapeMarkdown(text: string): string {
  const lines = splitLines(text.replace(/^\n+|\n+$/g, "")).map((line) => {
    let body = line.replace(/^[ \t]+/, "");
    const indent = "&nbsp;".repeat(expandTabs(line.slice(0, line.length - body.length), 4).length);
    body = body
      .trimEnd()
      .replace(/([\\`*_[\]<>#|~&$])/g, "\\$1")
      .replace(/^([-+=])/, "\\$1")
      .replace(/^(\d+)([.)])/, "$1\\$2");
    return body ? indent + body : "";
  });
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i] && lines[i + 1]) lines[i] += "\\";
  }
  return lines.join("\n");
}

/** 文字列を Python と同じ順（コードポイント順）で比べる */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function renderMarkdown(threads: readonly ReviewThread[]): string {
  const blocks = ["# レビューコメント"];
  if (threads.length === 0) {
    blocks.push("コメントはありません。");
  } else {
    const [open, resolved, orphaned] = STATUSES.map(
      (s) => threads.filter((t) => t.status === s).length,
    );
    blocks.push(`未対応 ${open} 件 / 解決済み ${resolved} 件 / 孤児 ${orphaned} 件`);
  }
  const sorted = [...threads].sort(
    (a, b) =>
      compare(a.target, b.target) ||
      a.position.start - b.position.start ||
      compare(a.created_at, b.created_at) ||
      compare(a.id, b.id),
  );
  let target: string | null = null;
  for (const thread of sorted) {
    if (thread.target !== target) {
      target = thread.target;
      blocks.push(`## ${escapeMarkdown(target)}`);
    }
    const line = `${thread.status === "orphaned" ? "以前は" : ""}${thread.position.line}行目`;
    blocks.push(`### ${STATUS_LABELS[thread.status]}（${line}）`);
    blocks.push(
      escapeMarkdown(thread.anchor.exact)
        .split("\n")
        .map((q) => `> ${q}`.trimEnd())
        .join("\n"),
    );
    for (const comment of thread.comments) {
      const date = comment.created_at.replace("T", " ").replace("Z", " UTC");
      blocks.push(`**${escapeMarkdown(comment.author)}** — ${date}`);
      blocks.push(escapeMarkdown(comment.body));
      if (comment.suggestion !== undefined) {
        blocks.push(
          comment.suggestion ? `修正案:\n\n${escapeMarkdown(comment.suggestion)}` : "修正案: 削除",
        );
      }
    }
  }
  return `${blocks.join("\n\n")}\n`;
}

const HEADING_RE: Record<string, RegExp> = {
  ".typ": /^\s*=+\s+(.*?)(?:\s*<[^<>\s]+>)?\s*$/,
  ".tex": /^[^%]*\\(?:chapter|(?:sub)*section)\*?(?:\[[^\]]*\])?\{([^}]*)\}/,
};

/** line 行目を含む節の見出し。無ければ空文字。suffix は `.typ` などの拡張子 */
export function sectionOf(text: string, line: number, suffix: string): string {
  const pattern = HEADING_RE[suffix];
  if (!pattern) return "";
  const rows = text.split("\n").slice(0, line);
  for (let i = rows.length - 1; i >= 0; i--) {
    const found = pattern.exec(rows[i]);
    if (found) return found[1];
  }
  return "";
}

/** アンカーが text で占める [最初の行, 最後の行]。引き直せなければ null */
export function lineSpan(
  text: string,
  anchor: ReviewAnchor,
  position: ReviewPosition,
): [number, number] | null {
  const found = locateAnchor(text, anchor, position);
  if (!found) return null;
  const first = makePosition(text, found.start, found.end).line;
  return [first, first + countNewlines(text.slice(found.start, found.end).replace(/\n+$/, ""))];
}

/** `git diff -U0` のうち、side（0 は旧、1 は新）の行範囲が span に重なる hunk の行を返す */
export function hunksTouching(diff: string, span: [number, number], side: 0 | 1): string[] {
  const changed: string[] = [];
  let keep = false;
  let inHunk = false;
  for (const row of diff.split("\n")) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (header) {
      const start = Number(header[1 + side * 2]);
      const count = Number(header[2 + side * 2] ?? 1);
      // 行数 0 は「この行の直後への挿入・削除」
      const end = count ? start + count - 1 : start + 1;
      keep = start <= span[1] && end >= span[0];
      inHunk = true;
    } else if (inHunk && keep && (row[0] === "-" || row[0] === "+")) {
      const body = row.slice(1).trim();
      if (body) changed.push(`${row[0]} ${truncate(body, SUMMARY_LEN)}`);
    }
  }
  return changed;
}

export interface RebuttalRow {
  id: string;
  target: string;
  section: string;
  line: number;
  start: number;
  quote: string;
  comment: string;
  author: string;
  replies: { author: string; body: string }[];
  changes: string[];
  omitted_changes: number;
}

export type ReportFormat = "md" | "typ" | "tex";
export const REPORT_FORMATS = ["md", "typ", "tex", "json"] as const;

const REPORT_HEAD = ["指摘内容", "対応・修正内容", "対象ファイル・節"];

/** 1行分の3列。各列は文字列の行のリスト */
export function reportCells(row: RebuttalRow): [string[], string[], string[]] {
  const issue = [...splitLines(row.comment.trim()), `引用: ${words(row.quote)}`];
  const action = row.replies.flatMap((r) => splitLines(r.body.trim()));
  action.push(...(row.changes.length > 0 ? row.changes : ["該当箇所の差分なし"]));
  if (row.omitted_changes) action.push(`ほか ${row.omitted_changes} 行の変更`);
  const where = [row.target];
  if (row.section) where.push(row.section);
  where.push(`${row.line}行目`);
  return [issue, action, where];
}

function typstString(text: string): string {
  // JSON の \u エスケープは Typst の文字列では使えないので、制御文字は空白にする
  return JSON.stringify([...text].map((c) => (c < " " ? " " : c)).join(""));
}

const LATEX_SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
  ...Object.fromEntries([..."&%$#_{}"].map((c) => [c, `\\${c}`])),
};

function escapeLatex(text: string): string {
  // 行頭の - や + は \newline 直後でも文字のまま出る
  return [...text].map((c) => LATEX_SPECIAL[c] ?? c).join("");
}

export function renderReport(
  rows: readonly RebuttalRow[],
  format: ReportFormat,
  since: string,
): string {
  const title = `修正対照表（${since} 以降）`;
  const table = rows.map(reportCells);
  const empty = "基準点以降に解決されたコメントはありません。";
  let out: string[];
  if (format === "md") {
    out = [`# ${escapeMarkdown(title)}`, ""];
    if (table.length === 0) return `${[...out, empty].join("\n")}\n`;
    out.push(`| ${REPORT_HEAD.join(" | ")} |`, "| --- | --- | --- |");
    for (const cells of table) {
      out.push(`| ${cells.map((cell) => cell.map(escapeMarkdown).join("<br>")).join(" | ")} |`);
    }
  } else if (format === "typ") {
    out = [`#heading(${typstString(title)})`, ""];
    if (table.length === 0) return `${[...out, empty].join("\n")}\n`;
    out.push(
      "#table(",
      "  columns: (2fr, 3fr, 1fr),",
      `  table.header(${REPORT_HEAD.map((h) => `[*${h}*]`).join(", ")}),`,
    );
    for (const cells of table) {
      out.push(
        `  ${cells.map((cell) => `[${cell.map((line) => `#${typstString(line)}`).join(" \\ ")}],`).join(" ")}`,
      );
    }
    out.push(")");
  } else {
    out = ["% \\usepackage{longtable} が必要", `\\section*{${escapeLatex(title)}}`];
    if (table.length === 0) return `${[...out, empty].join("\n")}\n`;
    out.push(
      "\\begin{longtable}{|p{0.32\\linewidth}|p{0.40\\linewidth}|p{0.18\\linewidth}|}",
      "\\hline",
      `${REPORT_HEAD.join(" & ")} \\\\ \\hline \\endhead`,
    );
    for (const cells of table) {
      out.push(
        `${cells.map((cell) => cell.map(escapeLatex).join(" \\newline ")).join(" & ")} \\\\ \\hline`,
      );
    }
    out.push("\\end{longtable}");
  }
  return `${out.join("\n")}\n`;
}
