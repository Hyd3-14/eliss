import { For, Show, createEffect, createSignal } from "solid-js";
import type { Files } from "./files";
import {
  suggestCheckpointCommitMessage,
  type RemoteRepoSummary,
  type SessionInfo,
  type ShaDiff,
} from "./github-remote";
import type { GitSyncConflict, GitSyncErrorInfo, GitSyncState } from "./hooks/use-git-sync";
import { locale, t } from "./i18n";
import { Icon } from "./icons";

export function formatGitSyncError(error: GitSyncErrorInfo): string {
  if (error.errorCode === "repository_empty") {
    return t("gitSync.error.repository_empty");
  }
  if (error.errorCode === "invalid_root_path") {
    return t("gitSync.error.invalid_root_path");
  }
  if (error.errorCode === "root_path_collision") {
    return t("gitSync.error.root_path_collision", {
      paths: (error.paths ?? []).join(", "),
    });
  }
  if (error.errorCode === "root_path_not_found") {
    return t("gitSync.error.root_path_not_found", {
      path: error.message ?? "",
    });
  }
  if (error.errorCode === "deep_link_repo_not_found") {
    return t("gitSync.error.deep_link_repo_not_found", {
      repo: error.message ?? "",
    });
  }
  if (error.errorCode === "invalid_deep_link_repo") {
    return t("gitSync.error.invalid_deep_link_repo", {
      repo: error.message ?? "",
    });
  }
  if (error.kind === "rate_limited") {
    if (error.retryAfter) {
      return t("gitSync.error.rate_limited_retry", { value: error.retryAfter });
    }
    if (error.rateLimitReset) {
      const epoch = Number(error.rateLimitReset);
      const formatted =
        Number.isFinite(epoch) && epoch > 0
          ? new Date(epoch * 1000).toLocaleTimeString()
          : error.rateLimitReset;
      return t("gitSync.error.rate_limited_reset", { value: formatted });
    }
    return t("gitSync.error.rate_limited");
  }
  switch (error.kind) {
    case "unauthenticated":
      return t("gitSync.error.unauthenticated");
    case "github_unauthorized":
      return t("gitSync.error.github_unauthorized");
    case "forbidden":
      return t("gitSync.error.forbidden");
    case "conflict":
      return t("gitSync.error.conflict");
    case "not_found":
      return t("gitSync.error.not_found");
    case "network":
      return t("gitSync.error.network");
    case "server":
      return t("gitSync.error.server");
    case "invalid":
      return t("gitSync.error.invalid");
    case "unloaded_collision":
      return t("gitSync.error.unloaded_collision", {
        paths: (error.paths ?? []).join(", "),
      });
    case "promote_collision":
      return t("gitSync.error.promote_collision", {
        paths: (error.paths ?? []).join(", "),
      });
    case "save_failed":
      return t("gitSync.error.save_failed");
  }
}

export interface CheckpointSaveDialogProps {
  open: boolean;
  repoFullName: string;
  branch: string;
  rootPath?: string;
  diff: ShaDiff;
  files?: Files;
  unloadedPaths?: readonly string[];
  syncState: GitSyncState;
  error?: GitSyncErrorInfo;
  promoteMode?: boolean;
  githubSession?: SessionInfo | null;
  githubRepos?: readonly RemoteRepoSummary[];
  githubReposLoading?: boolean;
  onSave: (message: string) => Promise<boolean>;
  onPromote?: (repo: RemoteRepoSummary, message: string, rootPath?: string) => Promise<boolean>;
  onLoadSubdirs?: (repo: RemoteRepoSummary) => Promise<string[]>;
  onReconnect: () => void;
  onClose: () => void;
}

export function CheckpointSaveDialog(props: CheckpointSaveDialogProps) {
  const [message, setMessage] = createSignal("");
  const [selectedRepoFullName, setSelectedRepoFullName] = createSignal("");
  const [promoteRootPath, setPromoteRootPath] = createSignal("");
  const [subdirCandidates, setSubdirCandidates] = createSignal<string[]>([]);
  const [validationError, setValidationError] = createSignal<string>();
  const [justSaved, setJustSaved] = createSignal(false);

  let dialogRef: HTMLDialogElement | undefined = undefined;
  let inputRef: HTMLInputElement | undefined = undefined;
  let wasOpen = false;

  createEffect(
    () => props.open,
    (open) => {
      if (!dialogRef) return;
      const justOpened = open && !wasOpen;
      wasOpen = open;
      if (open) {
        if (justOpened) {
          setValidationError(undefined);
          setJustSaved(false);
          setMessage(
            suggestCheckpointCommitMessage(props.diff, props.files, {
              promoteMode: props.promoteMode,
              locale: locale(),
            }),
          );
          if (props.promoteMode) {
            if (!selectedRepoFullName() && props.githubRepos && props.githubRepos.length > 0) {
              setSelectedRepoFullName(props.githubRepos[0]!.fullName);
            }
          }
        }
        if (!dialogRef.open) {
          dialogRef.showModal();
          queueMicrotask(() => inputRef?.focus());
        }
      } else {
        if (props.promoteMode) {
          setPromoteRootPath("");
          setSubdirCandidates([]);
        }
        if (dialogRef.open) {
          dialogRef.close();
        }
      }
    },
  );

  createEffect(
    () => props.githubRepos,
    (list) => {
      if (!props.promoteMode || !list || list.length === 0) return;
      if (!list.some((r) => r.fullName === selectedRepoFullName())) {
        setSelectedRepoFullName(list[0]!.fullName);
        setPromoteRootPath("");
        setSubdirCandidates([]);
      }
    },
  );

  const isAuthError = () =>
    props.error?.kind === "unauthenticated" || props.error?.kind === "github_unauthorized";

  const isBusy = () => props.syncState === "saving" || props.syncState === "syncing";

  const selectedRepo = () =>
    props.githubRepos?.find((repo) => repo.fullName === selectedRepoFullName());

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = message().trim();
    if (!trimmed) {
      setValidationError(t("gitSync.error.emptyMessage"));
      return;
    }
    setValidationError(undefined);
    setJustSaved(false);
    if (props.promoteMode) {
      const target = selectedRepo();
      if (!target || !props.onPromote) return;
      const ok = await props.onPromote(target, trimmed, promoteRootPath());
      if (ok) {
        setMessage("");
        setPromoteRootPath("");
        setJustSaved(true);
      }
      return;
    }
    const ok = await props.onSave(trimmed);
    if (ok) {
      setMessage("");
      setJustSaved(true);
    }
  };

  return (
    <dialog
      class="projects-dialog git-checkpoint-dialog"
      ref={dialogRef}
      aria-labelledby="git-checkpoint-title"
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef) props.onClose();
      }}
    >
      <form class="projects-dialog-form" onSubmit={(event) => void handleSubmit(event)}>
        <div class="projects-dialog-head">
          <h2 id="git-checkpoint-title" class="projects-dialog-heading">
            {props.promoteMode ? t("gitSync.promoteTitle") : t("gitSync.checkpointTitle")}
          </h2>
          <button
            type="button"
            class="icon-button"
            aria-label={t("common.close")}
            onClick={props.onClose}
          >
            <Icon name="x" />
          </button>
        </div>

        <Show
          when={!props.promoteMode}
          fallback={
            <Show
              when={props.githubSession}
              fallback={
                <div class="git-dialog-meta">
                  <button
                    type="button"
                    class="button projects-dialog-submit"
                    onClick={props.onReconnect}
                  >
                    <Icon name="git-branch" />
                    <span>{t("gitSync.connect")}</span>
                  </button>
                </div>
              }
            >
              <div class="projects-dialog-field">
                <label class="projects-field-label" for="git-promote-repo">
                  {t("gitSync.repoLabel")}
                </label>
                <Show
                  when={!props.githubReposLoading}
                  fallback={<p class="git-muted">{t("gitSync.reposLoading")}</p>}
                >
                  <select
                    id="git-promote-repo"
                    class="projects-title-input git-mono"
                    value={selectedRepoFullName()}
                    disabled={isBusy() || (props.githubRepos?.length ?? 0) === 0}
                    onChange={(event) => {
                      const nextFullName = event.currentTarget.value;
                      setSelectedRepoFullName(nextFullName);
                      setPromoteRootPath("");
                      setSubdirCandidates([]);
                      const target = props.githubRepos?.find((r) => r.fullName === nextFullName);
                      if (target && props.onLoadSubdirs) {
                        void props.onLoadSubdirs(target).then((dirs) => {
                          if (selectedRepoFullName() === nextFullName) {
                            setSubdirCandidates(dirs);
                          }
                        });
                      }
                    }}
                  >
                    <Show when={(props.githubRepos?.length ?? 0) === 0}>
                      <option value="">{t("gitSync.reposEmpty")}</option>
                    </Show>
                    <For each={props.githubRepos ?? []}>
                      {(repo) => <option value={repo.fullName}>{repo.fullName}</option>}
                    </For>
                  </select>
                </Show>
              </div>
              <div class="projects-dialog-field">
                <label class="projects-field-label" for="git-promote-root-path">
                  {t("gitSync.rootPathLabel")}
                </label>
                <input
                  id="git-promote-root-path"
                  type="text"
                  class="projects-title-input git-mono"
                  list="git-promote-subdirs"
                  placeholder={t("gitSync.rootPathPlaceholder")}
                  value={promoteRootPath()}
                  disabled={isBusy() || (props.githubRepos?.length ?? 0) === 0}
                  onFocus={() => {
                    const target = selectedRepo();
                    if (target && props.onLoadSubdirs && subdirCandidates().length === 0) {
                      const fullName = target.fullName;
                      void props.onLoadSubdirs(target).then((dirs) => {
                        if (selectedRepoFullName() === fullName) {
                          setSubdirCandidates(dirs);
                        }
                      });
                    }
                  }}
                  onInput={(event) => setPromoteRootPath(event.currentTarget.value)}
                />
                <datalist id="git-promote-subdirs">
                  <For each={subdirCandidates()}>{(dir) => <option value={dir} />}</For>
                </datalist>
              </div>
            </Show>
          }
        >
          <div class="git-dialog-meta">
            <Icon name="git-branch" />
            <span class="git-mono">
              {props.rootPath ? `${props.repoFullName}/${props.rootPath}` : props.repoFullName} (
              {props.branch})
            </span>
          </div>
        </Show>

        <Show when={!props.promoteMode || props.githubSession}>
          <div class="projects-dialog-field">
            <label class="projects-field-label" for="git-checkpoint-message">
              {t("gitSync.messageLabel")}
            </label>
            <input
              id="git-checkpoint-message"
              type="text"
              class="projects-title-input"
              ref={inputRef}
              placeholder={t("gitSync.messagePlaceholder")}
              value={message()}
              disabled={isBusy()}
              onInput={(event) => {
                setMessage(event.currentTarget.value);
                if (validationError()) setValidationError(undefined);
                if (justSaved()) setJustSaved(false);
              }}
            />
            <Show when={validationError()}>
              <p class="projects-field-error" role="alert">
                {validationError()}
              </p>
            </Show>
          </div>
        </Show>

        <Show when={!props.promoteMode}>
          <div class="git-diff-summary">
            <Show
              when={props.diff.changedPaths.length > 0}
              fallback={<p class="git-muted">{t("gitSync.noChanges")}</p>}
            >
              <p class="git-diff-count">
                {t("gitSync.changesCount", { count: props.diff.changedPaths.length })}
              </p>
              <ul class="git-path-list">
                <For each={props.diff.added}>
                  {(path) => (
                    <li class="git-path-item">
                      <span class="git-change-kind">{t("gitSync.change.added")}</span>
                      <span class="git-mono">{path}</span>
                    </li>
                  )}
                </For>
                <For each={props.diff.modified}>
                  {(path) => (
                    <li class="git-path-item">
                      <span class="git-change-kind">{t("gitSync.change.modified")}</span>
                      <span class="git-mono">{path}</span>
                    </li>
                  )}
                </For>
                <For each={props.diff.deleted}>
                  {(path) => (
                    <li class="git-path-item">
                      <span class="git-change-kind">{t("gitSync.change.deleted")}</span>
                      <span class="git-mono">{path}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>

        <Show when={(props.unloadedPaths?.length ?? 0) > 0}>
          <p class="git-muted">
            {t("gitSync.unloadedNotice", {
              count: props.unloadedPaths!.length,
              paths: props.unloadedPaths!.slice(0, 5).join(", "),
            })}
          </p>
        </Show>

        <Show when={isBusy()}>
          <p class="git-status-note" role="status">
            <Icon name="loader-circle" />
            <span>{props.syncState === "saving" ? t("gitSync.saving") : t("gitSync.syncing")}</span>
          </p>
        </Show>

        <Show when={justSaved() && !isBusy() && !props.error}>
          <p class="git-status-note is-saved" role="status">
            <Icon name="circle-check" />
            <span>{t("gitSync.saved")}</span>
          </p>
        </Show>

        <Show when={props.error}>
          {(err) => (
            <div class="git-error-box" role="alert">
              <p class="projects-field-error">{formatGitSyncError(err())}</p>
              <Show when={isAuthError()}>
                <button type="button" class="button theme-toggle" onClick={props.onReconnect}>
                  {t("gitSync.reconnect")}
                </button>
              </Show>
            </div>
          )}
        </Show>

        <div class="projects-dialog-actions">
          <button type="button" class="button theme-toggle" onClick={props.onClose}>
            {t("common.cancel")}
          </button>
          <Show when={!props.promoteMode || props.githubSession}>
            <button
              type="submit"
              class="button projects-dialog-submit"
              disabled={
                isBusy() ||
                (props.promoteMode ? !selectedRepo() : props.diff.changedPaths.length === 0)
              }
            >
              {t("gitSync.saveSubmit")}
            </button>
          </Show>
        </div>
      </form>
    </dialog>
  );
}

export interface GitConflictDialogProps {
  conflict: GitSyncConflict | undefined;
  busy: boolean;
  error?: GitSyncErrorInfo;
  onTakeRemote: () => Promise<boolean>;
  onCancel: () => void;
}

export function GitConflictDialog(props: GitConflictDialogProps) {
  let dialogRef: HTMLDialogElement | undefined = undefined;

  createEffect(
    () => props.conflict !== undefined,
    (open) => {
      if (!dialogRef) return;
      if (open && !dialogRef.open) {
        dialogRef.showModal();
      } else if (!open && dialogRef.open) {
        dialogRef.close();
      }
    },
  );

  return (
    <dialog
      class="projects-dialog git-conflict-dialog"
      ref={dialogRef}
      aria-labelledby="git-conflict-title"
      onCancel={(event) => {
        event.preventDefault();
        props.onCancel();
      }}
      onClick={(event) => {
        if (event.target === dialogRef) props.onCancel();
      }}
    >
      <Show when={props.conflict}>
        {(conflict) => (
          <div class="projects-dialog-form">
            <div class="projects-dialog-head">
              <h2 id="git-conflict-title" class="projects-dialog-heading">
                {t("gitSync.conflictTitle")}
              </h2>
              <button
                type="button"
                class="icon-button"
                aria-label={t("common.close")}
                onClick={props.onCancel}
              >
                <Icon name="x" />
              </button>
            </div>

            <p class="git-conflict-desc">{t("gitSync.conflictDescription")}</p>

            <ul class="git-path-list git-conflict-paths">
              <For each={conflict().overlappingPaths}>
                {(path) => <li class="git-path-item git-mono">{path}</li>}
              </For>
            </ul>

            <Show when={props.error}>
              {(err) => (
                <p class="projects-field-error" role="alert">
                  {formatGitSyncError(err())}
                </p>
              )}
            </Show>

            <div class="projects-dialog-actions">
              <button
                type="button"
                class="button theme-toggle"
                disabled={props.busy}
                onClick={props.onCancel}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                class="button projects-dialog-submit"
                disabled={props.busy}
                onClick={() => void props.onTakeRemote()}
              >
                {t("gitSync.conflictTakeRemote")}
              </button>
            </div>
          </div>
        )}
      </Show>
    </dialog>
  );
}
