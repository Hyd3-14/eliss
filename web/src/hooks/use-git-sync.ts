/**
 * GitHub App 連携の状態と同期フロー（接続・リポ読込・開いたときの取り込み・
 * チェックポイント保存・409 非重複自動再試行・409 重複退避）。
 *
 * 自動保存（400ms）は IndexedDB のみ。GitHub への書き込みは
 * checkpointSave() を明示したときだけ実行する。
 */

import { createEffect, createSignal, type Accessor } from "solid-js";
import { MAIN_FILE, TEX_MAIN_FILE, type Files, type Project } from "../files";
import {
  computeAllBlobShas,
  createGitHubRemote,
  diffShas,
  GitHubApiError,
  supportedTreeShas,
  type GitHubApiErrorKind,
  type GitHubRemote,
  type RemoteRepoSummary,
  type RemoteTreeData,
  type SessionInfo,
  type ShaDiff,
} from "../github-remote";
import { t } from "../i18n";
import type { ProjectRecord, ProjectRemote } from "../projects";
import type { ProjectRepository } from "../project-repository";

export type GitSyncState = "idle" | "syncing" | "saving" | "saved" | "conflict" | "error";

export interface GitSyncErrorInfo {
  readonly kind: GitHubApiErrorKind;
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
  ) => Promise<ProjectRecord | undefined>;
  updateProjectRemoteOnly: (
    id: string,
    remote: ProjectRemote,
  ) => Promise<ProjectRecord | undefined>;
  openProjectById: (id: string) => Promise<void>;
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
  const [reposError, setReposError] = createSignal<GitSyncErrorInfo | undefined>();
  const [openingRepoFullName, setOpeningRepoFullName] = createSignal<string | undefined>();

  const [syncState, setSyncState] = createSignal<GitSyncState>("idle");
  const [syncError, setSyncError] = createSignal<GitSyncErrorInfo | undefined>();
  const [localDiff, setLocalDiff] = createSignal<ShaDiff>(EMPTY_DIFF);
  const [conflict, setConflict] = createSignal<GitSyncConflict | undefined>();
  const [lastBackupTitle, setLastBackupTitle] = createSignal<string | undefined>();
  const [lastSyncedAt, setLastSyncedAt] = createSignal<number | undefined>();

  const etagCache = new Map<string, { etag?: string; tree: RemoteTreeData }>();
  const cacheKey = (remote: Pick<ProjectRemote, "owner" | "repo" | "branch">) =>
    `${remote.owner}/${remote.repo}#${remote.branch}`;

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
      void computeAllBlobShas(files).then((localShas) => {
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
      let tree: RemoteTreeData | undefined;
      if (treeResult.notModified) {
        if (!cached?.tree) {
          setSyncState("idle");
          return { outcome: "up-to-date", remote };
        }
        tree = cached.tree;
      } else {
        tree = treeResult.data;
        etagCache.set(key, { etag: treeResult.etag, tree });
      }

      if (tree.headCommit === remote.baseCommit) {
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
          : { files: {}, shas: {}, skippedPaths: [], unloadedPaths: [] };

      // 取得中にローカル編集が進行している可能性があるため、適用直前に最新の files() を読み直す
      const isCurrentActive = options.activeProject()?.id === record.id;
      const latestLocalFiles = isCurrentActive
        ? options.files()
        : (opts.currentFiles ?? record.project.files);
      const latestLocalActive = isCurrentActive
        ? options.active()
        : (opts.currentActive ?? record.project.active);
      const latestLocalEntry = isCurrentActive
        ? options.entry()
        : (opts.currentEntry ?? record.project.entry ?? latestLocalActive);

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

      const localShas = await computeAllBlobShas(latestLocalFiles);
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
          localFiles: { ...latestLocalFiles },
          localActive: latestLocalActive,
          localEntry: latestLocalEntry,
          pendingMessage: opts.pendingMessage,
        });
        setSyncState("conflict");
        return { outcome: "conflict" };
      }

      // 非重複（または同一内容）: GitHub 側の変更ファイルだけを取り込み、ローカル変更はそのまま残す
      const nextFiles: Files = { ...latestLocalFiles };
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

      const unloadedSet = new Set<string>(remote.unloadedPaths ?? []);
      // tree 上で今回読み込んだパスは unloaded から外し、スキップ・未対応パスは残す/足す
      for (const path of Object.keys(fetched.files)) {
        unloadedSet.delete(path);
      }
      for (const path of fetched.unloadedPaths) {
        unloadedSet.add(path);
      }
      for (const path of remoteDeleted) {
        unloadedSet.delete(path);
      }
      for (const path of Object.keys(nextBaseShas)) {
        unloadedSet.delete(path);
      }

      const nextEntry = Object.hasOwn(nextFiles, latestLocalEntry)
        ? latestLocalEntry
        : pickInitialEntry(nextFiles);
      const nextActive = Object.hasOwn(nextFiles, latestLocalActive)
        ? latestLocalActive
        : nextEntry;

      const nextRemote: ProjectRemote = {
        ...remote,
        baseCommit: tree.headCommit,
        baseShas: nextBaseShas,
        ...(unloadedSet.size > 0 ? { unloadedPaths: [...unloadedSet].sort() } : {}),
      };

      await options.saveRemoteSnapshot(
        record.id,
        { files: nextFiles, active: nextActive, entry: nextEntry },
        nextRemote,
        true,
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

  const openRemoteRepo = async (repo: RemoteRepoSummary) => {
    setOpeningRepoFullName(repo.fullName);
    setReposError(undefined);
    try {
      const existing = options
        .projects()
        .find(
          (item) =>
            item.remote?.owner === repo.owner &&
            item.remote?.repo === repo.name &&
            item.remote?.branch === repo.defaultBranch,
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
      const tree = treeResult.data;
      const fetched = await client.fetchFilesForTree(repo.owner, repo.name, tree);
      const entry = pickInitialEntry(fetched.files);
      const remote: ProjectRemote = {
        owner: repo.owner,
        repo: repo.name,
        branch: tree.branch,
        baseCommit: tree.headCommit,
        baseShas: fetched.shas,
        ...(fetched.unloadedPaths.length > 0 ? { unloadedPaths: fetched.unloadedPaths } : {}),
      };
      etagCache.set(cacheKey(remote), { etag: treeResult.etag, tree });
      await options.createProjectFromDataAndOpen(
        { files: fetched.files, active: entry, entry },
        { title: repo.fullName, remote },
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
        const localShas = await computeAllBlobShas(currentFiles);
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
        );
        const committed = await client.commitAndSyncShas({
          owner: currentRemote.owner,
          repo: currentRemote.repo,
          branch: currentRemote.branch,
          baseCommit: currentRemote.baseCommit,
          baseShas: currentRemote.baseShas,
          message: trimmedMessage,
          changes,
        });

        const nextRemote: ProjectRemote = {
          ...currentRemote,
          baseCommit: committed.commitSha,
          baseShas: committed.baseShas,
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

    setSyncState("syncing");
    setSyncError(undefined);
    try {
      const fetched = await client.fetchFilesForTree(
        current.remote.owner,
        current.remote.repo,
        current.remoteTree,
      );

      // ボタンを押した時点の最新ローカル編集を退避する（取得成功後に作成して重複退避を防ぐ）
      const isCurrentActive = options.activeProject()?.id === current.projectId;
      const latestLocalFiles = isCurrentActive ? { ...options.files() } : current.localFiles;
      const latestLocalActive = isCurrentActive ? options.active() : current.localActive;
      const latestLocalEntry = isCurrentActive ? options.entry() : current.localEntry;

      const backupTitle = t("gitSync.backupTitle", { title: current.projectTitle });
      await options.repository.createFromData?.(
        {
          files: latestLocalFiles,
          active: latestLocalActive,
          entry: latestLocalEntry,
        },
        { title: backupTitle },
      );
      const nextEntry = Object.hasOwn(fetched.files, latestLocalEntry)
        ? latestLocalEntry
        : pickInitialEntry(fetched.files);
      const nextActive = Object.hasOwn(fetched.files, latestLocalActive)
        ? latestLocalActive
        : nextEntry;

      const nextRemote: ProjectRemote = {
        ...current.remote,
        baseCommit: current.remoteTree.headCommit,
        baseShas: fetched.shas,
        ...(fetched.unloadedPaths.length > 0 ? { unloadedPaths: fetched.unloadedPaths } : {}),
      };
      await options.saveRemoteSnapshot(
        current.projectId,
        { files: fetched.files, active: nextActive, entry: nextEntry },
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

  const clearSyncFeedback = () => {
    setSyncError(undefined);
    setLastBackupTitle(undefined);
    if (syncState() === "error" || syncState() === "saved") {
      setSyncState("idle");
    }
  };

  return {
    session,
    sessionLoading,
    repos,
    hasAllRepositoriesSelection,
    reposLoading,
    reposError,
    openingRepoFullName,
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
    openRemoteRepo,
    pullUpdatesIfNeeded,
    checkpointSave,
    resolveConflictTakeRemote,
    cancelConflict,
    clearSyncFeedback,
  };
}

export type GitSyncStore = ReturnType<typeof useGitSync>;
