import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import { triggerDownload } from "./download";
import { formatGitSyncError } from "./git-sync-dialogs";
import { formatDeepLinkTarget, type RepoDeepLink } from "./deep-link";
import { buildMcpConfigSnippet, type RemoteRepoSummary, type SessionInfo } from "./github-remote";
import type { GitSyncErrorInfo } from "./hooks/use-git-sync";
import { FormatIcon, Icon } from "./icons";
import { t, type Locale } from "./i18n";
import {
  PROJECT_TEMPLATES,
  type ProjectRecord,
  type ProjectTemplate,
  type TemplateId,
} from "./projects";
import { SaveTemplateDialog, formatTemplateImportError } from "./template-dialogs";
import { exportTemplateJson, resolveTemplateName, type TemplateImportErrorCode } from "./templates";

type ImportResult =
  | { ok: true; template: ProjectTemplate }
  | { ok: false; code: TemplateImportErrorCode; detail?: string };

interface ProjectsViewProps {
  projects: readonly ProjectRecord[];
  userTemplates?: readonly ProjectTemplate[];
  activeProjectId?: string;
  locale: Locale;
  githubSession?: SessionInfo | null;
  githubSessionLoading?: boolean;
  githubRepos?: readonly RemoteRepoSummary[];
  githubHasAllReposSelection?: boolean;
  githubReposLoading?: boolean;
  githubReposError?: GitSyncErrorInfo;
  githubSyncError?: GitSyncErrorInfo;
  githubOpeningRepoFullName?: string;
  pendingDeepLink?: RepoDeepLink;
  onGitHubConnect?: () => void;
  onGitHubDisconnect?: () => void;
  onGitHubRefreshRepos?: () => void;
  onGitHubLoadSubdirs?: (repo: RemoteRepoSummary) => Promise<string[]>;
  onGitHubOpenRepo?: (repo: RemoteRepoSummary, rootPath?: string) => void;
  onOpenGuide?: () => void;
  onOpen: (id: string) => void;
  onCreate: (templateId: TemplateId, title: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onSaveAsTemplate?: (projectId: string, name: string) => Promise<boolean>;
  onRenameTemplate?: (id: string, name: string) => Promise<void>;
  onDuplicateTemplate?: (template: ProjectTemplate) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  onImportTemplate?: (jsonText: string) => Promise<ImportResult>;
}

export function ProjectsView(props: ProjectsViewProps) {
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [templateId, setTemplateId] = createSignal<TemplateId>("typst-paper");
  const [titleInput, setTitleInput] = createSignal("");
  const [titleError, setTitleError] = createSignal<string>();
  const [renamingId, setRenamingId] = createSignal<string>();
  const [renameDraft, setRenameDraft] = createSignal("");

  // プロジェクト行メニューとテンプレート保存ダイアログ
  const [openProjectMenuId, setOpenProjectMenuId] = createSignal<string>();
  const [copiedProjectId, setCopiedProjectId] = createSignal<string | undefined>(undefined);
  const [copyFailedProjectId, setCopyFailedProjectId] = createSignal<string | undefined>(undefined);
  let copyTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  const handleCopyMcp = async (project: ProjectRecord) => {
    const repoName = project.remote
      ? `${project.remote.owner}/${project.remote.repo}`
      : project.title;
    try {
      await navigator.clipboard.writeText(
        buildMcpConfigSnippet(repoName, project.remote?.rootPath),
      );
      setCopyFailedProjectId(undefined);
      setCopiedProjectId(project.id);
    } catch {
      setCopiedProjectId(undefined);
      setCopyFailedProjectId(project.id);
    }
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      setCopiedProjectId(undefined);
      setCopyFailedProjectId(undefined);
    }, 2000);
  };
  const [saveTarget, setSaveTarget] = createSignal<ProjectRecord>();
  const [repoRootPaths, setRepoRootPaths] = createSignal<Record<string, string>>({});
  const [repoSubdirs, setRepoSubdirs] = createSignal<Record<string, string[]>>({});
  const setRepoRootPath = (fullName: string, value: string) => {
    setRepoRootPaths((prev) => ({ ...prev, [fullName]: value }));
  };
  const loadSubdirs = (repo: RemoteRepoSummary) => {
    if (!props.onGitHubLoadSubdirs || repoSubdirs()[repo.fullName]) return;
    void props.onGitHubLoadSubdirs(repo).then((dirs) => {
      setRepoSubdirs((prev) => ({ ...prev, [repo.fullName]: dirs }));
    });
  };

  // 新規作成ダイアログ内のテンプレート操作メニュー・改名・読込エラー
  const [openTemplateMenuId, setOpenTemplateMenuId] = createSignal<string>();
  const [renamingTemplateId, setRenamingTemplateId] = createSignal<string>();
  const [renameTemplateDraft, setRenameTemplateDraft] = createSignal("");
  const [importError, setImportError] = createSignal<string>();

  let dialogRef: HTMLDialogElement | undefined = undefined;
  let titleInputRef: HTMLInputElement | undefined = undefined;
  let importInputRef: HTMLInputElement | undefined = undefined;

  const openCreateDialog = () => {
    setTemplateId("typst-paper");
    setTitleInput("");
    setTitleError(undefined);
    setImportError(undefined);
    setOpenTemplateMenuId(undefined);
    setRenamingTemplateId(undefined);
    setDialogOpen(true);
  };

  const closeCreateDialog = () => {
    setDialogOpen(false);
    setTitleError(undefined);
    setImportError(undefined);
    setOpenTemplateMenuId(undefined);
    setRenamingTemplateId(undefined);
  };

  createEffect(
    () => dialogOpen(),
    (open) => {
      if (!dialogRef) return;
      if (open && !dialogRef.open) {
        dialogRef.showModal();
        queueMicrotask(() => titleInputRef?.focus());
      } else if (!open && dialogRef.open) {
        dialogRef.close();
      }
    },
  );

  onSettled(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (openProjectMenuId() && !target?.closest(".projects-row-menu-wrap")) {
        setOpenProjectMenuId(undefined);
      }
      if (openTemplateMenuId() && !target?.closest(".projects-template-menu-wrap")) {
        setOpenTemplateMenuId(undefined);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (openProjectMenuId()) {
        event.preventDefault();
        setOpenProjectMenuId(undefined);
      } else if (openTemplateMenuId()) {
        event.preventDefault();
        event.stopPropagation();
        setOpenTemplateMenuId(undefined);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  const submitCreate = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = titleInput().trim();
    if (trimmed === "") {
      props.onCreate(templateId(), "");
      closeCreateDialog();
      return;
    }
    setTitleError(undefined);
    props.onCreate(templateId(), trimmed);
    closeCreateDialog();
  };

  const startRename = (project: ProjectRecord) => {
    setRenamingId(project.id);
    setRenameDraft(project.title);
  };

  const commitRename = (id: string) => {
    const trimmed = renameDraft().trim();
    if (trimmed) props.onRename(id, trimmed);
    setRenamingId(undefined);
  };

  const confirmAndDelete = (project: ProjectRecord) => {
    const message = project.remote
      ? t("gitSync.confirmDeleteLocal", {
          title: project.title,
          fullName: `${project.remote.owner}/${project.remote.repo}`,
        })
      : t("projects.confirmDelete", { title: project.title });
    if (!confirm(message)) return;
    props.onDelete(project.id);
  };

  const startTemplateRename = (tpl: ProjectTemplate) => {
    setOpenTemplateMenuId(undefined);
    setRenamingTemplateId(tpl.id);
    setRenameTemplateDraft(resolveTemplateName(tpl, props.locale));
  };

  const commitTemplateRename = async (id: string) => {
    const trimmed = renameTemplateDraft().trim();
    setRenamingTemplateId(undefined);
    if (trimmed) await props.onRenameTemplate?.(id, trimmed);
  };

  const handleExportTemplate = (tpl: ProjectTemplate) => {
    setOpenTemplateMenuId(undefined);
    const { filename, content } = exportTemplateJson(tpl, props.locale);
    triggerDownload(filename, content, "application/json");
  };

  const handleDuplicate = async (tpl: ProjectTemplate) => {
    setOpenTemplateMenuId(undefined);
    await props.onDuplicateTemplate?.(tpl);
  };

  const handleDeleteTemplate = async (tpl: ProjectTemplate) => {
    setOpenTemplateMenuId(undefined);
    const name = resolveTemplateName(tpl, props.locale);
    if (!confirm(t("templates.confirmDelete", { name }))) return;
    await props.onDeleteTemplate?.(tpl.id);
    if (templateId() === tpl.id) setTemplateId("typst-paper");
  };

  const handleImportFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || !props.onImportTemplate) return;
    setImportError(undefined);
    let text: string;
    try {
      text = await file.text();
    } catch {
      setImportError(formatTemplateImportError("invalid-json"));
      return;
    }
    const result = await props.onImportTemplate(text);
    if (!result.ok) {
      setImportError(formatTemplateImportError(result.code, result.detail));
      return;
    }
    setTemplateId(result.template.id);
  };

  const engineLabel = (engine: ProjectRecord["engine"]) =>
    engine === "tex" ? t("projects.engine.tex") : t("projects.engine.typst");

  const renderTemplateRow = (tpl: ProjectTemplate) => {
    const name = () => resolveTemplateName(tpl, props.locale);
    const isMenuOpen = () => openTemplateMenuId() === tpl.id;
    const isRenaming = () => renamingTemplateId() === tpl.id;
    return (
      <div
        class={`projects-template-item${templateId() === tpl.id ? " is-selected" : ""}`}
        data-template-row={tpl.id}
      >
        <Show
          when={isRenaming()}
          fallback={
            <button
              type="button"
              role="radio"
              aria-checked={templateId() === tpl.id ? "true" : "false"}
              data-template={tpl.id}
              class={`projects-template-option${templateId() === tpl.id ? " is-selected" : ""}`}
              onClick={() => setTemplateId(tpl.id)}
            >
              <span class="projects-template-name">{name()}</span>
              <span class="projects-template-engine">
                <FormatIcon name={tpl.engine === "tex" ? "latex" : "typst"} />
                <span>{engineLabel(tpl.engine)}</span>
              </span>
            </button>
          }
        >
          <form
            class="projects-template-rename-form"
            onSubmit={(event) => {
              event.preventDefault();
              void commitTemplateRename(tpl.id);
            }}
          >
            <input
              type="text"
              class="projects-rename-input"
              aria-label={t("templates.renameInputAria")}
              value={renameTemplateDraft()}
              ref={(el) =>
                queueMicrotask(() => {
                  el.focus();
                  el.select();
                })
              }
              onInput={(event) => setRenameTemplateDraft(event.currentTarget.value)}
              onBlur={() => void commitTemplateRename(tpl.id)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setRenamingTemplateId(undefined);
                }
              }}
            />
          </form>
        </Show>

        <div class="projects-template-menu-wrap overflow-wrap">
          <button
            type="button"
            class="icon-button projects-template-menu-trigger"
            aria-label={t("templates.menuAria", { name: name() })}
            title={t("templates.menuAria", { name: name() })}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen() ? "true" : "false"}
            onClick={(event) => {
              event.stopPropagation();
              setOpenTemplateMenuId((prev) => (prev === tpl.id ? undefined : tpl.id));
            }}
          >
            <Icon name="ellipsis" />
          </button>
          <Show when={isMenuOpen()}>
            <div
              class="overflow-menu projects-context-menu"
              role="menu"
              aria-label={t("templates.menuAria", { name: name() })}
            >
              <Show when={!tpl.builtIn}>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => startTemplateRename(tpl)}
                >
                  <Icon name="pencil" />
                  <span class="overflow-label">{t("common.rename")}</span>
                </button>
              </Show>
              <button
                type="button"
                class="overflow-item"
                role="menuitem"
                onClick={() => void handleDuplicate(tpl)}
              >
                <Icon name="copy" />
                <span class="overflow-label">{t("common.duplicate")}</span>
              </button>
              <button
                type="button"
                class="overflow-item"
                role="menuitem"
                onClick={() => handleExportTemplate(tpl)}
              >
                <Icon name="download" />
                <span class="overflow-label">{t("templates.export")}</span>
              </button>
              <Show when={!tpl.builtIn}>
                <div class="overflow-divider" role="separator" />
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => void handleDeleteTemplate(tpl)}
                >
                  <Icon name="trash-2" />
                  <span class="overflow-label">{t("common.delete")}</span>
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </div>
    );
  };

  return (
    <div class="projects-view">
      <main class="projects-main">
        <header class="projects-header">
          <h1 class="projects-title">{t("projects.heading")}</h1>
          <div class="projects-header-actions">
            <Show when={props.onOpenGuide}>
              <button
                type="button"
                class="button theme-toggle projects-guide-button"
                onClick={() => props.onOpenGuide?.()}
              >
                <Icon name="help-circle" />
                <span>{t("guide.open")}</span>
              </button>
            </Show>
            <button type="button" class="button projects-new-button" onClick={openCreateDialog}>
              <Icon name="plus" />
              <span>{t("projects.new")}</span>
            </button>
          </div>
        </header>

        <Show
          when={props.projects.length > 0}
          fallback={<p class="projects-empty">{t("projects.empty")}</p>}
        >
          <ul class="projects-list" aria-label={t("projects.listAria")}>
            <For each={props.projects}>
              {(project) => (
                <li
                  class={`projects-row${project.id === props.activeProjectId ? " is-active" : ""}`}
                  data-project-id={project.id}
                >
                  <Show
                    when={renamingId() === project.id}
                    fallback={
                      <button
                        type="button"
                        class="projects-row-open"
                        aria-label={t("projects.openAria", { title: project.title })}
                        onClick={() => props.onOpen(project.id)}
                      >
                        <span class="projects-row-name">{project.title}</span>
                        <Show when={project.remote}>
                          {(rem) => (
                            <span
                              class="projects-row-remote"
                              aria-label={t("gitSync.linkedAria", {
                                fullName: `${rem().owner}/${rem().repo}`,
                              })}
                              title={t("gitSync.linkedAria", {
                                fullName: `${rem().owner}/${rem().repo}`,
                              })}
                            >
                              <Icon name="git-branch" />
                              <span class="git-mono">
                                {rem().rootPath
                                  ? `${rem().owner}/${rem().repo}/${rem().rootPath}`
                                  : `${rem().owner}/${rem().repo}`}
                              </span>
                            </span>
                          )}
                        </Show>
                        <span class="projects-row-engine">
                          <FormatIcon name={project.engine === "tex" ? "latex" : "typst"} />
                          <span>{engineLabel(project.engine)}</span>
                        </span>
                      </button>
                    }
                  >
                    <form
                      class="projects-rename-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        commitRename(project.id);
                      }}
                    >
                      <input
                        type="text"
                        class="projects-rename-input"
                        aria-label={t("projects.renameInputAria")}
                        value={renameDraft()}
                        onInput={(event) => setRenameDraft(event.currentTarget.value)}
                        onBlur={() => commitRename(project.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") setRenamingId(undefined);
                        }}
                      />
                    </form>
                  </Show>
                  <div class="projects-row-actions">
                    <button
                      type="button"
                      class="icon-button"
                      aria-label={t("projects.renameAria", { title: project.title })}
                      title={t("projects.renameTitle")}
                      onClick={() => startRename(project)}
                    >
                      <Icon name="pencil" />
                    </button>
                    <button
                      type="button"
                      class="icon-button"
                      aria-label={t("projects.deleteAria", { title: project.title })}
                      title={t("projects.deleteTitle")}
                      onClick={() => confirmAndDelete(project)}
                    >
                      <Icon name="trash-2" />
                    </button>
                    <div class="projects-row-menu-wrap overflow-wrap">
                      <button
                        type="button"
                        class="icon-button"
                        aria-label={t("projects.menuAria", { title: project.title })}
                        title={t("projects.menuAria", { title: project.title })}
                        aria-haspopup="menu"
                        aria-expanded={openProjectMenuId() === project.id ? "true" : "false"}
                        onClick={() =>
                          setOpenProjectMenuId((prev) =>
                            prev === project.id ? undefined : project.id,
                          )
                        }
                      >
                        <Icon name="ellipsis" />
                      </button>
                      <Show when={openProjectMenuId() === project.id}>
                        <div
                          class="overflow-menu projects-context-menu"
                          role="menu"
                          aria-label={t("projects.menuAria", { title: project.title })}
                        >
                          <button
                            type="button"
                            class="overflow-item"
                            role="menuitem"
                            onClick={() => {
                              setOpenProjectMenuId(undefined);
                              setSaveTarget(project);
                            }}
                          >
                            <Icon name="file-plus" />
                            <span class="overflow-label">{t("templates.saveAs")}</span>
                          </button>
                          <button
                            type="button"
                            class="overflow-item"
                            role="menuitem"
                            data-action="copy-mcp-config"
                            onClick={() => {
                              void handleCopyMcp(project);
                            }}
                          >
                            <Icon
                              name={
                                copiedProjectId() === project.id
                                  ? "circle-check"
                                  : copyFailedProjectId() === project.id
                                    ? "alert-triangle"
                                    : "copy"
                              }
                            />
                            <span class="overflow-label">
                              {copiedProjectId() === project.id
                                ? t("mcp.copied")
                                : copyFailedProjectId() === project.id
                                  ? t("mcp.copyFailed")
                                  : t("mcp.copyConfig")}
                            </span>
                          </button>
                        </div>
                      </Show>
                    </div>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={props.onGitHubConnect}>
          <section class="projects-github-section" aria-label={t("gitSync.heading")}>
            <div class="projects-github-head">
              <div class="projects-github-title-wrap">
                <Icon name="git-branch" />
                <h2 class="projects-github-heading">{t("gitSync.heading")}</h2>
                <Show when={props.githubSession}>
                  {(sess) => (
                    <span class="projects-github-user">
                      {t("gitSync.connectedAs", { login: sess().login })}
                    </span>
                  )}
                </Show>
              </div>
              <div class="projects-github-actions">
                <Show
                  when={props.githubSession}
                  fallback={
                    <button
                      type="button"
                      class="button theme-toggle projects-github-connect"
                      disabled={props.githubSessionLoading}
                      onClick={() => props.onGitHubConnect?.()}
                    >
                      {t("gitSync.connect")}
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="icon-button"
                    aria-label={t("gitSync.refreshRepos")}
                    title={t("gitSync.refreshRepos")}
                    disabled={props.githubReposLoading}
                    onClick={() => props.onGitHubRefreshRepos?.()}
                  >
                    <Icon name="refresh-cw" />
                  </button>
                  <button
                    type="button"
                    class="button theme-toggle projects-github-disconnect"
                    onClick={() => props.onGitHubDisconnect?.()}
                  >
                    {t("gitSync.disconnect")}
                  </button>
                </Show>
              </div>
            </div>

            <Show when={!props.githubSession && props.pendingDeepLink}>
              {(link) => (
                <p class="projects-github-empty" role="status">
                  {t("gitSync.deepLinkSignIn", { target: formatDeepLinkTarget(link()) })}
                </p>
              )}
            </Show>

            <Show when={props.githubHasAllReposSelection}>
              <p class="projects-github-warning" role="alert">
                <Icon name="alert-triangle" />
                <span>{t("gitSync.allReposWarning")}</span>
              </p>
            </Show>

            <Show when={props.githubReposError ?? props.githubSyncError}>
              {(err) => (
                <div class="projects-github-error" role="alert">
                  <p class="projects-field-error">{formatGitSyncError(err())}</p>
                  <Show
                    when={err().kind === "unauthenticated" || err().kind === "github_unauthorized"}
                  >
                    <button
                      type="button"
                      class="button theme-toggle"
                      onClick={() => props.onGitHubConnect?.()}
                    >
                      {t("gitSync.reconnect")}
                    </button>
                  </Show>
                </div>
              )}
            </Show>

            <Show when={props.githubSession}>
              <Show
                when={!props.githubReposLoading}
                fallback={<p class="projects-github-empty">{t("gitSync.reposLoading")}</p>}
              >
                <Show
                  when={(props.githubRepos?.length ?? 0) > 0}
                  fallback={
                    <div class="projects-github-empty">
                      <span>{t("gitSync.reposEmpty")}</span>
                      <Show when={props.githubSession?.installUrl}>
                        {(url) => (
                          <a
                            class="button theme-toggle projects-github-install"
                            href={url()}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Icon name="plus" />
                            <span>{t("gitSync.installApp")}</span>
                          </a>
                        )}
                      </Show>
                    </div>
                  }
                >
                  <ul class="projects-repo-list">
                    <For each={props.githubRepos ?? []}>
                      {(repo) => {
                        const listId = `repo-subdirs-${repo.id}`;
                        return (
                          <li class="projects-repo-row">
                            <span class="projects-repo-name git-mono">{repo.fullName}</span>
                            <input
                              type="text"
                              class="projects-repo-root-input git-mono"
                              list={listId}
                              aria-label={t("gitSync.rootPathInputAria", {
                                fullName: repo.fullName,
                              })}
                              placeholder={t("gitSync.rootPathPlaceholder")}
                              value={repoRootPaths()[repo.fullName] ?? ""}
                              disabled={props.githubOpeningRepoFullName !== undefined}
                              onFocus={() => loadSubdirs(repo)}
                              onInput={(event) =>
                                setRepoRootPath(repo.fullName, event.currentTarget.value)
                              }
                            />
                            <datalist id={listId}>
                              <For each={repoSubdirs()[repo.fullName] ?? []}>
                                {(dir) => <option value={dir} />}
                              </For>
                            </datalist>
                            <button
                              type="button"
                              class="button theme-toggle projects-repo-open-btn"
                              aria-label={t("gitSync.openRepoAria", { fullName: repo.fullName })}
                              disabled={props.githubOpeningRepoFullName !== undefined}
                              onClick={() =>
                                props.onGitHubOpenRepo?.(repo, repoRootPaths()[repo.fullName])
                              }
                            >
                              {props.githubOpeningRepoFullName === repo.fullName
                                ? t("gitSync.openingRepo")
                                : t("gitSync.openRepo")}
                            </button>
                          </li>
                        );
                      }}
                    </For>
                  </ul>
                  <Show when={props.githubSession?.installUrl}>
                    {(url) => (
                      <div class="projects-github-install-row">
                        <a
                          class="button theme-toggle projects-github-install"
                          href={url()}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Icon name="plus" />
                          <span>{t("gitSync.installApp")}</span>
                        </a>
                      </div>
                    )}
                  </Show>
                </Show>
              </Show>
            </Show>
          </section>
        </Show>
      </main>

      <dialog
        class="projects-dialog"
        ref={dialogRef}
        aria-labelledby="projects-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeCreateDialog();
        }}
        onClick={(event) => {
          if (event.target === dialogRef) closeCreateDialog();
        }}
      >
        <form class="projects-dialog-form" onSubmit={submitCreate}>
          <div class="projects-dialog-head">
            <h2 id="projects-dialog-title" class="projects-dialog-heading">
              {t("projects.dialogTitle")}
            </h2>
            <button
              type="button"
              class="icon-button"
              aria-label={t("common.close")}
              onClick={closeCreateDialog}
            >
              <Icon name="x" />
            </button>
          </div>

          <div class="projects-dialog-field">
            <label class="projects-field-label" for="project-title-input">
              {t("projects.titleLabel")}
            </label>
            <input
              id="project-title-input"
              name="title"
              type="text"
              class="projects-title-input"
              ref={titleInputRef}
              placeholder={t("projects.titlePlaceholder")}
              value={titleInput()}
              onInput={(event) => {
                setTitleInput(event.currentTarget.value);
                if (titleError()) setTitleError(undefined);
              }}
            />
            <Show when={titleError()}>
              <p class="projects-field-error" role="alert">
                {titleError()}
              </p>
            </Show>
          </div>

          <div class="projects-dialog-field">
            <div class="projects-template-header">
              <span class="projects-field-label">{t("projects.templateLabel")}</span>
              <button
                type="button"
                class="button theme-toggle projects-template-import-btn"
                aria-label={t("templates.importAria")}
                onClick={() => importInputRef?.click()}
              >
                <Icon name="upload" />
                <span>{t("templates.import")}</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,.eliss-template.json,application/json"
                class="projects-template-import-input"
                aria-label={t("templates.importAria")}
                hidden
                onChange={(event) => void handleImportFile(event)}
              />
            </div>

            <Show when={importError()}>
              <p class="projects-field-error projects-import-error" role="alert">
                {importError()}
              </p>
            </Show>

            <div
              class="projects-template-list"
              role="radiogroup"
              aria-label={t("projects.templateLabel")}
            >
              <span class="projects-template-group-label">{t("templates.builtIn")}</span>
              <For each={PROJECT_TEMPLATES}>{(tpl) => renderTemplateRow(tpl)}</For>

              <Show when={(props.userTemplates?.length ?? 0) > 0}>
                <div class="projects-template-divider" role="separator" />
                <span class="projects-template-group-label">{t("templates.custom")}</span>
                <For each={props.userTemplates ?? []}>{(tpl) => renderTemplateRow(tpl)}</For>
              </Show>
            </div>
          </div>

          <div class="projects-dialog-actions">
            <button type="button" class="button theme-toggle" onClick={closeCreateDialog}>
              {t("common.cancel")}
            </button>
            <button type="submit" class="button projects-dialog-submit">
              {t("projects.create")}
            </button>
          </div>
        </form>
      </dialog>

      <SaveTemplateDialog
        open={saveTarget() !== undefined}
        defaultName={saveTarget()?.title ?? ""}
        onSave={async (name) => {
          const target = saveTarget();
          if (!target || !props.onSaveAsTemplate) return false;
          return props.onSaveAsTemplate(target.id, name);
        }}
        onClose={() => setSaveTarget(undefined)}
      />
    </div>
  );
}
