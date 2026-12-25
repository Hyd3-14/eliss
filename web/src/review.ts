import type { Files } from "./files";

/**
 * Eliss レビュー形式（docs/review-format.md、試作 v0）のブラウザ側実装。
 *
 * スレッドはプロジェクトファイルとして扱い、`.review/threads/<id>.json`
 * （1スレッド1ファイル）を Files の中の1エントリとして読み書きする。
 * 再アンカー手順は仕様どおりで、Python 側の参照実装（tools/eliss_review.py の
 * locate）と同じ意味を持つ。ここはすべて純粋関数で、CodeMirror へは依らない。
 * 仕様が正で、このモジュールはその写しである。
 */

export const FORMAT_VERSION = 1;
/** prefix / suffix の最大文字数（仕様の文脈の上限） */
export const CONTEXT_LEN = 32;
/** スレッドファイルの置き場所（プロジェクトルートからの相対パス） */
export const THREADS_PREFIX = ".review/threads/";
/** ブラウザで追加するコメントの author（短い ID に限定する仕様に従う固定値） */
export const DEFAULT_AUTHOR = "local";

export type ReviewStatus = "open" | "resolved" | "orphaned";

export const KIND_LABEL = {
  typo: "誤字",
  phrasing: "表現",
  logic: "論理",
  citation: "引用",
  question: "質問",
} as const;
export type ReviewKind = keyof typeof KIND_LABEL;

/** スレッドの任意の分類（指摘種別とブロッカー） */
export interface ReviewTags {
  kind?: ReviewKind;
  blocking?: boolean;
}

export interface ReviewAnchor {
  type: "TextQuoteSelector";
  exact: string;
  prefix: string;
  suffix: string;
  /** Typst のラベル名（山括弧を除く）。あれば引用文より優先する */
  label?: string;
  [key: string]: unknown;
}

export interface ReviewPosition {
  start: number;
  end: number;
  /** 1 始まりの行番号（控えであり、アンカーの基準ではない） */
  line: number;
  [key: string]: unknown;
}

export interface ReviewComment {
  id: string;
  author: string;
  created_at: string;
  body: string;
  /** 任意。引用文（anchor.exact）の置換後の文字列。空文字は削除の提案 */
  suggestion?: string;
  /** 任意。再アンカー前の引用文。現在の anchor.exact と違う修正案は採用しない */
  suggestion_for?: string;
  [key: string]: unknown;
}

export interface ReviewThread {
  version: number;
  id: string;
  target: string;
  anchor: ReviewAnchor;
  position: ReviewPosition;
  status: ReviewStatus;
  created_at: string;
  updated_at: string;
  comments: ReviewComment[];
  /** 任意。他のツールが仕様外の値を書いても読めるように string で持つ */
  kind?: string;
  blocking?: boolean;
  /** 仕様の未知フィールドは消さずに保持する */
  [key: string]: unknown;
}

/** Files の中にあるスレッドファイル1件（パスと実体の組） */
export interface ThreadFile {
  path: string;
  thread: ReviewThread;
}

/** 再アンカーの結果。range が null のときは孤児として扱う */
export interface ResolvedThread {
  path: string;
  thread: ReviewThread;
  range: { start: number; end: number } | null;
  /** 解決し直したときの状態（保存値ではなく、その場で計算した値） */
  status: ReviewStatus;
  /** range があれば解決後の位置、無ければ最後に解決できた位置を残す */
  position: ReviewPosition;
}

const THREAD_ID_RE = /^thr-[0-9a-f]{12}$/;
const COMMENT_ID_RE = /^cmt-[0-9a-f]{12}$/;
const STATUSES: readonly ReviewStatus[] = ["open", "resolved", "orphaned"];

export function threadPath(id: string): string {
  return `${THREADS_PREFIX}${id}.json`;
}

export function isThreadPath(path: string): boolean {
  return (
    path.startsWith(THREADS_PREFIX) &&
    path.endsWith(".json") &&
    path.length > THREADS_PREFIX.length + ".json".length
  );
}

/** UTC の ISO 8601（秒精度、末尾は Z）。CLI の出力形式に合わせる */
export function nowIso(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** `thr-` / `cmt-` + 16進数12桁 の ID を作る */
export function newId(prefix: "thr" | "cmt"): string {
  const bytes = new Uint8Array(6);
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.getRandomValues) {
    cryptoObject.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

function labelToken(label: string): string {
  return `<${label}>`;
}

function allStarts(text: string, needle: string): number[] {
  const starts: number[] = [];
  if (needle === "") return starts;
  let pos = text.indexOf(needle);
  while (pos !== -1) {
    starts.push(pos);
    pos = text.indexOf(needle, pos + 1);
  }
  return starts;
}

/**
 * アンカーを本文から探す。手順は仕様の再アンカー手順どおり:
 * 0. label があり `<label>` が1件だけあればその位置
 * 1. exact の完全一致が1件だけならそれ
 * 2. 複数件なら prefix + exact + suffix の文脈一致で1件に絞る
 * 3. なお複数なら position の開始位置に一番近い候補。同じ距離なら決めない
 * 4. 見つからない／決まらないときは null（孤児）
 */
export function locateAnchor(
  text: string,
  anchor: Pick<ReviewAnchor, "exact" | "prefix" | "suffix" | "label">,
  position?: Pick<ReviewPosition, "start"> | null,
): { start: number; end: number } | null {
  const label = anchor.label;
  if (label) {
    const token = labelToken(label);
    const starts = allStarts(text, token);
    if (starts.length === 1) {
      return { start: starts[0], end: starts[0] + token.length };
    }
  }
  const exact = anchor.exact;
  const starts = allStarts(text, exact);
  if (starts.length === 0) return null;
  if (starts.length === 1) return { start: starts[0], end: starts[0] + exact.length };

  const prefix = anchor.prefix ?? "";
  const suffix = anchor.suffix ?? "";
  const inContext = starts.filter(
    (s) =>
      text.slice(Math.max(0, s - prefix.length), s) === prefix &&
      text.slice(s + exact.length, s + exact.length + suffix.length) === suffix,
  );
  if (inContext.length === 1) return { start: inContext[0], end: inContext[0] + exact.length };

  const pool = inContext.length > 0 ? inContext : starts;
  if (!position) return null;
  const ranked = pool.map((s) => Math.abs(s - position.start)).sort((a, b) => a - b);
  if (ranked.length > 1 && ranked[0] === ranked[1]) return null;
  let best = pool[0];
  for (const s of pool) {
    if (Math.abs(s - position.start) < Math.abs(best - position.start)) best = s;
  }
  return { start: best, end: best + exact.length };
}

const CANDIDATE_LIMIT = 3;
const CANDIDATE_POOL = 10;
const CANDIDATE_MIN_SIMILARITY = 0.6;
const CANDIDATE_MIN_QUOTE = 4;

/** 再アンカーの候補。score は 0〜1 */
export interface ReanchorCandidate extends ReviewPosition {
  text: string;
  score: number;
}

/** text の終了位置ごとに、pattern との編集距離が最小の部分文字列を visit へ渡す */
function approximateMatches(
  text: string,
  pattern: string,
  visit: (distance: number, start: number, end: number) => void,
): void {
  // shortcut: O(text × pattern)。長い引用文で遅くなったら、完全一致する断片の周辺に絞る
  const size = pattern.length;
  const cost = Int32Array.from({ length: size + 1 }, (_, i) => i);
  const start = new Int32Array(size + 1);
  for (let end = 1; end <= text.length; end++) {
    const char = text[end - 1];
    let diag = cost[0];
    let diagStart = start[0];
    start[0] = end;
    for (let i = 1; i <= size; i++) {
      let best = diag + (pattern[i - 1] === char ? 0 : 1);
      let bestStart = diagStart;
      if (cost[i] + 1 < best) {
        best = cost[i] + 1;
        bestStart = start[i];
      }
      if (cost[i - 1] + 1 < best) {
        best = cost[i - 1] + 1;
        bestStart = start[i - 1];
      }
      diag = cost[i];
      diagStart = start[i];
      cost[i] = best;
      start[i] = bestStart;
    }
    visit(cost[size], start[size], end);
  }
}

/** 編集距離を長いほうの長さで割って、0〜1 の類似度にする */
function similarity(a: string, b: string): number {
  if (a === "" && b === "") return 1;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(diag + (a[i - 1] === b[j - 1] ? 0 : 1), row[j] + 1, row[j - 1] + 1);
      diag = row[j];
      row[j] = next;
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}

/** 孤児の引用文に似た箇所を、良い順に最大3件返す。妥当な候補が無ければ空 */
export function reanchorCandidates(
  text: string,
  anchor: Pick<ReviewAnchor, "exact" | "prefix" | "suffix">,
  position?: Pick<ReviewPosition, "start"> | null,
): ReanchorCandidate[] {
  const { exact, prefix, suffix } = anchor;
  if (exact.trim().length < CANDIDATE_MIN_QUOTE) return [];
  const hits: { score: number; start: number; end: number }[] = [];
  approximateMatches(text, exact, (distance, from, to) => {
    let start = from;
    let end = to;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (start === end) return;
    const score = 1 - distance / Math.max(exact.length, end - start);
    if (score >= CANDIDATE_MIN_SIMILARITY) hits.push({ score, start, end });
  });
  hits.sort((a, b) => b.score - a.score || a.start - b.start || a.end - b.end);
  const pool: typeof hits = [];
  for (const hit of hits) {
    if (pool.every((p) => hit.end <= p.start || hit.start >= p.end)) {
      pool.push(hit);
      if (pool.length === CANDIDATE_POOL) break;
    }
  }
  const origin = position?.start ?? 0;
  return pool
    .map(({ score, start, end }) => {
      const context =
        (similarity(prefix, text.slice(Math.max(0, start - prefix.length), start)) +
          similarity(suffix, text.slice(end, end + suffix.length))) /
        2;
      return { score: 0.8 * score + 0.2 * context, start, end };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs(a.start - origin) - Math.abs(b.start - origin) ||
        a.start - b.start,
    )
    .slice(0, CANDIDATE_LIMIT)
    .map(({ score, start, end }) => ({
      ...makePosition(text, start, end),
      text: text.slice(start, end),
      score: Math.round(score * 1000) / 1000,
    }));
}

/** スレッドを範囲 [start, end) へ付け直して、未対応に戻す */
export function reanchorThread(
  thread: ReviewThread,
  text: string,
  start: number,
  end: number,
  now: string = nowIso(),
): ReviewThread {
  const anchor: ReviewAnchor = { ...thread.anchor, ...buildAnchor(text, start, end) };
  delete anchor.label;
  return {
    ...thread,
    anchor,
    position: makePosition(text, start, end),
    status: "open",
    updated_at: now,
    // 修正案は元の引用文への案なので、付け直した先へは採用させない
    comments: thread.comments.map((comment) =>
      comment.suggestion === undefined
        ? comment
        : { ...comment, suggestion_for: comment.suggestion_for ?? thread.anchor.exact },
    ),
  };
}

export function makePosition(text: string, start: number, end: number): ReviewPosition {
  let line = 1;
  for (let i = 0; i < start && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return { start, end, line };
}

/** 範囲 [start, end) からアンカーを作る。文脈は最大32文字に切る */
export function buildAnchor(
  text: string,
  start: number,
  end: number,
  label?: string,
): ReviewAnchor {
  const anchor: ReviewAnchor = {
    type: "TextQuoteSelector",
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT_LEN), start),
    suffix: text.slice(end, end + CONTEXT_LEN),
  };
  if (label) anchor.label = label;
  return anchor;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidPosition(value: unknown): value is ReviewPosition {
  if (!isRecord(value)) return false;
  return (
    Number.isInteger(value.start) &&
    (value.start as number) >= 0 &&
    Number.isInteger(value.end) &&
    (value.end as number) >= 0 &&
    Number.isInteger(value.line) &&
    (value.line as number) >= 1
  );
}

/**
 * 1ファイル分の JSON をスレッドとして検証する。
 * 壊れたファイルや知らない version は null（ブラウザでは一覧から外すだけで、
 * ファイル自体は消さない）。未知フィールドはそのまま残す。
 */
export function parseThread(content: string): ReviewThread | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== FORMAT_VERSION) return null;
  if (typeof parsed.id !== "string" || !THREAD_ID_RE.test(parsed.id)) return null;
  if (typeof parsed.target !== "string" || parsed.target === "") return null;
  if (!STATUSES.includes(parsed.status as ReviewStatus)) return null;
  if (typeof parsed.created_at !== "string" || typeof parsed.updated_at !== "string") return null;
  if (!isValidPosition(parsed.position)) return null;

  const anchor = parsed.anchor;
  if (!isRecord(anchor)) return null;
  if (anchor.type !== "TextQuoteSelector") return null;
  if (typeof anchor.exact !== "string" || anchor.exact === "") return null;
  if (typeof anchor.prefix !== "string" || typeof anchor.suffix !== "string") return null;
  if (
    anchor.label !== undefined &&
    (typeof anchor.label !== "string" || !/^[^\s<>]+$/.test(anchor.label))
  ) {
    return null;
  }

  const comments = parsed.comments;
  if (!Array.isArray(comments) || comments.length === 0) return null;
  for (const comment of comments) {
    if (!isRecord(comment)) return null;
    if (typeof comment.id !== "string" || !COMMENT_ID_RE.test(comment.id)) return null;
    if (typeof comment.author !== "string" || comment.author === "") return null;
    if (typeof comment.created_at !== "string") return null;
    if (typeof comment.body !== "string" || comment.body === "") return null;
    if (comment.suggestion !== undefined && typeof comment.suggestion !== "string") return null;
  }
  return parsed as unknown as ReviewThread;
}

/** プロジェクトファイル群から `.review/threads/*.json` のスレッドを読む */
export function loadThreads(files: Files): ThreadFile[] {
  const result: ThreadFile[] = [];
  for (const path of Object.keys(files).sort()) {
    if (!isThreadPath(path)) continue;
    const thread = parseThread(files[path]);
    if (thread) result.push({ path, thread });
  }
  return result;
}

/** ファイル名の変更に合わせて原稿を移し、そのファイルを指すスレッドの target も追従させる */
export function renameFile(files: Files, from: string, to: string): Files {
  const { [from]: source = "", ...next } = files;
  next[to] = source;
  for (const { path, thread } of loadThreads(next)) {
    if (thread.target === from) next[path] = serializeThread({ ...thread, target: to });
  }
  return next;
}

/** CLI と同じ形（2字下げの JSON + 末尾改行）で直列化する */
export function serializeThread(thread: ReviewThread): string {
  return `${JSON.stringify(thread, null, 2)}\n`;
}

/**
 * スレッド1件を現在の本文に対して解決する。
 * 状態の遷移は Python の reanchor と同じ: 見つからなければ resolved 以外を
 * orphaned に、orphaned が見つかれば open に戻す。位置は見つかったときだけ更新する。
 * 対象ファイルが無ければ見つからない扱いにする。
 */
export function resolveThread(entry: ThreadFile, text: string | undefined): ResolvedThread {
  const { thread } = entry;
  const found = text === undefined ? null : locateAnchor(text, thread.anchor, thread.position);
  if (!found) {
    return {
      path: entry.path,
      thread,
      range: null,
      status: thread.status === "resolved" ? "resolved" : "orphaned",
      position: thread.position,
    };
  }
  return {
    path: entry.path,
    thread,
    range: found,
    status: thread.status === "orphaned" ? "open" : thread.status,
    position: text === undefined ? thread.position : makePosition(text, found.start, found.end),
  };
}

export function resolveThreads(entries: ThreadFile[], files: Files): ResolvedThread[] {
  return entries.map((entry) => resolveThread(entry, files[entry.thread.target]));
}

/**
 * 再アンカー結果をスレッド実体へ反映した新しいスレッドを返す。
 * 位置も状態も変わらなければ null（書き戻し不要）。
 * 未知フィールドはそのまま残す。
 */
export function withResolvedPosition(
  resolved: ResolvedThread,
  now: string = nowIso(),
): ReviewThread | null {
  const { thread } = resolved;
  const positionChanged =
    resolved.range !== null &&
    (resolved.position.start !== thread.position.start ||
      resolved.position.end !== thread.position.end ||
      resolved.position.line !== thread.position.line);
  if (resolved.status === thread.status && !positionChanged) return null;
  return {
    ...thread,
    position: resolved.range !== null ? resolved.position : thread.position,
    status: resolved.status,
    updated_at: now,
  };
}

export interface CreateThreadOptions {
  target: string;
  text: string;
  start: number;
  end: number;
  body: string;
  author?: string;
  tags?: ReviewTags;
  /** テスト用の注入点。通常は現在時刻とランダム ID が使われる */
  createdAt?: string;
  threadId?: string;
  commentId?: string;
}

/** 返信を足した新しいスレッドを返す。解決済みへの返信は open に戻す（仕様） */
export function addReply(
  thread: ReviewThread,
  body: string,
  now: string = nowIso(),
  author: string = DEFAULT_AUTHOR,
): ReviewThread {
  if (body.trim() === "") {
    throw new Error("返信の本文を入力してください");
  }
  return {
    ...thread,
    status: thread.status === "resolved" ? "open" : thread.status,
    updated_at: now,
    comments: [
      ...thread.comments,
      { id: newId("cmt"), author: author.trim() || DEFAULT_AUTHOR, created_at: now, body },
    ],
  };
}

export function setThreadStatus(
  thread: ReviewThread,
  status: "open" | "resolved",
  now: string = nowIso(),
): ReviewThread {
  return { ...thread, status, updated_at: now };
}

/** 再アンカーより前の引用文に向けた修正案か */
export function isStaleSuggestion(thread: ReviewThread, comment: ReviewComment): boolean {
  return comment.suggestion_for !== undefined && comment.suggestion_for !== thread.anchor.exact;
}

/** 修正案で置き換える範囲。引用文そのものを指せないときは null（誤書き換えを防ぐ） */
export function suggestionRange(
  resolved: ResolvedThread,
  text: string,
): { start: number; end: number } | null {
  if (resolved.status === "orphaned") return null;
  const { exact, prefix, suffix, label } = resolved.thread.anchor;
  // label アンカーの range はラベルの位置なので、引用文は引用文だけで探し直す
  const range = label ? locateAnchor(text, { exact, prefix, suffix }) : resolved.range;
  return range && text.slice(range.start, range.end) === exact ? range : null;
}

/** 修正案を採用した本文と、解決にしたスレッドを返す。採用できなければ null */
export function acceptSuggestion(
  resolved: ResolvedThread,
  text: string,
  suggestion: string,
  now: string = nowIso(),
): { text: string; thread: ReviewThread } | null {
  const range = suggestionRange(resolved, text);
  const offered = resolved.thread.comments.filter((c) => c.suggestion === suggestion);
  const stale = offered.length > 0 && offered.every((c) => isStaleSuggestion(resolved.thread, c));
  if (!range || stale || resolved.status === "resolved") return null;
  const next = text.slice(0, range.start) + suggestion + text.slice(range.end);
  return {
    text: next,
    thread: {
      ...setThreadStatus(resolved.thread, "resolved", now),
      position: makePosition(next, range.start, range.start + suggestion.length),
    },
  };
}

/** 選択範囲 [start, end) から新規スレッドを作る。仕様の形式どおりの JSON 実体を返す */
export function createThread(options: CreateThreadOptions): ReviewThread {
  const { target, text, start, end, body } = options;
  if (start < 0 || end > text.length || start >= end) {
    throw new Error("コメントの対象範囲が空です");
  }
  if (body.trim() === "") {
    throw new Error("コメント本文を入力してください");
  }
  const timestamp = options.createdAt ?? nowIso();
  return {
    version: FORMAT_VERSION,
    id: options.threadId ?? newId("thr"),
    target,
    anchor: buildAnchor(text, start, end),
    position: makePosition(text, start, end),
    status: "open",
    created_at: timestamp,
    updated_at: timestamp,
    comments: [
      {
        id: options.commentId ?? newId("cmt"),
        author: options.author ?? DEFAULT_AUTHOR,
        created_at: timestamp,
        body,
      },
    ],
    ...(options.tags?.kind ? { kind: options.tags.kind } : {}),
    ...(options.tags?.blocking ? { blocking: true } : {}),
  };
}

const SENTENCE_TERMINATORS = new Set(["。", "！", "？"]);

function isSentenceTerminator(text: string, index: number): boolean {
  const ch = text[index];
  if (SENTENCE_TERMINATORS.has(ch)) return true;
  if (ch === "." || ch === "!" || ch === "?") {
    // 小数点などを文の区切りと誤認しないよう、次が空白・改行・末尾のときだけ区切りにする
    const next = text[index + 1];
    return next === undefined || /\s/.test(next);
  }
  return false;
}

/**
 * カーソル位置を含む「文」の範囲を返す。
 * 文の区切りは 。！？ と、空白に続く . ! ?、および改行。
 * 両端の空白は取り除く。空行などでは start === end になることがある。
 */
export function sentenceRange(text: string, position: number): { start: number; end: number } {
  const pos = Math.max(0, Math.min(position, text.length));
  let start = pos;
  while (start > 0 && text[start - 1] !== "\n" && !isSentenceTerminator(text, start - 1)) {
    start--;
  }
  let end = pos;
  while (end < text.length && text[end] !== "\n" && !isSentenceTerminator(text, end)) {
    end++;
  }
  if (end < text.length && isSentenceTerminator(text, end)) end++;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

/** 選択があればそのまま、無ければカーソル位置の文を対象範囲にする */
export function selectionOrSentenceRange(
  text: string,
  from: number,
  to: number,
): { start: number; end: number } {
  if (from !== to) {
    return { start: Math.min(from, to), end: Math.max(from, to) };
  }
  return sentenceRange(text, from);
}

/** サンプルのために使う引用文（sample.typ の本文に存在する1文） */
export const SAMPLE_EXACT = "コンパイルエラーは位置つきで下のパネルに出ます";

/**
 * 初回表示用のサンプルスレッド。本文に引用文があればそのアンカーでスレッドを作る。
 * 固定 ID のサンプルなので、作り直しても同じファイルになる。
 */
export function sampleThread(text: string): { path: string; thread: ReviewThread } | null {
  const start = text.indexOf(SAMPLE_EXACT);
  if (start === -1) return null;
  const thread = createThread({
    target: "main.typ",
    text,
    start,
    end: start + SAMPLE_EXACT.length,
    body: "エラーが出たら、ここに診断が表示されます。わざと壊して動きを確認してみてください。",
    createdAt: "2026-12-14T00:00:00Z",
    threadId: "thr-000000000001",
    commentId: "cmt-000000000001",
  });
  return { path: threadPath(thread.id), thread };
}
