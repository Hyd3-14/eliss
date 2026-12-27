import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { inflateSync, constants as zlibConstants } from "node:zlib";
import {
  CONTEXT_LINES,
  DIFF_LINES,
  contextPack,
  hunksTouching,
  lineSpan,
  projectStats,
  renderDashboard,
  renderMarkdown,
  sectionOf,
  type ContextPack,
  type ProjectStats,
  type RebuttalRow,
} from "./reports.ts";
import {
  needsPdf,
  preflightResult,
  pdfStreams,
  scanPdf,
  unresolvedReferences,
  type PdfFacts,
  type PreflightOptions,
  type PreflightResult,
  type SourceFile,
} from "./preflight.ts";
import {
  FORMAT_VERSION,
  KINDS,
  LABEL_RE,
  buildAnchor,
  labelToken,
  locateAnchor,
  makePosition,
  nearestToLabel,
  newId,
  nowIso,
  reanchorCandidates,
  reanchorThread,
  serializeThread,
  type ReanchorCandidate,
  type ReviewKind,
  type ReviewPosition,
  type ReviewStatus,
  type ReviewThread,
} from "./review.ts";

/**
 * `--project` で指定した論文 repo の `.review/` を読み書きする Node 側の操作。
 * CLI と MCP サーバーはこの関数を呼ぶだけの薄い変換層にする。
 */

/** 利用者に見せるエラー。CLI は終了コード 1、MCP はツールの失敗にする */
export class ReviewError extends Error {}

function fail(message: string): never {
  throw new ReviewError(message);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** 存在しないパスでも、存在する祖先と symlink（切れていても）をたどって実体のパスにする */
function resolveLoose(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  let link = false;
  try {
    link = lstatSync(absolute).isSymbolicLink();
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  if (link) return resolveLoose(resolve(dirname(absolute), readlinkSync(absolute)));
  const parent = dirname(absolute);
  return parent === absolute ? absolute : join(resolveLoose(parent), basename(absolute));
}

/** プロジェクトルートからの相対パスを解決する。`..`、絶対パス、symlink でのルート外は拒否する */
export function insideProject(project: string, path: string): string {
  const root = resolveLoose(project);
  const resolved = resolveLoose(join(root, path));
  const rel = relative(root, resolved);
  if (isAbsolute(path) || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    fail(`プロジェクトルートの外は扱えない: ${path}`);
  }
  return resolved;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 改行は `\n` にそろえて読む（試作の Python 版の読み方と同じ） */
function readText(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
}

export function reviewDir(project: string): string {
  return join(project, ".review", "threads");
}

const THREADS = join(".review", "threads");
const AUTHORS = join(".review", "authors.json");

export function readTarget(project: string, target: string): string {
  const path = insideProject(project, target);
  if (!isFile(path)) fail(`対象ファイルが見つからない: ${target}`);
  return readText(path);
}

/**
 * スレッドを読む。知らない version は拒否する（checkVersion=false は migrate 専用）。
 * 未知のフィールドはオブジェクトにそのまま残るので、書き戻しでも消えない。
 */
export function loadThreads(project: string, checkVersion = true): ReviewThread[] {
  const directory = reviewDir(project);
  let names: string[];
  try {
    if (!statSync(directory).isDirectory()) return [];
    names = readdirSync(directory)
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const threads: ReviewThread[] = [];
  for (const name of names) {
    const path = insideProject(project, join(THREADS, name));
    if (!isFile(path)) continue;
    let thread: ReviewThread;
    try {
      thread = JSON.parse(readFileSync(path, "utf8")) as ReviewThread;
    } catch {
      fail(`スレッドファイルを JSON として読めない: ${join(directory, name)}`);
    }
    if (checkVersion && thread.version !== FORMAT_VERSION) {
      fail(
        `知らない version のスレッドは扱わない: ${join(directory, name)} (version=${JSON.stringify(thread.version)}。対応は ${FORMAT_VERSION}。旧版なら migrate を使う)`,
      );
    }
    threads.push(thread);
  }
  return threads;
}

export function saveThread(project: string, thread: ReviewThread): string {
  const directory = insideProject(project, THREADS);
  const path = insideProject(project, join(THREADS, `${thread.id}.json`));
  if (dirname(path) !== directory) fail(`スレッド ID が不正: ${thread.id}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path, serializeThread(thread), "utf8");
  return path;
}

export function findThread(project: string, threadId: string): ReviewThread {
  const thread = loadThreads(project).find((t) => t.id === threadId);
  return thread ?? fail(`スレッドが見つからない: ${threadId}`);
}

/** git の標準出力を返す。失敗したら null。外部 diff などの設定は使わない */
function git(project: string, ...args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", project, ...args], {
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

function gitEmail(project: string): string | null {
  return git(project, "config", "user.email")?.trim() || null;
}

/** author があればそれを、無ければ git のメールを authors.json で引いた ID を返す */
export function resolveAuthor(project: string, explicit?: string): string {
  if (explicit) return explicit;
  const path = insideProject(project, AUTHORS);
  const email = gitEmail(project);
  if (email && isFile(path)) {
    const malformed = () =>
      fail(
        `${join(project, AUTHORS)} の形が不正: ID をキーにした辞書で、値に emails の配列を持たせる`,
      );
    let table: unknown;
    try {
      table = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      malformed();
    }
    if (typeof table !== "object" || table === null || Array.isArray(table)) malformed();
    const ids: string[] = [];
    for (const [id, entry] of Object.entries(table as Record<string, unknown>)) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) malformed();
      const emails: unknown = (entry as { emails?: unknown }).emails ?? [];
      if (!Array.isArray(emails) || !emails.every((e) => typeof e === "string")) malformed();
      if ((emails as string[]).some((e) => e.toLowerCase() === email.toLowerCase())) ids.push(id);
    }
    if (ids.length === 1) return ids[0];
    if (ids.length > 1) fail(`メール ${email} が複数の ID に対応している: ${ids.join(", ")}`);
  }
  fail(
    "author を決められない。--author を指定するか、.review/authors.json に git config user.email のメールを登録する",
  );
}

function checkKind(kind: string | undefined): void {
  if (kind && !(KINDS as string[]).includes(kind)) {
    fail(`kind は ${KINDS.join(", ")} のどれかにする: ${kind}`);
  }
}

export interface AddOptions {
  file: string;
  body: string;
  quote?: string;
  label?: string;
  author?: string;
  prefix?: string;
  suffix?: string;
  kind?: ReviewKind;
  blocking?: boolean;
}

export function addThread(project: string, options: AddOptions): ReviewThread {
  const { file, body, quote, label, kind } = options;
  checkKind(kind);
  const text = readTarget(project, file);
  if (label && !LABEL_RE.test(label)) fail(`ラベル名に空白と山括弧は使えない: ${label}`);
  if (!quote && !label) fail("--quote か --label のどちらかが要る");
  let labelRange: { start: number; end: number } | null = null;
  if (label) {
    labelRange = locateAnchor(text, { exact: labelToken(label), prefix: "", suffix: "" });
    if (!labelRange) fail(`ラベルが対象ファイル内で一意に見つからない: ${labelToken(label)}`);
  }
  let quoteRange = labelRange;
  if (quote) {
    quoteRange = locateAnchor(text, {
      exact: quote,
      prefix: options.prefix ?? "",
      suffix: options.suffix ?? "",
    });
    if (!quoteRange && labelRange) quoteRange = nearestToLabel(text, quote, labelRange.start);
    if (!quoteRange) fail(`引用文が対象ファイル内で一意に見つからない: ${quote}`);
  }
  const range = (labelRange ?? quoteRange)!;
  const author = resolveAuthor(project, options.author);
  const now = nowIso();
  const thread: ReviewThread = {
    version: FORMAT_VERSION,
    id: newId("thr"),
    target: file,
    anchor: buildAnchor(text, quoteRange!.start, quoteRange!.end, label),
    position: makePosition(text, range.start, range.end),
    status: "open",
    created_at: now,
    updated_at: now,
    comments: [{ id: newId("cmt"), author, created_at: now, body }],
  };
  if (kind) thread.kind = kind;
  if (options.blocking) thread.blocking = true;
  saveThread(project, thread);
  return thread;
}

export interface ListOptions {
  status?: ReviewStatus;
  kind?: ReviewKind;
  blocking?: boolean;
}

export function listThreads(project: string, options: ListOptions = {}): ReviewThread[] {
  const { status, kind, blocking } = options;
  return loadThreads(project).filter(
    (t) =>
      (!status || t.status === status) &&
      (!kind || t.kind === kind) &&
      (blocking === undefined || (t.blocking === true) === blocking),
  );
}

export interface ReplyOptions {
  body: string;
  author?: string;
  suggestion?: string;
}

export function replyThread(
  project: string,
  threadId: string,
  options: ReplyOptions,
): ReviewThread {
  const thread = findThread(project, threadId);
  const now = nowIso();
  const comment: ReviewThread["comments"][number] = {
    id: newId("cmt"),
    author: resolveAuthor(project, options.author),
    created_at: now,
    body: options.body,
  };
  if (options.suggestion !== undefined) comment.suggestion = options.suggestion;
  thread.comments.push(comment);
  if (thread.status === "resolved") thread.status = "open";
  thread.updated_at = now;
  saveThread(project, thread);
  return thread;
}

export function resolveThread(project: string, threadId: string): ReviewThread {
  const thread = findThread(project, threadId);
  thread.status = "resolved";
  thread.updated_at = nowIso();
  saveThread(project, thread);
  return thread;
}

/** 1スレッドの対応に要る文脈をまとめる。`.review/` は書き換えない */
export function contextOf(
  project: string,
  threadId: string,
  lines: number = CONTEXT_LINES,
): ContextPack {
  if (lines < 0) fail(`lines は 0 以上にする: ${lines}`);
  const threads = loadThreads(project);
  const thread =
    threads.find((t) => t.id === threadId) ?? fail(`スレッドが見つからない: ${threadId}`);
  const target = insideProject(project, thread.target);
  const text = readTarget(project, thread.target);
  const others = threads.filter(
    (t) => t.id !== threadId && t.status === "open" && insideProject(project, t.target) === target,
  );
  return contextPack(thread, text, others, lines);
}

/** 解決済みでなく、現在の本文にアンカーを引き直せないスレッドなら本文を返す。それ以外は null */
export function orphanedText(project: string, thread: ReviewThread): string | null {
  if (thread.status === "resolved" || !isFile(insideProject(project, thread.target))) return null;
  const text = readTarget(project, thread.target);
  return locateAnchor(text, thread.anchor, thread.position) ? null : text;
}

export interface AnchorSuggestions {
  id: string;
  exact: string;
  candidates: ReanchorCandidate[];
}

/** 孤児スレッドの再アンカー候補を返す。孤児でなければ候補は空。`.review/` は書き換えない */
export function suggestAnchors(project: string, threadId: string): AnchorSuggestions {
  const thread = findThread(project, threadId);
  const text = orphanedText(project, thread);
  return {
    id: threadId,
    exact: thread.anchor.exact,
    candidates: text === null ? [] : reanchorCandidates(text, thread.anchor, thread.position),
  };
}

/** 孤児がいれば、全孤児（threadId があればそれだけ）の再アンカー候補 */
export function suggestAllAnchors(project: string, threadId?: string): AnchorSuggestions[] {
  const ids = threadId
    ? [threadId]
    : loadThreads(project)
        .filter((t) => orphanedText(project, t) !== null)
        .map((t) => t.id);
  return ids.map((id) => suggestAnchors(project, id));
}

/** 孤児スレッドを、候補の番号（1始まり）か文字オフセットで指定した範囲へ付け直す */
export function reanchorTo(
  project: string,
  threadId: string,
  target: { candidate: number } | { start?: number; end?: number },
): ReviewThread {
  const thread = findThread(project, threadId);
  const text = orphanedText(project, thread);
  if (text === null) fail(`孤児でないスレッドは付け直せない: ${threadId}`);
  let range: { start?: number; end?: number };
  if ("candidate" in target) {
    const found = reanchorCandidates(text, thread.anchor, thread.position);
    if (!(target.candidate >= 1 && target.candidate <= found.length)) {
      fail(`候補 ${target.candidate} は無い（候補は ${found.length} 件）`);
    }
    range = found[target.candidate - 1];
  } else {
    range = target;
  }
  const { start, end } = range;
  if (
    start === undefined ||
    end === undefined ||
    !(start >= 0 && start < end && end <= text.length) ||
    !text.slice(start, end).trim()
  ) {
    fail(`範囲が不正: start=${start ?? "なし"} end=${end ?? "なし"}`);
  }
  const next = reanchorThread(thread, text, start, end);
  saveThread(project, next);
  return next;
}

export interface ReanchorOutcome {
  id: string;
  result: "anchored" | "orphaned";
  position: ReviewPosition;
}

/** 原稿の編集後に、全スレッドのアンカーを引き直して書き戻す */
export function reanchorAll(project: string): ReanchorOutcome[] {
  return loadThreads(project).map((thread) => {
    const path = insideProject(project, thread.target);
    const text = isFile(path) ? readText(path) : null;
    const found = text === null ? null : locateAnchor(text, thread.anchor, thread.position);
    let result: ReanchorOutcome["result"];
    if (!found || text === null) {
      if (thread.status !== "resolved") thread.status = "orphaned";
      result = "orphaned";
    } else {
      thread.position = makePosition(text, found.start, found.end);
      if (thread.status === "orphaned") thread.status = "open";
      result = "anchored";
    }
    thread.updated_at = nowIso();
    saveThread(project, thread);
    return { id: thread.id, result, position: thread.position };
  });
}

/** 版を上げたときに、旧版 N のスレッドを版 N+1 へ書き換える関数を置く（今は v1 だけなので空） */
export const MIGRATIONS: Record<number, (thread: ReviewThread) => ReviewThread> = {};

/**
 * 旧版のスレッドを現行の版へ一括で書き換える。1 commit にする運用は仕様に従う。
 * 混在期間を作らないため、全件を移行できると確かめてから書く。
 */
export function migrate(project: string): { version: number; migrated: string[] } {
  const updated: ReviewThread[] = [];
  for (const thread of loadThreads(project, false)) {
    const version = thread.version as unknown;
    if (!Number.isInteger(version) || (version as number) > FORMAT_VERSION) {
      fail(`知らない version のスレッドがある: ${thread.id} (version=${JSON.stringify(version)})`);
    }
    if (version === FORMAT_VERSION) continue;
    let migrated = thread;
    while (migrated.version < FORMAT_VERSION) {
      const step = MIGRATIONS[migrated.version];
      if (!step) fail(`version ${migrated.version} からの移行手順が無い: ${thread.id}`);
      const before = migrated.version;
      migrated = step(migrated);
      if (!(migrated.version > before)) {
        fail(`移行手順が version を上げない: version ${before} (${thread.id})`);
      }
    }
    updated.push(migrated);
  }
  for (const thread of updated) saveThread(project, thread);
  return { version: FORMAT_VERSION, migrated: updated.map((t) => t.id) };
}

export function stats(project: string, now?: Date): ProjectStats {
  return projectStats(project, loadThreads(project), now);
}

export function dashboard(
  projects: readonly string[],
  out: string,
): { out: string; projects: ProjectStats[] } {
  const rows = projects.map((p) => stats(p));
  const named = rows.map((r) => ({ ...r, name: basename(resolve(r.project)) }));
  writeFileSync(out, renderDashboard(named, nowIso()), "utf8");
  return { out, projects: rows };
}

export function exportMarkdown(
  project: string,
  out?: string,
): { out: string | null; markdown: string } {
  const markdown = renderMarkdown(loadThreads(project));
  if (out) writeFileSync(out, markdown, "utf8");
  return { out: out ?? null, markdown };
}

/**
 * 基準点 since より後に解決されたスレッドの、修正対照表の行を返す。
 * 「後に解決された」は、since の時点のスレッドが未作成か未解決であること。
 * since の時点で解決済みでも、コメントが増えていれば開き直して解決し直したとみなす。
 */
export function rebuttalRows(project: string, since: string): RebuttalRow[] {
  const commit = git(
    project,
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${since}^{commit}`,
  )?.trim();
  if (!commit) fail(`基準点が Git の commit として解決できない: ${since}`);
  const root = resolveLoose(project);
  const rows: RebuttalRow[] = [];
  for (const thread of loadThreads(project)) {
    if (thread.status !== "resolved") continue;
    const before = git(project, "show", `${commit}:./.review/threads/${thread.id}.json`);
    if (before !== null) {
      const old = JSON.parse(before) as ReviewThread;
      if (old.status === "resolved" && old.comments.length === thread.comments.length) continue;
    }
    const path = insideProject(project, thread.target);
    const text = isFile(path) ? readText(path) : "";
    const relativePath = `./${relative(root, path).split(sep).join("/")}`;
    const old = git(project, "show", `${commit}:${relativePath}`);
    const diff =
      git(
        project,
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "-U0",
        commit,
        "--",
        relativePath,
      ) ?? "";
    const { position } = thread;
    const oldSpan = old !== null ? lineSpan(old, thread.anchor, position) : null;
    const newSpan = lineSpan(text, thread.anchor, position);
    const changed = oldSpan
      ? hunksTouching(diff, oldSpan, 0)
      : hunksTouching(diff, newSpan ?? [position.line, position.line], 1);
    const line = newSpan ? newSpan[0] : position.line;
    const suffix = extname(path);
    let section = sectionOf(text, line, suffix);
    if (!section && oldSpan && old !== null) section = sectionOf(old, oldSpan[0], suffix);
    const [first, ...replies] = thread.comments;
    rows.push({
      id: thread.id,
      target: thread.target,
      section,
      line,
      start: position.start,
      quote: thread.anchor.exact,
      comment: first.body,
      author: first.author,
      replies: replies.map((c) => ({ author: c.author, body: c.body })),
      changes: changed.slice(0, DIFF_LINES),
      omitted_changes: Math.max(0, changed.length - DIFF_LINES),
    });
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((a, b) => order(a.target, b.target) || a.start - b.start || order(a.id, b.id));
}

const SOURCE_SUFFIXES = [".bib", ".yml", ".yaml", ".typ", ".tex", ".log"];

/** プロジェクト内の原稿など。隠しディレクトリ・node_modules とルート外への symlink は見ない */
function sourceFiles(project: string): SourceFile[] {
  const root = resolveLoose(project);
  const found: SourceFile[] = [];
  const walk = (dir: string, parts: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      const nextParts = [...parts, entry.name];
      if (entry.isDirectory()) {
        walk(path, nextParts);
      } else if (SOURCE_SUFFIXES.includes(extname(entry.name)) && isFile(path)) {
        const real = realpathSync(path);
        const rel = relative(root, real);
        if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
        const text = readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
        found.push({ name: nextParts.join("/"), text });
      }
    }
  };
  walk(root, []);
  return found.sort((a, b) => comparePath(a.name, b.name));
}

function comparePath(a: string, b: string): number {
  const x = a.split("/");
  const y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

/** PDF 本体と、展開したストリームの中身。圧縮されたオブジェクトも検査対象に含める */
function pdfChunks(data: Buffer): string[] {
  const body = data.toString("latin1");
  const chunks = [body];
  for (const stream of pdfStreams(body)) {
    try {
      // 末尾が欠けたストリームも、展開できたところまで読む
      const inflated = inflateSync(Buffer.from(stream, "latin1"), {
        finishFlush: zlibConstants.Z_SYNC_FLUSH,
        maxOutputLength: 10_000_000,
      });
      chunks.push(inflated.toString("latin1"));
    } catch {
      // 圧縮されていない、または壊れたストリームは本体の検査だけに任せる
    }
  }
  return chunks;
}

export function readPdfFacts(path: string): PdfFacts | undefined {
  if (!isFile(path)) return undefined;
  const data = readFileSync(path);
  return { name: basename(path), sizeBytes: data.length, ...scanPdf(pdfChunks(data)) };
}

export function preflight(
  project: string,
  options: PreflightOptions & { pdf?: string } = {},
): PreflightResult {
  const open: ReviewThread[] = [];
  const orphaned: ReviewThread[] = [];
  for (const thread of loadThreads(project)) {
    if (thread.status === "resolved") continue;
    const missing = !isFile(insideProject(project, thread.target));
    const lost = missing || thread.status === "orphaned" || orphanedText(project, thread) !== null;
    (lost ? orphaned : open).push(thread);
  }
  const pdf = needsPdf(options)
    ? readPdfFacts(options.pdf ?? join(project, "main.pdf"))
    : undefined;
  return preflightResult(
    { open, orphaned, references: unresolvedReferences(sourceFiles(project)), pdf },
    options,
  );
}
