/**
 * GitHub App 連携の状態と同期フロー（接続・リポ読込・開いたときの取り込み・
 * チェックポイント保存・409 非重複自動再試行・409 重複退避）。
 *
 * 自動保存（400ms）は IndexedDB のみ。GitHub への書き込みは
 * checkpointSave() を明示したときだけ実行する。
 */

import { createEffect, createSignal, type Accessor } from "solid-js";
import { parseRepoDeepLink, type RepoDeepLink } from "../deep-link";
import { MAIN_FILE, TEX_MAIN_FILE, type Files, type Project } from "../files";
import {
  classifyUnloadedTreePaths,
  computeAllBlobShas,
  createGitHubRemote,
  diffShas,
  findRootPathFileConflict,
  GitHubApiError,
  hasNewlyLoadable,
  listMonorepoSubdirs,
  scopeTreeToRootPath,
  supportedTreeShas,
  type GitHubApiErrorKind,
  type GitHubRemote,
  type RemoteRepoSummary,
  type RemoteTreeData,
  type SessionInfo,
  type ShaDiff,
} from "../github-remote";
import { t } from "../i18n";
import { normalizeRemoteRootPath, type ProjectRecord, type ProjectRemote } from "../projects";
import type { ProjectRepository } from "../project-repository";

export type GitSyncState = "idle" | "syncing" | "saving" | "saved" | "conflict" | "error";

export interface GitSyncErrorInfo {
  readonly kind: GitHubApiErrorKind;
  readonly errorCode?: string;
  readonly retryAfter?: string;
  readonly rateLimitReset?: string;
  readonly message?: string;
  readonly paths?: readonly string[];
}

export interface GitSyncConflict {
  readonly projectId: string;
  readonly projectTitle: string;
  readonly remote: ProjectRemote;
  readonly remoteTree: RemoteTreeData;
  readonly overlappingPaths: string[];
  readonly localFiles: Files;
  readonly localActive: string;
  readonly localEntry: string;
  readonly pendingMessage?: string;
}

export interface UseGitSyncOptions {
  remote?: GitHubRemote;
  repository: ProjectRepository;
  projects: Accessor<ProjectRecord[]>;
  activeProject: Accessor<ProjectRecord | undefined>;
  files: Accessor<Files>;
  active: Accessor<string>;
  entry: Accessor<string>;
  flushSave: () => Promise<boolean>;
  refreshProjects: () => Promise<void>;
  createProjectFromDataAndOpen: (
    project: Project,
    options: { title: string; remote?: ProjectRemote },
  ) => Promise<ProjectRecord | undefined>;
  saveRemoteSnapshot: (
    id: string,
    project: Project,
    remote: ProjectRemote,
    applyToEditor?: boolean,
    baseFiles?: Files,
    conflictGuard?: { previousRemote: ProjectRemote; remoteChangedPaths: readonly string[] },
  ) => Promise<ProjectRecord | undefined>;
  updateProjectRemoteOnly: (
    id: string,
    remote: ProjectRemote,
  ) => Promise<ProjectRecord | undefined>;
  openProjectById: (id: string) => Promise<void>;
  storeReady?: Accessor<boolean>;
  initialSearch?: string;
  pullOnOpenExisting?: boolean;
  navigate?: (url: string) => void;
}

function pickInitialEntry(files: Files): string {
  if (Object.hasOwn(files, MAIN_FILE)) return MAIN_FILE;
  if (Object.hasOwn(files, TEX_MAIN_FILE)) return TEX_MAIN_FILE;
  const typ = Object.keys(files)
    .filter((p) => p.endsWith(".typ"))
    .sort()[0];
  if (typ) return typ;
  const tex = Object.keys(files)
    .filter((p) => p.endsWith(".tex"))
    .sort()[0];
  if (tex) return tex;
  return Object.keys(files).sort()[0] ?? MAIN_FILE;
}

function toErrorInfo(error: unknown): GitSyncErrorInfo {
  if (error instanceof GitHubApiError) {
    return {
      kind: error.kind,
      ...(error.errorCode ? { errorCode: error.errorCode } : {}),
      retryAfter: error.retryAfter,
      rateLimitReset: error.rateLimitReset,
      message: error.message,
    };
  }
  return {
    kind: "network",
    message: error instanceof Error ? error.message : String(error),
  };
}

function isAuthError(error: unknown): boolean {
  return (
    error instanceof GitHubApiError &&
    (error.kind === "unauthenticated" || error.kind === "github_unauthorized")
  );
}

const EMPTY_DIFF: ShaDiff = { added: [], modified: [], deleted: [], changedPaths: [] };

export function useGitSync(options: UseGitSyncOptions) {
  const client = options.remote ?? createGitHubRemote();
  const navigate = options.navigate ?? ((url: string) => window.location.assign(url));

  const [session, setSession] = createSignal<SessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = createSignal(false);
  const [repos, setRepos] = createSignal<RemoteRepoSummary[]>([]);
  const [hasAllRepositoriesSelection, setHasAllRepositoriesSelection] = createSignal(false);
  const [reposLoading, setReposLoading] = createSignal(false);
  const initialDeepLink = parseRepoDeepLink(options.initialSearch ?? window.location.search);
  const [pendingDeepLink, setPendingDeepLink] = createSignal<RepoDeepLink | undefined>(
    initialDeepLink.kind === "valid" ? initialDeepLink.link : undefined,
  );
  const initialDeepLinkError: GitSyncErrorInfo | undefined =
    initialDeepLink.kind === "invalid_repo"
      ? { kind: "invalid", errorCode: "invalid_deep_link_repo", message: initialDeepLink.rawRepo }
      : initialDeepLink.kind === "invalid_root_path"
        ? { kind: "invalid", errorCode: "invalid_root_path", message: initialDeepLink.rawRoot }
        : undefined;
  const [reposError, setReposError] = createSignal<GitSyncErrorInfo | undefined>(
    initialDeepLinkError,
  );
  const [openingRepoFullName, setOpeningRepoFullName] = createSignal<string | undefined>();

  const [syncState, setSyncState] = createSignal<GitSyncState>("idle");
  const [syncError, setSyncError] = createSignal<GitSyncErrorInfo | undefined>();
  const [localDiff, setLocalDiff] = createSignal<ShaDiff>(EMPTY_DIFF);
  const [conflict, setConflict] = createSignal<GitSyncConflict | undefined>();
  const [lastBackupTitle, setLastBackupTitle] = createSignal<string | undefined>();
  const [lastSyncedAt, setLastSyncedAt] = createSignal<number | undefined>();

  const etagCache = new Map<string, { etag?: string; tree: RemoteTreeData }>();
  const cacheKey = (remote: Pick<ProjectRemote, "owner" | "repo" | "branch" | "rootPath">) =>
    `${remote.owner}/${remote.repo}#${remote.branch}::${remote.rootPath ?? ""}`;

  const clearAuthState = () => {
    setSession(null);
    setRepos([]);
    setHasAllRepositoriesSelection(false);
  };

  const refreshRepos = async () => {
    setReposLoading(true);
    setReposError(undefined);
    try {
      const res = await client.listRepos();
      setRepos(res.repositories);
      setHasAllRepositoriesSelection(res.hasAllRepositoriesSelection);
    } catch (error) {
      if (isAuthError(error)) {
        clearAuthState();
      }
      setReposError(toErrorInfo(error));
    } finally {
      setReposLoading(false);
    }
  };

  const refreshSession = async () => {
    setSessionLoading(true);
    try {
      const current = await client.getSession();
      setSession(current);
      if (current) {
        await refreshRepos();
      } else {
        setRepos([]);
        setHasAllRepositoriesSelection(false);
      }
    } catch {
      setSession(null);
    } finally {
      setSessionLoading(false);
    }
  };

  // 初回ロード時にセッションを確認する（未ログインなら静かに 401 -> null）
  let initialized = false;
  createEffect(
    () => undefined,
    () => {
      if (initialized) return;
      initialized = true;
      void refreshSession();
    },
  );

  // ディープリンク（?repo=owner/repo&root=path）が指定されている場合、認証・一覧読込完了後に自動で開く
  createEffect(
    () => ({
      link: pendingDeepLink(),
      ready: options.storeReady ? options.storeReady() : true,
      sess: session(),
      sessLoading: sessionLoading(),
      rLoading: reposLoading(),
      repoList: repos(),
      rErr: reposError(),
    }),
    ({ link, ready, sess, sessLoading, rLoading, repoList, rErr }) => {
      if (!link || !ready || sessLoading || !sess || rLoading || rErr) return;
      setPendingDeepLink(undefined);
      const matched = repoList.find(
        (item) => item.fullName.toLowerCase() === link.fullName.toLowerCase(),
      );
      if (!matched) {
        setReposError({
          kind: "not_found",
          errorCode: "deep_link_repo_not_found",
          message: link.fullName,
        });
        return;
      }
      void openRemoteRepo(matched, link.rootPath);
    },
  );

  // アクティブなリモート紐づけプロジェクトのローカル未コミット差分を算出する
  let diffVersion = 0;
  createEffect(
    () => ({
      remote: options.activeProject()?.remote,
      files: options.files(),
    }),
    ({ remote, files }) => {
      const version = ++diffVersion;
      if (!remote) {
        setLocalDiff(EMPTY_DIFF);
        return;
      }
      void computeAllBlobShas(files, remote.crlfPaths, {
        mixedEolShas: remote.mixedEolShas,
        baseShas: remote.baseShas,
      }).then((localShas) => {
        if (version !== diffVersion) return;
        setLocalDiff(diffShas(localShas, remote.baseShas));
      });
    },
  );

  const connectGitHub = async (returnTo = "/?view=projects") => {
    // 全画面 redirect の前に、debounce 中の編集を確実に IndexedDB へ書き出す
    const saved = await options.flushSave();
    if (!saved) {
      setSyncError({ kind: "save_failed" });
      setSyncState("error");
      return;
    }
    const params = new URLSearchParams({ returnTo });
    navigate(`/api/auth/login?${params.toString()}`);
  };

  const disconnectGitHub = async () => {
    try {
      await client.logout();
    } finally {
      clearAuthState();
      setReposError(undefined);
    }
  };

  const pullUpdatesIfNeeded = async (
    record: ProjectRecord,
    opts: {
      pendingMessage?: string;
      currentFiles?: Files;
      currentActive?: string;
      currentEntry?: string;
    } = {},
  ): Promise<{
    outcome: "up-to-date" | "updated" | "conflict" | "error";
    remote?: ProjectRemote;
    files?: Files;
    merged?: boolean;
  }> => {
    const remote = record.remote;
    if (!remote) return { outcome: "up-to-date" };

    setSyncState("syncing");
    setSyncError(undefined);
    const key = cacheKey(remote);
    const cached = etagCache.get(key);

    try {
      const treeResult = await client.getTree(
        remote.owner,
        remote.repo,
        remote.branch,
        cached?.etag,
      );
      let rawTree: RemoteTreeData | undefined;
      if (treeResult.notModified) {
        if (!cached?.tree) {
          setSyncState("idle");
          return { outcome: "up-to-date", remote };
        }
        rawTree = cached.tree;
      } else {
        rawTree = treeResult.data;
        etagCache.set(key, { etag: treeResult.etag, tree: rawTree });
      }

      if (rawTree.empty || rawTree.headCommit === null) {
        throw new GitHubApiError({
          kind: "not_found",
          status: 409,
          errorCode: "repository_empty",
        });
      }

      const tree = scopeTreeToRootPath(rawTree, remote.rootPath);
      // HEAD が同じでも、まだ読み込んでいない PDF / .bst があれば通常の取り込みで拾う
      if (
        rawTree.headCommit === remote.baseCommit &&
        !hasNewlyLoadable(tree, remote.unloadedPaths)
      ) {
        setSyncState("idle");
        return { outcome: "up-to-date", remote };
      }

      const trackedPaths = new Set(Object.keys(remote.baseShas));
      const remoteShas = supportedTreeShas(tree, remote.baseShas);
      const initialRemoteDiff = diffShas(remoteShas, remote.baseShas);
      // truncated tree の場合は未掲載パスを削除とみなさない
      const remoteDeleted = tree.truncated ? [] : initialRemoteDiff.deleted;
      const toFetchPaths = [...initialRemoteDiff.added, ...initialRemoteDiff.modified];

      const fetched =
        toFetchPaths.length > 0
          ? await client.fetchFilesForTree(
              remote.owner,
              remote.repo,
              tree,
              toFetchPaths,
              undefined,
              { includePaths: trackedPaths },
            )
          : {
              files: {},
              shas: {},
              skippedPaths: [],
              unloadedPaths: [],
              crlfPaths: [],
              mixedEolShas: {},
            };

      // 復号失敗（非 UTF-8）や 5MB 超で読み込まなかったパスは baseShas から除外し unloadedPaths へ記録する
      const skippedSet = new Set(fetched.skippedPaths);
      const effectiveRemoteShas: Record<string, string> = {};
      for (const [path, sha] of Object.entries(remoteShas)) {
        if (skippedSet.has(path)) continue;
        effectiveRemoteShas[path] = sha;
      }

      const effectiveRemoteDiff = diffShas(effectiveRemoteShas, remote.baseShas);
      const effectiveRemoteDeleted = tree.truncated ? [] : effectiveRemoteDiff.deleted;
      const effectiveRemoteChanged = [
        ...effectiveRemoteDiff.added,
        ...effectiveRemoteDiff.modified,
        ...effectiveRemoteDeleted,
      ].sort();

      // R-1 根本修正: 計算打ち切りループをやめ、適用直前に同期で最新 files() / active() / entry() を読み直し、
      // GitHub 側で変わったパスだけを差分適用する（ユーザーが編集中の別パスは決して上書きしない）
      const readLatestSource = async () => {
        if (options.activeProject()?.id === record.id) {
          return {
            isActive: true,
            files: { ...options.files() },
            active: options.active(),
            entry: options.entry(),
          };
        }
        const stored = (await options.repository.list()).find((item) => item.id === record.id);
        const source = stored ?? record;
        const activePath = source.project.active;
        return {
          isActive: false,
          files: { ...source.project.files },
          active: activePath,
          entry: source.project.entry ?? activePath,
        };
      };

      const initialSource = await readLatestSource();
      const shaOptions = {
        mixedEolShas: remote.mixedEolShas,
        baseShas: remote.baseShas,
      };
      const localShas = await computeAllBlobShas(initialSource.files, remote.crlfPaths, shaOptions);

      // 適用直前に同期で現在のアクティブ状態と最新 files() を再取得する
      // V-3: 計算中に「別→元へ戻って入力・保存→再び別」になっても常に IndexedDB から最新を読み直す
      const isNowActive = options.activeProject()?.id === record.id;
      const finalSource = isNowActive
        ? {
            isActive: true,
            files: options.files(),
            active: options.active(),
            entry: options.entry(),
          }
        : await readLatestSource();

      // リモート変更パスだけが SHA 計算中に新しく編集された場合は、そのパスだけ SHA を計算し直す
      const remoteChangedModifiedInCalc = effectiveRemoteChanged.filter(
        (path) => finalSource.files[path] !== initialSource.files[path],
      );
      if (remoteChangedModifiedInCalc.length > 0) {
        const subset: Files = {};
        for (const path of remoteChangedModifiedInCalc) {
          const content = finalSource.files[path];
          if (content !== undefined) subset[path] = content;
        }
        const recalculated = await computeAllBlobShas(subset, remote.crlfPaths, shaOptions);
        for (const path of remoteChangedModifiedInCalc) {
          if (Object.hasOwn(recalculated, path)) {
            localShas[path] = recalculated[path]!;
          } else {
            delete localShas[path];
          }
        }
      }

      // 再計算後に再度最新状態を取得する（別ファイルの連続入力は絶対に巻き戻さず、非アクティブ時は IDB 最新を読む）
      const latest = await readLatestSource();
      const applyNowActive = options.activeProject()?.id === record.id;
      const applySource = applyNowActive
        ? {
            isActive: true,
            files: options.files(),
            active: options.active(),
            entry: options.entry(),
          }
        : latest;
      const applyFiles = applySource.files;
      const applyActive = applySource.active;
      const applyEntry = applySource.entry;

      const currentLocalDiff = diffShas(localShas, remote.baseShas);
      const localChangedSet = new Set(currentLocalDiff.changedPaths);

      // 両側の変更パスが重なっていても、双方の blob SHA が完全一致なら衝突にしない
      const overlappingPaths = effectiveRemoteChanged
        .filter((path) => {
          if (!localChangedSet.has(path)) return false;
          const localSha = localShas[path];
          const remoteSha = effectiveRemoteShas[path];
          if (localSha !== undefined && remoteSha !== undefined && localSha === remoteSha) {
            return false;
          }
          if (localSha === undefined && remoteSha === undefined) {
            return false;
          }
          return true;
        })
        .sort();

      if (overlappingPaths.length > 0) {
        setConflict({
          projectId: record.id,
          projectTitle: record.title,
          remote,
          remoteTree: tree,
          overlappingPaths,
          localFiles: { ...applyFiles },
          localActive: applyActive,
          localEntry: applyEntry,
          pendingMessage: opts.pendingMessage,
        });
        setSyncState("conflict");
        return { outcome: "conflict" };
      }

      // 非重複（または同一内容）: GitHub 側の変更パスだけを最新ローカルへ差分適用する
      const nextFiles: Files = { ...applyFiles };
      for (const path of effectiveRemoteDeleted) {
        delete nextFiles[path];
      }
      for (const [path, content] of Object.entries(fetched.files)) {
        if (!skippedSet.has(path)) {
          nextFiles[path] = content;
        }
      }

      const nextBaseShas: Record<string, string> = {};
      if (tree.truncated) {
        Object.assign(nextBaseShas, remote.baseShas);
      }
      for (const [path, sha] of Object.entries(effectiveRemoteShas)) {
        nextBaseShas[path] = sha;
      }

      // 取得ファイルが 0 件でも、最新 tree の対象外・5MB 超＋今回復号失敗パスから unloadedPaths を再構築する
      const unloadedSet = new Set<string>();
      if (tree.truncated) {
        for (const path of remote.unloadedPaths ?? []) {
          unloadedSet.add(path);
        }
      }
      for (const path of classifyUnloadedTreePaths(tree, trackedPaths)) {
        unloadedSet.add(path);
      }
      for (const path of fetched.skippedPaths) {
        unloadedSet.add(path);
      }
      for (const path of remoteDeleted) {
        if (!fetched.skippedPaths.includes(path)) {
          // tree から削除された非読み込みファイルは unloadedSet に含めない（上書き防止の残留解除）
          unloadedSet.delete(path);
        }
      }
      for (const path of Object.keys(nextBaseShas)) {
        unloadedSet.delete(path);
      }

      const crlfSet = new Set<string>(remote.crlfPaths ?? []);
      const nextMixedEolShas: Record<string, string> = { ...remote.mixedEolShas };
      for (const path of effectiveRemoteDeleted) {
        crlfSet.delete(path);
        delete nextMixedEolShas[path];
      }
      for (const path of Object.keys(fetched.files)) {
        if (fetched.crlfPaths.includes(path)) {
          crlfSet.add(path);
          delete nextMixedEolShas[path];
        } else if (Object.hasOwn(fetched.mixedEolShas, path)) {
          crlfSet.delete(path);
          nextMixedEolShas[path] = fetched.mixedEolShas[path]!;
        } else {
          crlfSet.delete(path);
          delete nextMixedEolShas[path];
        }
      }

      // P2-3: ユーザーが計算中に切り替えた active / entry を尊重し、削除された場合のみフォールバックする
      const nextEntry = Object.hasOwn(nextFiles, applyEntry)
        ? applyEntry
        : pickInitialEntry(nextFiles);
      const nextActive = Object.hasOwn(nextFiles, applyActive) ? applyActive : nextEntry;

      const {
        unloadedPaths: _oldUnloaded,
        crlfPaths: _oldCrlf,
        mixedEolShas: _oldMixed,
        ...remoteBase
      } = remote;
      const nextRemote: ProjectRemote = {
        ...remoteBase,
        baseCommit: tree.headCommit,
        baseShas: nextBaseShas,
        ...(unloadedSet.size > 0 ? { unloadedPaths: [...unloadedSet].sort() } : {}),
        ...(crlfSet.size > 0 ? { crlfPaths: [...crlfSet].sort() } : {}),
        ...(Object.keys(nextMixedEolShas).length > 0 ? { mixedEolShas: nextMixedEolShas } : {}),
      };

      await options.saveRemoteSnapshot(
        record.id,
        { files: nextFiles, active: nextActive, entry: nextEntry },
        nextRemote,
        applyNowActive,
        applyFiles,
        { previousRemote: remote, remoteChangedPaths: effectiveRemoteChanged },
      );
      setLastSyncedAt(Date.now());
      setSyncState("saved");
      return {
        outcome: "updated",
        remote: nextRemote,
        files: nextFiles,
        merged: currentLocalDiff.changedPaths.length > 0,
      };
    } catch (error) {
      if (isAuthError(error)) {
        clearAuthState();
      }
      setSyncError(toErrorInfo(error));
      setSyncState("error");
      return { outcome: "error" };
    }
  };

  const listRepoSubdirs = async (repo: RemoteRepoSummary): Promise<string[]> => {
    try {
      const treeResult = await client.getTree(repo.owner, repo.name, repo.defaultBranch);
      if (treeResult.notModified) {
        const cached = etagCache.get(
          cacheKey({ owner: repo.owner, repo: repo.name, branch: repo.defaultBranch }),
        );
        return cached ? listMonorepoSubdirs(cached.tree) : [];
      }
      if (treeResult.data.empty || treeResult.data.headCommit === null) return [];
      etagCache.set(
        cacheKey({ owner: repo.owner, repo: repo.name, branch: treeResult.data.branch }),
        {
          etag: treeResult.etag,
          tree: treeResult.data,
        },
      );
      return listMonorepoSubdirs(treeResult.data);
    } catch {
      return [];
    }
  };

  const openRemoteRepo = async (repo: RemoteRepoSummary, rawRootPath?: string) => {
    setOpeningRepoFullName(repo.fullName);
    setReposError(undefined);
    try {
      let rootPath: string | undefined;
      try {
        rootPath = rawRootPath !== undefined ? normalizeRemoteRootPath(rawRootPath) : undefined;
      } catch (err) {
        setReposError({
          kind: "invalid",
          errorCode: "invalid_root_path",
          message: err instanceof Error ? err.message : "invalid_root_path",
        });
        return;
      }
      const existing = options
        .projects()
        .find(
          (item) =>
            item.remote?.owner === repo.owner &&
            item.remote?.repo === repo.name &&
            item.remote?.branch === repo.defaultBranch &&
            (item.remote?.rootPath ?? "") === (rootPath ?? ""),
        );
      if (existing) {
        await options.openProjectById(existing.id);
        if (options.pullOnOpenExisting !== false) {
          await pullUpdatesIfNeeded(existing);
        }
        return;
      }

      const treeResult = await client.getTree(repo.owner, repo.name, repo.defaultBranch);
      if (treeResult.notModified) return;
      const rawTree = treeResult.data;
      if (rawTree.empty || rawTree.headCommit === null) {
        setReposError({ kind: "not_found", errorCode: "repository_empty" });
        return;
      }
      const conflictPath = findRootPathFileConflict(rawTree, rootPath);
      if (conflictPath) {
        setReposError({
          kind: "invalid",
          errorCode: "root_path_collision",
          paths: [conflictPath],
        });
        return;
      }
      const scopedTree = scopeTreeToRootPath(rawTree, rootPath);
      if (rootPath && scopedTree.files.length === 0) {
        setReposError({
          kind: "not_found",
          errorCode: "root_path_not_found",
          message: rootPath,
        });
        return;
      }
      const fetched = await client.fetchFilesForTree(repo.owner, repo.name, scopedTree);
      const entry = pickInitialEntry(fetched.files);
      const remote: ProjectRemote = {
        owner: repo.owner,
        repo: repo.name,
        branch: rawTree.branch,
        ...(rootPath ? { rootPath } : {}),
        baseCommit: rawTree.headCommit,
        baseShas: fetched.shas,
        ...(fetched.unloadedPaths.length > 0 ? { unloadedPaths: fetched.unloadedPaths } : {}),
        ...(fetched.crlfPaths.length > 0 ? { crlfPaths: fetched.crlfPaths } : {}),
        ...(Object.keys(fetched.mixedEolShas).length > 0
          ? { mixedEolShas: fetched.mixedEolShas }
          : {}),
      };
      etagCache.set(cacheKey(remote), { etag: treeResult.etag, tree: rawTree });
      const title = rootPath ? `${repo.fullName}/${rootPath}` : repo.fullName;
      await options.createProjectFromDataAndOpen(
        { files: fetched.files, active: entry, entry },
        { title, remote },
      );
      setLastSyncedAt(Date.now());
      setSyncState("saved");
    } catch (error) {
      if (isAuthError(error)) {
        clearAuthState();
      }
      setReposError(toErrorInfo(error));
    } finally {
      setOpeningRepoFullName(undefined);
    }
  };

  const checkpointSave = async (message: string): Promise<boolean> => {
    const record = options.activeProject();
    if (!record?.remote) return false;
    const trimmedMessage = message.trim();
    if (!trimmedMessage) return false;

    setSyncState("saving");
    setSyncError(undefined);
    setLastBackupTitle(undefined);

    let currentRemote = record.remote;
    let currentFiles = { ...options.files() };
    const currentActive = options.active();
    const currentEntry = options.entry();

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const localShas = await computeAllBlobShas(currentFiles, currentRemote.crlfPaths, {
          mixedEolShas: currentRemote.mixedEolShas,
          baseShas: currentRemote.baseShas,
        });
        const diff = diffShas(localShas, currentRemote.baseShas);
        if (diff.changedPaths.length === 0) {
          setSyncState("saved");
          return true;
        }

        // 未読み込み（非対応拡張子・5MB 超・非 UTF-8）のリモートファイルと新規追加パスが衝突したら上書きを止める
        const unloadedSet = new Set(currentRemote.unloadedPaths ?? []);
        const collisions = diff.added.filter((path) => unloadedSet.has(path));
        if (collisions.length > 0) {
          setSyncError({ kind: "unloaded_collision", paths: collisions });
          setSyncState("error");
          return false;
        }

        const changes = await client.buildCommitChanges(
          currentRemote.owner,
          currentRemote.repo,
          currentFiles,
          diff,
          currentRemote.crlfPaths,
        );
        const committed = await client.commitAndSyncShas({
          owner: currentRemote.owner,
          repo: currentRemote.repo,
          branch: currentRemote.branch,
          baseCommit: currentRemote.baseCommit,
          baseShas: currentRemote.baseShas,
          message: trimmedMessage,
          changes,
          rootPath: currentRemote.rootPath,
        });

        // V-2: commit 後の GitHub 側は LF（または純 CRLF / 削除済み）になるため、
        // commit に含めたパスを mixedEolShas から削除して通常の SHA 比較へ戻す
        const nextMixedEolShas: Record<string, string> = { ...currentRemote.mixedEolShas };
        for (const ch of changes) {
          delete nextMixedEolShas[ch.path];
        }
        const { mixedEolShas: _oldMixed, ...remoteWithoutMixed } = currentRemote;
        const nextRemote: ProjectRemote = {
          ...remoteWithoutMixed,
          baseCommit: committed.commitSha,
          baseShas: committed.baseShas,
          ...(Object.keys(nextMixedEolShas).length > 0 ? { mixedEolShas: nextMixedEolShas } : {}),
        };
        await options.updateProjectRemoteOnly(record.id, nextRemote);
        etagCache.delete(cacheKey(nextRemote));
        setLocalDiff(EMPTY_DIFF);
        setLastSyncedAt(Date.now());
        setSyncState("saved");
        return true;
      } catch (error) {
        if (error instanceof GitHubApiError && error.kind === "conflict" && attempt === 0) {
          const pullResult = await pullUpdatesIfNeeded(
            {
              ...record,
              remote: currentRemote,
              project: { files: currentFiles, active: currentActive, entry: currentEntry },
            },
            {
              pendingMessage: trimmedMessage,
              currentFiles,
              currentActive,
              currentEntry,
            },
          );
          if (pullResult.outcome === "updated" && pullResult.remote && pullResult.files) {
            currentRemote = pullResult.remote;
            currentFiles = pullResult.files;
            setSyncState("saving");
            continue;
          }
          if (pullResult.outcome === "up-to-date") {
            setSyncError({ kind: "conflict" });
            setSyncState("error");
          }
          return false;
        }

        if (isAuthError(error)) {
          clearAuthState();
        }
        setSyncError(toErrorInfo(error));
        setSyncState("error");
        return false;
      }
    }

    return false;
  };

  /** 409 重複時: 自分の変更を新しいローカルプロジェクトへ退避し、GitHub の版を取り込む */
  const resolveConflictTakeRemote = async (): Promise<boolean> => {
    const current = conflict();
    if (!current) return false;
    if (current.remoteTree.empty || current.remoteTree.headCommit === null) {
      setSyncError({ kind: "not_found", errorCode: "repository_empty" });
      setSyncState("error");
      return false;
    }

    setSyncState("syncing");
    setSyncError(undefined);
    try {
      const trackedPaths = new Set(Object.keys(current.remote.baseShas));
      const fetched = await client.fetchFilesForTree(
        current.remote.owner,
        current.remote.repo,
        current.remoteTree,
        undefined,
        undefined,
        { includePaths: trackedPaths },
      );

      // ボタンを押した時点の最新ローカル編集を退避する（別プロジェクトへ切替済みなら IDB から最新を読む）
      const isCurrentActive = options.activeProject()?.id === current.projectId;
      let latestLocalFiles: Files;
      let latestLocalActive: string;
      let latestLocalEntry: string;
      if (isCurrentActive) {
        latestLocalFiles = { ...options.files() };
        latestLocalActive = options.active();
        latestLocalEntry = options.entry();
      } else {
        const stored = (await options.repository.list()).find(
          (item) => item.id === current.projectId,
        );
        latestLocalFiles = stored ? { ...stored.project.files } : current.localFiles;
        latestLocalActive = stored ? stored.project.active : current.localActive;
        latestLocalEntry = stored
          ? (stored.project.entry ?? stored.project.active)
          : current.localEntry;
      }

      const backupTitle = t("gitSync.backupTitle", { title: current.projectTitle });
      await options.repository.createFromData?.(
        {
          files: latestLocalFiles,
          active: latestLocalActive,
          entry: latestLocalEntry,
        },
        { title: backupTitle },
      );

      // truncated tree の場合は未掲載の既存ローカルファイルと baseShas を残す（R-5）
      const nextFiles: Files = current.remoteTree.truncated
        ? { ...latestLocalFiles, ...fetched.files }
        : { ...fetched.files };
      const nextBaseShas: Record<string, string> = current.remoteTree.truncated
        ? { ...current.remote.baseShas, ...fetched.shas }
        : { ...fetched.shas };

      const unloadedSet = new Set<string>();
      if (current.remoteTree.truncated) {
        for (const path of current.remote.unloadedPaths ?? []) {
          unloadedSet.add(path);
        }
      }
      for (const path of classifyUnloadedTreePaths(current.remoteTree, trackedPaths)) {
        unloadedSet.add(path);
      }
      for (const path of fetched.skippedPaths) {
        unloadedSet.add(path);
      }
      for (const path of Object.keys(nextBaseShas)) {
        unloadedSet.delete(path);
      }

      // P2-2: truncated tree のときは未取得の既存パスの crlfPaths / mixedEolShas を保持する
      const crlfSet = new Set<string>(
        current.remoteTree.truncated ? (current.remote.crlfPaths ?? []) : [],
      );
      const nextMixedEolShas: Record<string, string> = current.remoteTree.truncated
        ? { ...current.remote.mixedEolShas }
        : {};
      for (const path of Object.keys(fetched.files)) {
        if (fetched.crlfPaths.includes(path)) {
          crlfSet.add(path);
          delete nextMixedEolShas[path];
        } else if (Object.hasOwn(fetched.mixedEolShas, path)) {
          crlfSet.delete(path);
          nextMixedEolShas[path] = fetched.mixedEolShas[path]!;
        } else {
          crlfSet.delete(path);
          delete nextMixedEolShas[path];
        }
      }
      const nextCrlfPaths = [...crlfSet].sort();

      const nextEntry = Object.hasOwn(nextFiles, latestLocalEntry)
        ? latestLocalEntry
        : pickInitialEntry(nextFiles);
      const nextActive = Object.hasOwn(nextFiles, latestLocalActive)
        ? latestLocalActive
        : nextEntry;

      const {
        unloadedPaths: _oldUnloaded,
        crlfPaths: _oldCrlf,
        mixedEolShas: _oldMixed,
        ...conflictRemoteBase
      } = current.remote;
      const nextRemote: ProjectRemote = {
        ...conflictRemoteBase,
        baseCommit: current.remoteTree.headCommit,
        baseShas: nextBaseShas,
        ...(unloadedSet.size > 0 ? { unloadedPaths: [...unloadedSet].sort() } : {}),
        ...(nextCrlfPaths.length > 0 ? { crlfPaths: nextCrlfPaths } : {}),
        ...(Object.keys(nextMixedEolShas).length > 0 ? { mixedEolShas: nextMixedEolShas } : {}),
      };
      await options.saveRemoteSnapshot(
        current.projectId,
        { files: nextFiles, active: nextActive, entry: nextEntry },
        nextRemote,
        true,
      );
      setConflict(undefined);
      setLocalDiff(EMPTY_DIFF);
      setLastBackupTitle(backupTitle);
      setLastSyncedAt(Date.now());
      setSyncState("saved");
      return true;
    } catch (error) {
      if (isAuthError(error)) {
        clearAuthState();
      }
      setSyncError(toErrorInfo(error));
      setSyncState("error");
      return false;
    }
  };

  const cancelConflict = () => {
    setConflict(undefined);
    setSyncState("idle");
  };

  /** 未紐づけのローカル下書きを選択した GitHub リポジトリへ昇格（初回 commit）する */
  const promoteToGitHub = async (
    repo: RemoteRepoSummary,
    message: string,
    rawRootPath?: string,
  ): Promise<boolean> => {
    const record = options.activeProject();
    if (!record || record.remote) return false;
    const trimmedMessage = message.trim();
    if (!trimmedMessage) return false;

    let rootPath: string | undefined;
    try {
      rootPath = rawRootPath !== undefined ? normalizeRemoteRootPath(rawRootPath) : undefined;
    } catch (err) {
      setSyncError({
        kind: "invalid",
        errorCode: "invalid_root_path",
        message: err instanceof Error ? err.message : "invalid_root_path",
      });
      setSyncState("error");
      return false;
    }

    // P1-F: 最初の await より前に昇格対象スナップショットを固定する
    const snapshotProjectId = record.id;
    const snapshotFiles: Files = { ...options.files() };

    setSyncState("saving");
    setSyncError(undefined);

    try {
      const treeResult = await client.getTree(repo.owner, repo.name, repo.defaultBranch);
      if (treeResult.notModified) return false;
      const rawTree = treeResult.data;

      const localShas = await computeAllBlobShas(snapshotFiles);

      if (rawTree.empty || rawTree.headCommit === null) {
        const diff = diffShas(localShas, {});
        if (diff.changedPaths.length === 0) {
          setSyncError({ kind: "invalid" });
          setSyncState("error");
          return false;
        }
        // P1-C: 空リポでは POST /git/blobs が 409 になるため、画像は base64 で POST /commits へ渡す
        const changes = await client.buildCommitChanges(
          repo.owner,
          repo.name,
          snapshotFiles,
          diff,
          undefined,
          { inlineBase64: true },
        );
        const committed = await client.commitAndSyncShas({
          owner: repo.owner,
          repo: repo.name,
          branch: rawTree.branch,
          baseCommit: null,
          baseShas: {},
          message: trimmedMessage,
          changes,
          rootPath,
        });
        const nextRemote: ProjectRemote = {
          owner: repo.owner,
          repo: repo.name,
          branch: rawTree.branch,
          ...(rootPath ? { rootPath } : {}),
          baseCommit: committed.commitSha,
          baseShas: committed.baseShas,
        };
        await options.updateProjectRemoteOnly(snapshotProjectId, nextRemote);
        etagCache.delete(cacheKey(nextRemote));
        setLocalDiff(EMPTY_DIFF);
        setLastSyncedAt(Date.now());
        setSyncState("saved");
        return true;
      }

      // P2-L: tree が truncated のリポへの昇格は、未掲載の同名ファイル上書きを防ぐため拒否する
      if (rawTree.truncated) {
        setSyncError({ kind: "invalid", message: "truncated_tree" });
        setSyncState("error");
        return false;
      }

      const conflictPath = findRootPathFileConflict(rawTree, rootPath);
      if (conflictPath) {
        setSyncError({
          kind: "invalid",
          errorCode: "root_path_collision",
          paths: [conflictPath],
        });
        setSyncState("error");
        return false;
      }

      const tree = scopeTreeToRootPath(rawTree, rootPath);

      // 非空リポジトリ: パスが重なっても blob SHA が完全一致なら衝突扱いしない（P1-D 途中失敗からの再試行許可）
      const remoteShaMap = new Map(
        tree.files.map((entry) => [entry.path, entry.sha.toLowerCase()]),
      );
      const collisions: string[] = [];
      const identicalShas: Record<string, string> = {};
      for (const path of Object.keys(snapshotFiles).sort()) {
        const remoteSha = remoteShaMap.get(path);
        if (remoteSha === undefined) continue;
        if (localShas[path] === remoteSha) {
          identicalShas[path] = remoteSha;
        } else {
          collisions.push(path);
        }
      }
      if (collisions.length > 0) {
        setSyncError({ kind: "promote_collision", paths: collisions });
        setSyncState("error");
        return false;
      }

      const diff = diffShas(localShas, identicalShas);
      const unloadedPaths = tree.files
        .map((entry) => entry.path)
        .filter((path) => !Object.hasOwn(snapshotFiles, path))
        .sort();

      let nextCommitSha = rawTree.headCommit;
      let nextBaseShas: Record<string, string> = { ...identicalShas };
      if (diff.changedPaths.length > 0) {
        const changes = await client.buildCommitChanges(repo.owner, repo.name, snapshotFiles, diff);
        // P0-A: 未読み込みのリモートファイルは baseShas に入れず、次回保存で delete されないようにする
        const committed = await client.commitAndSyncShas({
          owner: repo.owner,
          repo: repo.name,
          branch: rawTree.branch,
          baseCommit: rawTree.headCommit,
          baseShas: identicalShas,
          message: trimmedMessage,
          changes,
          rootPath,
        });
        nextCommitSha = committed.commitSha;
        nextBaseShas = committed.baseShas;
      }

      const nextRemote: ProjectRemote = {
        owner: repo.owner,
        repo: repo.name,
        branch: rawTree.branch,
        ...(rootPath ? { rootPath } : {}),
        baseCommit: nextCommitSha,
        baseShas: nextBaseShas,
        ...(unloadedPaths.length > 0 ? { unloadedPaths } : {}),
      };
      await options.updateProjectRemoteOnly(snapshotProjectId, nextRemote);
      etagCache.delete(cacheKey(nextRemote));
      setLocalDiff(EMPTY_DIFF);
      setLastSyncedAt(Date.now());
      setSyncState("saved");
      return true;
    } catch (error) {
      if (isAuthError(error)) {
        clearAuthState();
      }
      setSyncError(toErrorInfo(error));
      setSyncState("error");
      return false;
    }
  };

  const clearSyncFeedback = () => {
    setSyncError(undefined);
    if (syncState() === "error" || syncState() === "saved") {
      setSyncState("idle");
    }
  };

  const clearBackupNotice = () => {
    setLastBackupTitle(undefined);
  };

  return {
    session,
    sessionLoading,
    repos,
    hasAllRepositoriesSelection,
    reposLoading,
    reposError,
    openingRepoFullName,
    pendingDeepLink,
    syncState,
    syncError,
    localDiff,
    conflict,
    lastBackupTitle,
    lastSyncedAt,
    refreshSession,
    refreshRepos,
    connectGitHub,
    disconnectGitHub,
    listRepoSubdirs,
    openRemoteRepo,
    pullUpdatesIfNeeded,
    checkpointSave,
    promoteToGitHub,
    resolveConflictTakeRemote,
    cancelConflict,
    clearSyncFeedback,
    clearBackupNotice,
  };
}

export type GitSyncStore = ReturnType<typeof useGitSync>;
