import { For, Show, createEffect, createSignal } from "solid-js";
import { FormatIcon, Icon } from "./icons";
import { t, type Locale } from "./i18n";
import { PROJECT_TEMPLATES, type ProjectRecord, type TemplateId } from "./projects";

interface ProjectsViewProps {
  projects: readonly ProjectRecord[];
  activeProjectId?: string;
  locale: Locale;
  onOpen: (id: string) => void;
  onCreate: (templateId: TemplateId, title: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}

export function ProjectsView(props: ProjectsViewProps) {
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [templateId, setTemplateId] = createSignal<TemplateId>("typst-paper");
  const [titleInput, setTitleInput] = createSignal("");
  const [titleError, setTitleError] = createSignal<string>();
  const [renamingId, setRenamingId] = createSignal<string>();
  const [renameDraft, setRenameDraft] = createSignal("");
  let dialogRef: HTMLDialogElement | undefined = undefined;
  let titleInputRef: HTMLInputElement | undefined = undefined;

  const openCreateDialog = () => {
    setTemplateId("typst-paper");
    setTitleInput("");
    setTitleError(undefined);
    setDialogOpen(true);
  };

  const closeCreateDialog = () => {
    setDialogOpen(false);
    setTitleError(undefined);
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

  const submitCreate = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = titleInput().trim();
    if (trimmed === "") {
      // 未入力でも作成できるようにするなら既定名へフォールバック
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
    if (!confirm(t("projects.confirmDelete", { title: project.title }))) return;
    props.onDelete(project.id);
  };

  const templateLabel = (id: TemplateId) =>
    ({
      "typst-paper": t("projects.template.typst"),
      "tex-paper": t("projects.template.tex"),
      "css-paper": t("projects.template.css"),
      "scis-paper": t("projects.template.scis"),
    })[id];

  const engineLabel = (engine: ProjectRecord["engine"]) =>
    engine === "tex" ? t("projects.engine.tex") : t("projects.engine.typst");

  return (
    <div class="projects-view">
      <main class="projects-main">
        <header class="projects-header">
          <h1 class="projects-title">{t("projects.heading")}</h1>
          <button type="button" class="button projects-new-button" onClick={openCreateDialog}>
            <Icon name="plus" />
            <span>{t("projects.new")}</span>
          </button>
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
                  </div>
                </li>
              )}
            </For>
          </ul>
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
            <span class="projects-field-label">{t("projects.templateLabel")}</span>
            <div
              class="projects-template-list"
              role="radiogroup"
              aria-label={t("projects.templateLabel")}
            >
              <For each={PROJECT_TEMPLATES}>
                {(tpl) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={templateId() === tpl.id ? "true" : "false"}
                    data-template={tpl.id}
                    class={`projects-template-option${templateId() === tpl.id ? " is-selected" : ""}`}
                    onClick={() => setTemplateId(tpl.id)}
                  >
                    <span class="projects-template-name">{templateLabel(tpl.id)}</span>
                    <span class="projects-template-engine">
                      <FormatIcon name={tpl.engine === "tex" ? "latex" : "typst"} />
                      <span>{engineLabel(tpl.engine)}</span>
                    </span>
                  </button>
                )}
              </For>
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
    </div>
  );
}
