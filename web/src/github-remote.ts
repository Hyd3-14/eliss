/**
 * GitHub App 中継 API（/api/*）の型安全なクライアントと Git blob SHA 計算。
 *
 * サーバーは状態を持たない薄い中継層のため、SHA 比較・差分算出・
 * fileShas 欠落時の tree 再取得・409 取り込み判定はクライアント側で行う。
 */

import { binaryTypeOf, fileBytes, PDF_TYPE, toDataUrl, type Files } from "./files";

export const MAX_REMOTE_FILE_BYTES = 5 * 1024 * 1024;

const TEXT_EXTENSIONS = [".typ", ".tex", ".bib", ".bst", ".sty", ".cls", ".md", ".json"] as const;

export interface SessionInfo {
  readonly login: string;
  readonly userId: number;
  readonly expiresAt: number;
  readonly installUrl?: string;
}

export interface RemoteRepoSummary {
  readonly id: number;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly private: boolean;
  readonly installationId: number;
  readonly repositorySelection: string;
}

export interface ReposResponse {
  readonly repositories: RemoteRepoSummary[];
  readonly hasAllRepositoriesSelection: boolean;
}

export interface RemoteTreeEntry {
  readonly path: string;
  readonly sha: string;
  readonly size?: number;
  readonly mode: string;
}

export interface RemoteTreeData {
  readonly branch: string;
  readonly headCommit: string | null;
  readonly treeSha: string | null;
  readonly truncated: boolean;
  readonly empty?: boolean;
  readonly files: RemoteTreeEntry[];
}

export type RemoteTreeResult =
  | { readonly notModified: true; readonly etag?: string }
  | { readonly notModified: false; readonly etag?: string; readonly data: RemoteTreeData };

export type CommitChange =
  | { readonly path: string; readonly content: string }
  | { readonly path: string; readonly content: string; readonly encoding: "base64" }
  | { readonly path: string; readonly blobSha: string }
  | { readonly path: string; readonly delete: true };

export interface CreateCommitRequest {
  readonly branch: string;
  readonly baseCommit: string | null;
  readonly message: string;
  readonly changes: readonly CommitChange[];
}

export interface CreateCommitResponse {
  readonly commitSha: string;
  readonly treeSha: string;
  readonly fileShas: Record<string, string>;
}

export type GitHubApiErrorKind =
  | "unauthenticated"
  | "github_unauthorized"
  | "rate_limited"
  | "forbidden"
  | "conflict"
  | "not_found"
  | "network"
  | "server"
  | "invalid"
  | "unloaded_collision"
  | "promote_collision"
  | "save_failed";

export class GitHubApiError extends Error {
  readonly kind: GitHubApiErrorKind;
  readonly status: number;
  readonly errorCode: string | undefined;
  readonly retryAfter: string | undefined;
  readonly rateLimitReset: string | undefined;
  readonly headCommit: string | undefined;

  constructor(options: {
    kind: GitHubApiErrorKind;
    status: number;
    message?: string;
    errorCode?: string;
    retryAfter?: string;
    rateLimitReset?: string;
    headCommit?: string;
  }) {
    super(options.message ?? options.errorCode ?? options.kind);
    this.name = "GitHubApiError";
    this.kind = options.kind;
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.retryAfter = options.retryAfter;
    this.rateLimitReset = options.rateLimitReset;
    this.headCommit = options.headCommit;
  }
}

export interface ShaDiff {
  readonly added: string[];
  readonly modified: string[];
  readonly deleted: string[];
  readonly changedPaths: string[];
}

/** Git の blob オブジェクト形式 `"blob <byteLength>\0<bytes>"` の SHA-1（小文字 40 桁 hex）を計算する */
export async function computeGitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const combined = new Uint8Array(header.byteLength + bytes.byteLength);
  combined.set(header, 0);
  combined.set(bytes, header.byteLength);
  const digest = await crypto.subtle.digest("SHA-1", combined);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function restoreCrlfIfNeeded(path: string, content: string, crlfSet?: ReadonlySet<string>): string {
  if (!crlfSet || !crlfSet.has(path) || binaryTypeOf(path) !== undefined) {
    return content;
  }
  return content.replace(/\n/g, "\r\n");
}

/** 既存の fileBytes() と整合させてテキスト（UTF-8）/ バイナリ（data URL 復号）の Git blob SHA を計算する */
export function computeFileBlobSha(
  path: string,
  content: string,
  crlfSet?: ReadonlySet<string>,
): Promise<string> {
  return computeGitBlobSha(fileBytes(path, restoreCrlfIfNeeded(path, content, crlfSet)));
}

export interface EffectiveShaOptions {
  readonly crlfPaths?: readonly string[];
  readonly mixedEolShas?: Readonly<Record<string, string>>;
  readonly baseShas?: Readonly<Record<string, string>>;
}

export async function computeAllBlobShas(
  files: Files,
  crlfPaths?: readonly string[],
  options?: Pick<EffectiveShaOptions, "mixedEolShas" | "baseShas">,
): Promise<Record<string, string>> {
  const crlfSet = crlfPaths && crlfPaths.length > 0 ? new Set(crlfPaths) : undefined;
  const mixedEolShas = options?.mixedEolShas;
  const baseShas = options?.baseShas;
  const entries = Object.entries(files);
  const result: Record<string, string> = {};
  await Promise.all(
    entries.map(async ([path, content]) => {
      const sha = await computeFileBlobSha(path, content, crlfSet);
      // 改行混在ファイルが取り込み時の LF 正規化内容から未変更なら、元の baseShas を維持する
      if (
        mixedEolShas &&
        baseShas &&
        Object.hasOwn(mixedEolShas, path) &&
        Object.hasOwn(baseShas, path) &&
        sha === mixedEolShas[path]
      ) {
        result[path] = baseShas[path]!;
      } else {
        result[path] = sha;
      }
    }),
  );
  return result;
}

/** Eliss が読み込む対象パスか判定する（.review/** と対応拡張子・画像・PDF） */
export function isElissSupportedPath(path: string): boolean {
  if (path.startsWith(".review/")) return true;
  if (binaryTypeOf(path) !== undefined) return true;
  const lower = path.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export type DecodedFileContent =
  | {
      readonly ok: true;
      readonly content: string;
      readonly crlf: boolean;
      readonly mixedEol: boolean;
    }
  | { readonly ok: false; readonly reason: "non_utf8" };

const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * バイナリバイト列を Files の値（画像と PDF は data URL、それ以外は LF 統一の厳密 UTF-8 / BOM 保持）へ変換する。
 * 純 CRLF（\n→\r\n 復元で元と完全一致）のみ crlf: true とし、
 * LF/CRLF 混在ファイルは mixedEol: true として未編集時の偽差分・偽衝突を防ぐ。
 */
export function tryBytesToFileContent(path: string, bytes: Uint8Array): DecodedFileContent {
  const binaryType = binaryTypeOf(path);
  if (binaryType !== undefined) {
    return { ok: true, content: toDataUrl(binaryType, bytes), crlf: false, mixedEol: false };
  }
  try {
    const decoded = strictUtf8Decoder.decode(bytes);
    if (decoded.includes("\r\n")) {
      const normalized = decoded.replace(/\r\n/g, "\n");
      const isPureCrlf = normalized.replace(/\n/g, "\r\n") === decoded;
      return { ok: true, content: normalized, crlf: isPureCrlf, mixedEol: !isPureCrlf };
    }
    return { ok: true, content: decoded, crlf: false, mixedEol: false };
  } catch {
    return { ok: false, reason: "non_utf8" };
  }
}

/** バイナリバイト列を Files の値（画像と PDF は data URL、それ以外は UTF-8 テキスト）へ変換する */
export function bytesToFileContent(path: string, bytes: Uint8Array): string {
  const decoded = tryBytesToFileContent(path, bytes);
  if (!decoded.ok) {
    throw new Error(`Invalid UTF-8 content in ${path}`);
  }
  return decoded.content;
}

/** baseShas と currentShas を比べて追加・変更・削除を分類する */
export function diffShas(
  currentShas: Readonly<Record<string, string>>,
  baseShas: Readonly<Record<string, string>>,
): ShaDiff {
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const [path, sha] of Object.entries(currentShas)) {
    if (!Object.hasOwn(baseShas, path)) {
      added.push(path);
    } else if (baseShas[path] !== sha) {
      modified.push(path);
    }
  }
  for (const path of Object.keys(baseShas)) {
    if (!Object.hasOwn(currentShas, path)) {
      deleted.push(path);
    }
  }

  added.sort();
  modified.sort();
  deleted.sort();
  const changedPaths = [...added, ...modified, ...deleted].sort();
  return { added, modified, deleted, changedPaths };
}

/**
 * 最新 tree にある「対象外拡張子（includePaths に含まれないもの）・5MB 超」のパスを返す。
 * 取得ファイルが 0 件の取り込みでも unloadedPaths を正確に再構築するために使う。
 */
export function classifyUnloadedTreePaths(
  tree: RemoteTreeData,
  includePaths?: ReadonlySet<string>,
): string[] {
  const unloaded: string[] = [];
  for (const entry of tree.files) {
    const supported = isElissSupportedPath(entry.path) || (includePaths?.has(entry.path) ?? false);
    if (!supported) {
      unloaded.push(entry.path);
      continue;
    }
    if (entry.size !== undefined && entry.size > MAX_REMOTE_FILE_BYTES) {
      unloaded.push(entry.path);
    }
  }
  return unloaded.sort();
}

/**
 * .pdf / .bst を取り込まない版で開いたプロジェクトに、今なら読み込めるファイルが残っているかを返す。
 * tree と unloadedPaths は、どちらも rootPath からの相対パスで渡す
 */
export function hasNewlyLoadable(tree: RemoteTreeData, unloadedPaths?: readonly string[]): boolean {
  const unloaded = new Set(unloadedPaths);
  return tree.files.some(
    (entry) =>
      unloaded.has(entry.path) &&
      // shortcut: 非 UTF-8 の .bst は未読み込みのままなので開くたびに再取得する。気になれば失敗済みの SHA を記録する
      (binaryTypeOf(entry.path) === PDF_TYPE || entry.path.toLowerCase().endsWith(".bst")) &&
      entry.size !== undefined &&
      entry.size <= MAX_REMOTE_FILE_BYTES,
  );
}

/**
 * tree 内で rootPath 自身と同じファイル、または rootPath の親パスに相当する既存ファイルがあればそのパスを返す。
 * Git では同じ場所にファイルとディレクトリを同時に置けないため、誤った指定による上書きを防ぐ。
 */
export function findRootPathFileConflict(
  tree: RemoteTreeData,
  rootPath?: string,
): string | undefined {
  if (!rootPath) return undefined;
  for (const entry of tree.files) {
    if (entry.path === rootPath || rootPath.startsWith(`${entry.path}/`)) {
      return entry.path;
    }
  }
  return undefined;
}

/**
 * tree を指定サブディレクトリ（rootPath）配下だけに絞り込み、プレフィックスを剥がした相対パスへ変換する。
 * rootPath 外のファイルは一切含めないため、baseShas / unloadedPaths / delete 対象へ混入しない。
 */
export function scopeTreeToRootPath(tree: RemoteTreeData, rootPath?: string): RemoteTreeData {
  if (!rootPath) return tree;
  const prefix = `${rootPath}/`;
  const files: RemoteTreeEntry[] = [];
  for (const entry of tree.files) {
    if (!entry.path.startsWith(prefix)) continue;
    const relative = entry.path.slice(prefix.length);
    if (!relative) continue;
    files.push({ ...entry, path: relative });
  }
  return { ...tree, files };
}

/**
 * tree 内で .typ / .tex を含むサブディレクトリ候補を返す（ルート直下は除く）。
 */
export function listMonorepoSubdirs(tree: RemoteTreeData): string[] {
  const dirs = new Set<string>();
  for (const entry of tree.files) {
    const lower = entry.path.toLowerCase();
    if (!lower.endsWith(".typ") && !lower.endsWith(".tex")) continue;
    const idx = entry.path.lastIndexOf("/");
    if (idx <= 0) continue;
    dirs.add(entry.path.slice(0, idx));
  }
  return [...dirs].sort();
}

/** commit 変更パスの先頭に rootPath を付け直す */
export function prefixCommitChanges(
  changes: readonly CommitChange[],
  rootPath?: string,
): CommitChange[] {
  if (!rootPath) return [...changes];
  const prefix = `${rootPath}/`;
  return changes.map((change) => ({ ...change, path: `${prefix}${change.path}` }));
}

/** commit 応答 fileShas から rootPath プレフィックスを剥がす */
function stripFileShasPrefix(
  fileShas: Readonly<Record<string, string>>,
  rootPath?: string,
): Record<string, string> {
  if (!rootPath) return { ...fileShas };
  const prefix = `${rootPath}/`;
  const stripped: Record<string, string> = {};
  for (const [path, sha] of Object.entries(fileShas)) {
    if (path.startsWith(prefix)) {
      stripped[path.slice(prefix.length)] = sha;
    }
  }
  return stripped;
}

/**
 * GitHub tree のうち Eliss が扱うパス・サイズ上限内、および既存 baseShas に含まれるパスの blob SHA マップを返す。
 * existingBaseShas を渡すことで、ユーザーが追加・保存した対象外拡張子ファイルが取り込み時に削除扱いになるのを防ぐ。
 */
export function supportedTreeShas(
  tree: RemoteTreeData,
  existingBaseShas?: Readonly<Record<string, string>>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of tree.files) {
    const trackedInBase =
      existingBaseShas !== undefined && Object.hasOwn(existingBaseShas, entry.path);
    if (!trackedInBase && !isElissSupportedPath(entry.path)) continue;
    if (entry.size !== undefined && entry.size > MAX_REMOTE_FILE_BYTES) continue;
    map[entry.path] = entry.sha.toLowerCase();
  }
  return map;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function parseErrorResponse(response: Response): Promise<GitHubApiError> {
  const retryAfter = response.headers.get("Retry-After") ?? undefined;
  const rateLimitReset = response.headers.get("X-RateLimit-Reset") ?? undefined;
  let errorCode: string | undefined;
  let headCommit: string | undefined;

  try {
    const body = (await response.json()) as Record<string, unknown>;
    if (typeof body.error === "string") errorCode = body.error;
    if (typeof body.headCommit === "string") headCommit = body.headCommit;
  } catch {
    // JSON でない応答でもステータスコードから分類する
  }

  let kind: GitHubApiErrorKind = "server";
  if (response.status === 401) {
    kind = errorCode === "github_unauthorized" ? "github_unauthorized" : "unauthenticated";
  } else if (response.status === 429 || (response.status === 403 && errorCode === "rate_limited")) {
    kind = "rate_limited";
  } else if (response.status === 403) {
    kind = "forbidden";
  } else if (response.status === 409) {
    kind = "conflict";
  } else if (response.status === 404) {
    kind = "not_found";
  } else if (response.status >= 400 && response.status < 500) {
    kind = "invalid";
  }

  return new GitHubApiError({
    kind,
    status: response.status,
    errorCode,
    retryAfter,
    rateLimitReset,
    headCommit,
  });
}

export interface GitHubRemoteOptions {
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
}

export function createGitHubRemote(options: GitHubRemoteOptions = {}) {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    try {
      return await fetchImpl(`${baseUrl}${path}`, {
        credentials: "same-origin",
        ...init,
      });
    } catch (error) {
      throw new GitHubApiError({
        kind: "network",
        status: 0,
        message: error instanceof Error ? error.message : "network_error",
      });
    }
  };

  const getSession = async (): Promise<SessionInfo | null> => {
    const res = await request("/api/session");
    if (res.status === 401) return null;
    if (!res.ok) throw await parseErrorResponse(res);
    return (await res.json()) as SessionInfo;
  };

  const logout = async (): Promise<void> => {
    const res = await request("/api/auth/logout", { method: "POST" });
    if (!res.ok && res.status !== 401) {
      throw await parseErrorResponse(res);
    }
  };

  const listRepos = async (): Promise<ReposResponse> => {
    const res = await request("/api/repos");
    if (!res.ok) throw await parseErrorResponse(res);
    return (await res.json()) as ReposResponse;
  };

  const getTree = async (
    owner: string,
    repo: string,
    ref?: string,
    etag?: string,
  ): Promise<RemoteTreeResult> => {
    const params = new URLSearchParams();
    if (ref) params.set("ref", ref);
    const qs = params.toString();
    const headers: Record<string, string> = {};
    if (etag) headers["If-None-Match"] = etag;
    const res = await request(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree${qs ? `?${qs}` : ""}`,
      { headers },
    );
    if (res.status === 304) {
      return { notModified: true, etag: res.headers.get("ETag") ?? etag };
    }
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as RemoteTreeData;
    return {
      notModified: false,
      etag: res.headers.get("ETag") ?? undefined,
      data,
    };
  };

  const getBlob = async (owner: string, repo: string, sha: string): Promise<Uint8Array> => {
    const res = await request(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blobs/${encodeURIComponent(sha.toLowerCase())}`,
    );
    if (!res.ok) throw await parseErrorResponse(res);
    return new Uint8Array(await res.arrayBuffer());
  };

  const createBlob = async (owner: string, repo: string, bytes: Uint8Array): Promise<string> => {
    if (bytes.byteLength > MAX_REMOTE_FILE_BYTES) {
      throw new GitHubApiError({
        kind: "invalid",
        status: 413,
        errorCode: "blob_too_large",
      });
    }
    const res = await request(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blobs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: bytesToBase64(bytes),
          encoding: "base64",
        }),
      },
    );
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as { sha: string };
    return data.sha.toLowerCase();
  };

  const createCommit = async (
    owner: string,
    repo: string,
    payload: CreateCommitRequest,
  ): Promise<CreateCommitResponse> => {
    const res = await request(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw await parseErrorResponse(res);
    const data = (await res.json()) as CreateCommitResponse;
    const normalized: Record<string, string> = {};
    for (const [path, sha] of Object.entries(data.fileShas ?? {})) {
      normalized[path] = sha.toLowerCase();
    }
    return {
      commitSha: data.commitSha.toLowerCase(),
      treeSha: data.treeSha.toLowerCase(),
      fileShas: normalized,
    };
  };

  /**
   * tree のうち Eliss 対応拡張子・.review/**・5MB 以下・厳密 UTF-8 のファイルだけを取得して Files を返す。
   * existingShas と SHA が一致するファイルは existingFiles を再利用し、再取得を省く。
   * unloadedPaths には tree 上に存在するが未読み込みだった全パスを返す。
   */
  const fetchFilesForTree = async (
    owner: string,
    repo: string,
    tree: RemoteTreeData,
    paths?: readonly string[],
    cache?: { files: Files; shas: Record<string, string> },
    options?: { includePaths?: ReadonlySet<string> },
  ): Promise<{
    files: Files;
    shas: Record<string, string>;
    skippedPaths: string[];
    unloadedPaths: string[];
    crlfPaths: string[];
    mixedEolShas: Record<string, string>;
  }> => {
    const targetSet = paths ? new Set(paths) : undefined;
    const includePaths = options?.includePaths;
    const files: Files = {};
    const shas: Record<string, string> = {};
    const skippedPaths: string[] = [];
    const unloadedSet = new Set<string>();
    const crlfPaths: string[] = [];
    const mixedEolShas: Record<string, string> = {};

    const toFetch: RemoteTreeEntry[] = [];
    for (const entry of tree.files) {
      const supported =
        isElissSupportedPath(entry.path) || (includePaths?.has(entry.path) ?? false);
      if (!supported) {
        unloadedSet.add(entry.path);
        continue;
      }
      if (entry.size !== undefined && entry.size > MAX_REMOTE_FILE_BYTES) {
        skippedPaths.push(entry.path);
        unloadedSet.add(entry.path);
        continue;
      }
      if (targetSet && !targetSet.has(entry.path)) continue;
      const normalizedSha = entry.sha.toLowerCase();
      if (
        cache &&
        cache.shas[entry.path] === normalizedSha &&
        Object.hasOwn(cache.files, entry.path)
      ) {
        files[entry.path] = cache.files[entry.path]!;
        shas[entry.path] = normalizedSha;
        continue;
      }
      toFetch.push({ ...entry, sha: normalizedSha });
    }

    await Promise.all(
      toFetch.map(async (entry) => {
        const bytes = await getBlob(owner, repo, entry.sha);
        if (bytes.byteLength > MAX_REMOTE_FILE_BYTES) {
          skippedPaths.push(entry.path);
          unloadedSet.add(entry.path);
          return;
        }
        const decoded = tryBytesToFileContent(entry.path, bytes);
        if (!decoded.ok) {
          skippedPaths.push(entry.path);
          unloadedSet.add(entry.path);
          return;
        }
        files[entry.path] = decoded.content;
        shas[entry.path] = entry.sha;
        if (decoded.crlf) {
          crlfPaths.push(entry.path);
        } else if (decoded.mixedEol) {
          mixedEolShas[entry.path] = await computeFileBlobSha(entry.path, decoded.content);
        }
      }),
    );

    skippedPaths.sort();
    crlfPaths.sort();
    return {
      files,
      shas,
      skippedPaths,
      unloadedPaths: [...unloadedSet].sort(),
      crlfPaths,
      mixedEolShas,
    };
  };

  /**
   * 差分を CommitChange[] に変換する。
   * 画像と PDF は POST /blobs で blob 化してから blobSha で送り、テキストは content で直接送る。
   * crlfPaths に含まれるテキストファイルは送信直前に CRLF へ戻す。
   */
  const buildCommitChanges = async (
    owner: string,
    repo: string,
    files: Files,
    diff: ShaDiff,
    crlfPaths?: readonly string[],
    options?: { inlineBase64?: boolean },
  ): Promise<CommitChange[]> => {
    const crlfSet = crlfPaths && crlfPaths.length > 0 ? new Set(crlfPaths) : undefined;
    const inlineBase64 = options?.inlineBase64 === true;
    const changes: CommitChange[] = [];
    const upserts = [...diff.added, ...diff.modified].sort();
    for (const path of upserts) {
      const content = files[path];
      if (content === undefined) continue;
      if (binaryTypeOf(path) !== undefined) {
        const bytes = fileBytes(path, content);
        if (inlineBase64) {
          changes.push({ path, content: bytesToBase64(bytes), encoding: "base64" });
        } else {
          const blobSha = await createBlob(owner, repo, bytes);
          changes.push({ path, blobSha });
        }
      } else {
        changes.push({ path, content: restoreCrlfIfNeeded(path, content, crlfSet) });
      }
    }
    for (const path of diff.deleted) {
      changes.push({ path, delete: true });
    }
    return changes;
  };

  /**
   * POST /commits を実行し、応答 fileShas に書いたパスが欠落している場合は
   * tree 再取得に頼らず、送った変更内容からローカル計算した Git blob SHA で baseShas を最新化する。
   */
  const commitAndSyncShas = async (params: {
    owner: string;
    repo: string;
    branch: string;
    baseCommit: string | null;
    baseShas: Readonly<Record<string, string>>;
    message: string;
    changes: readonly CommitChange[];
    rootPath?: string;
  }): Promise<{ commitSha: string; baseShas: Record<string, string> }> => {
    const wireChanges = prefixCommitChanges(params.changes, params.rootPath);
    const res = await createCommit(params.owner, params.repo, {
      branch: params.branch,
      baseCommit: params.baseCommit,
      message: params.message,
      changes: wireChanges,
    });
    const scopedFileShas = stripFileShasPrefix(res.fileShas, params.rootPath);

    const nextBaseShas: Record<string, string> = { ...params.baseShas };
    for (const change of params.changes) {
      if ("delete" in change && change.delete) {
        delete nextBaseShas[change.path];
      } else if (scopedFileShas[change.path]) {
        nextBaseShas[change.path] = scopedFileShas[change.path]!;
      } else if ("blobSha" in change) {
        nextBaseShas[change.path] = change.blobSha.toLowerCase();
      } else if ("encoding" in change && change.encoding === "base64") {
        const binary = atob(change.content);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        nextBaseShas[change.path] = await computeGitBlobSha(bytes);
      } else {
        nextBaseShas[change.path] = await computeFileBlobSha(change.path, change.content);
      }
    }

    return { commitSha: res.commitSha, baseShas: nextBaseShas };
  };

  return {
    getSession,
    logout,
    listRepos,
    getTree,
    getBlob,
    createBlob,
    createCommit,
    fetchFilesForTree,
    buildCommitChanges,
    commitAndSyncShas,
  };
}

export type GitHubRemote = ReturnType<typeof createGitHubRemote>;

export interface SuggestCommitMessageOptions {
  readonly promoteMode?: boolean;
  readonly locale?: "ja" | "en";
}

function isReviewPath(path: string): boolean {
  return path.startsWith(".review/");
}

function isReviewThreadPath(path: string): boolean {
  return path.startsWith(".review/threads/") && path.endsWith(".json");
}

function isManuscriptPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".typ") || lower.endsWith(".tex");
}

function pickLeadPath(paths: readonly string[]): string {
  return paths.find(isManuscriptPath) ?? paths[0]!;
}

function sanitizeHeading(raw: string, stripTypstLabel: boolean): string | undefined {
  let cleaned = raw;
  if (stripTypstLabel) {
    cleaned = cleaned.replace(/\s*<[^>\s]+>\s*/g, " ");
  }
  // 制御文字（NUL/BEL/改行等）を除去してから空白を畳み、コードポイント単位で切り詰める
  cleaned = cleaned
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return Array.from(cleaned).slice(0, 40).join("").trim() || undefined;
}

function unwrapLatexFormatting(text: string): string {
  let current = text;
  const cmdRe = /\\(?:textbf|emph|textit|textrm|texttt|underline|textsc)\{/;
  while (true) {
    const match = cmdRe.exec(current);
    if (!match) break;
    const openIdx = match.index + match[0].length - 1;
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < current.length; i++) {
      if (current[i] === "\\" && i + 1 < current.length) {
        i++;
        continue;
      }
      if (current[i] === "{") depth++;
      else if (current[i] === "}") {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx < 0) break;
    current =
      current.slice(0, match.index) +
      current.slice(openIdx + 1, closeIdx) +
      current.slice(closeIdx + 1);
  }
  return current;
}

function extractLatexHeading(line: string): string | undefined {
  const match = /^\\(?:chapter|section|subsection)\*?(?:\[[^\]]*\])?\{/.exec(line);
  if (!match) return undefined;
  const openIdx = match.index + match[0].length - 1;
  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) {
      i++;
      continue;
    }
    if (line[i] === "{") depth++;
    else if (line[i] === "}") {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx < 0) return undefined;
  const inner = line.slice(openIdx + 1, closeIdx);
  return sanitizeHeading(unwrapLatexFormatting(inner), false);
}

function extractFirstHeading(path: string, content: string | undefined): string | undefined {
  if (!content) return undefined;
  const lower = path.toLowerCase();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (lower.endsWith(".typ")) {
      const match = /^=+\s+(.+?)\s*$/.exec(line);
      if (match?.[1]) {
        const heading = sanitizeHeading(match[1], true);
        if (heading) return heading;
      }
    } else if (lower.endsWith(".tex")) {
      const heading = extractLatexHeading(line);
      if (heading) return heading;
    }
  }
  return undefined;
}

/**
 * 変更差分とファイル内容から、オフラインで既定コミットメッセージを機械生成する。
 */
export function suggestCheckpointCommitMessage(
  diff: ShaDiff,
  files?: Files,
  options: SuggestCommitMessageOptions = {},
): string {
  const loc = options.locale ?? "ja";
  if (options.promoteMode) {
    return loc === "en" ? "feat: initial manuscript checkpoint" : "feat: 初回原稿とレビューを保存";
  }

  const changed = diff.changedPaths;
  if (changed.length === 0) return "";

  const reviewPaths = changed.filter(isReviewPath);
  const reviewThreadPaths = changed.filter(isReviewThreadPath);
  const nonReviewPaths = changed.filter((p) => !isReviewPath(p));
  const hasThreads = reviewThreadPaths.length > 0;
  const reviewCount = hasThreads ? reviewThreadPaths.length : reviewPaths.length;

  if (nonReviewPaths.length === 0) {
    if (hasThreads) {
      return loc === "en"
        ? `review: update ${reviewCount} review thread${reviewCount === 1 ? "" : "s"}`
        : `review: コメント ${reviewCount} 件を更新`;
    }
    return loc === "en"
      ? `review: update ${reviewCount} review file${reviewCount === 1 ? "" : "s"}`
      : `review: レビュー設定 ${reviewCount} 件を更新`;
  }

  if (nonReviewPaths.length === 1 && reviewPaths.length === 0) {
    const target = nonReviewPaths[0]!;
    const heading = isManuscriptPath(target)
      ? extractFirstHeading(target, files?.[target])
      : undefined;
    if (heading) {
      return loc === "en"
        ? `edit: update ${target} (${heading})`
        : `edit: ${target}（${heading}）を更新`;
    }
    return loc === "en" ? `edit: update ${target}` : `edit: ${target} を更新`;
  }

  const lead = pickLeadPath(nonReviewPaths);
  const otherCount = nonReviewPaths.length - 1;

  if (reviewPaths.length === 0) {
    return loc === "en"
      ? `edit: update ${lead} and ${otherCount} other file${otherCount === 1 ? "" : "s"}`
      : `edit: ${lead} ほか ${otherCount} ファイルを更新`;
  }

  const reviewJa = hasThreads ? `コメント ${reviewCount} 件` : `レビュー設定 ${reviewCount} 件`;
  const reviewEn = hasThreads
    ? `${reviewCount} review thread${reviewCount === 1 ? "" : "s"}`
    : `${reviewCount} review file${reviewCount === 1 ? "" : "s"}`;

  if (nonReviewPaths.length === 1) {
    return loc === "en"
      ? `checkpoint: save ${lead} and ${reviewEn}`
      : `checkpoint: ${lead} と${reviewJa}を保存`;
  }

  return loc === "en"
    ? `checkpoint: save ${lead}, ${otherCount} other file${otherCount === 1 ? "" : "s"}, and ${reviewEn}`
    : `checkpoint: ${lead} ほか ${otherCount} ファイルと${reviewJa}を保存`;
}

/** 対象リポジトリ（および任意でモノレポの rootPath）用の stdio MCP 設定 JSON スニペットを生成する */
export function buildMcpConfigSnippet(repoName?: string, rootPath?: string): string {
  const leaf = repoName ? repoName.split("/").pop() || "paper" : "paper";
  const safeLeaf = leaf.replace(/[^A-Za-z0-9._-]/g, "-") || "paper";
  const safeRoot = rootPath
    ? rootPath
        .split("/")
        .filter((seg) => seg !== "" && seg !== "." && seg !== "..")
        .map((seg) => seg.replace(/[^A-Za-z0-9._-]/g, "-"))
        .join("/")
    : "";
  const projectPath = safeRoot ? `/path/to/${safeLeaf}/${safeRoot}` : `/path/to/${safeLeaf}`;
  return JSON.stringify(
    {
      mcpServers: {
        "eliss-review": {
          command: "node",
          args: ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", projectPath],
        },
      },
    },
    null,
    2,
  );
}
