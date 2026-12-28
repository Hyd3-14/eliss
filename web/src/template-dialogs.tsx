import { Show, createEffect, createSignal } from "solid-js";
import { Icon } from "./icons";
import { t, type MessageKey } from "./i18n";
import type { TemplateImportErrorCode } from "./templates";

const IMPORT_ERROR_KEYS: Record<TemplateImportErrorCode, MessageKey> = {
  "invalid-json": "templates.importError.invalid-json",
  "invalid-format": "templates.importError.invalid-format",
  "unsupported-version": "templates.importError.unsupported-version",
  "invalid-name": "templates.importError.invalid-name",
  "invalid-engine": "templates.importError.invalid-engine",
  "invalid-files": "templates.importError.invalid-files",
  "invalid-path": "templates.importError.invalid-path",
  "too-many-files": "templates.importError.too-many-files",
  "file-too-large": "templates.importError.file-too-large",
  "total-too-large": "templates.importError.total-too-large",
  "invalid-image": "templates.importError.invalid-image",
  "invalid-main-file": "templates.importError.invalid-main-file",
};

export function formatTemplateImportError(code: TemplateImportErrorCode, detail?: string): string {
  return t(IMPORT_ERROR_KEYS[code], detail ? { detail } : {});
}

export interface SaveTemplateDialogProps {
  open: boolean;
  defaultName: string;
  onSave: (name: string) => Promise<boolean> | boolean;
  onClose: () => void;
}

/**
 * 原稿をマイテンプレートとして保存する最小ダイアログ。
 * 入力は名前のみ。Escape・背景クリック・閉じるボタンで閉じる。
 */
export function SaveTemplateDialog(props: SaveTemplateDialogProps) {
  const [nameInput, setNameInput] = createSignal("");
  const [nameError, setNameError] = createSignal<string>();
  let dialogRef: HTMLDialogElement | undefined = undefined;
  let inputRef: HTMLInputElement | undefined = undefined;

  createEffect(
    () => props.open,
    (open) => {
      if (!dialogRef) return;
      if (open) {
        setNameInput(props.defaultName);
        setNameError(undefined);
        if (!dialogRef.open) dialogRef.showModal();
        queueMicrotask(() => {
          inputRef?.focus();
          inputRef?.select();
        });
      } else if (dialogRef.open) {
        dialogRef.close();
      }
    },
  );

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = nameInput().trim();
    if (trimmed === "") {
      setNameError(t("templates.error.emptyName"));
      inputRef?.focus();
      return;
    }
    setNameError(undefined);
    const saved = await props.onSave(trimmed);
    if (saved) props.onClose();
  };

  return (
    <dialog
      class="save-template-dialog"
      ref={dialogRef}
      aria-labelledby="save-template-dialog-title"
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
          <h2 id="save-template-dialog-title" class="projects-dialog-heading">
            {t("templates.saveDialogTitle")}
          </h2>
          <button
            type="button"
            class="icon-button"
            aria-label={t("common.close")}
            onClick={() => props.onClose()}
          >
            <Icon name="x" />
          </button>
        </div>

        <div class="projects-dialog-field">
          <label class="projects-field-label" for="save-template-name-input">
            {t("templates.nameLabel")}
          </label>
          <input
            id="save-template-name-input"
            name="templateName"
            type="text"
            class="projects-title-input"
            ref={inputRef}
            placeholder={t("templates.namePlaceholder")}
            value={nameInput()}
            onInput={(event) => {
              setNameInput(event.currentTarget.value);
              if (nameError()) setNameError(undefined);
            }}
          />
          <Show when={nameError()}>
            <p class="projects-field-error" role="alert">
              {nameError()}
            </p>
          </Show>
        </div>

        <div class="projects-dialog-actions">
          <button type="button" class="button theme-toggle" onClick={() => props.onClose()}>
            {t("common.cancel")}
          </button>
          <button type="submit" class="button save-template-submit">
            {t("common.save")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
