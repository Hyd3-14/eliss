import { createSignal, For, onSettled, Show } from "solid-js";
import { locale, LOCALE_LABEL, LOCALES, t, type Locale, type MessageKey } from "./i18n";
import { Icon } from "./icons";
import {
  applyBuiltinProfile,
  BUILTIN_SETTING_PROFILES,
  createCustomProfile,
  DEFAULT_FONT_SIZE,
  deleteCustomProfile,
  exportProfilesJson,
  formatFontSizeLabel,
  LINE_HEIGHT_OPTIONS,
  loadCustomProfiles,
  matchesBuiltinProfile,
  MAX_CUSTOM_PROFILES,
  MAX_FONT_SIZE,
  MAX_PROFILE_IMPORT_BYTES,
  mergeCustomProfilesResult,
  MIN_FONT_SIZE,
  normalizeMaxPages,
  parseProfilesJson,
  stepFontSize,
  TAB_WIDTH_OPTIONS,
  trySaveCustomProfiles,
  upsertCustomProfileResult,
  type BuiltinProfileId,
  type CompileMode,
  type CustomSettingProfile,
  type EditorFont,
  type EditorLineWidth,
  type ProfileImportError,
  type Settings,
} from "./settings";
import type { Theme } from "./theme";

const THEMES: readonly Theme[] = ["light", "dark", "navy"];
const THEME_KEY: Record<Theme, MessageKey> = {
  light: "theme.light",
  dark: "theme.dark",
  navy: "theme.navy",
};
const FONT_OPTIONS: readonly { value: EditorFont; key: MessageKey }[] = [
  { value: "mono", key: "settings.font.mono" },
  { value: "mincho", key: "settings.font.mincho" },
  { value: "gothic", key: "settings.font.gothic" },
];
const WIDTH_OPTIONS: readonly { value: EditorLineWidth; label?: string; key?: MessageKey }[] = [
  { value: 40, label: "40" },
  { value: 48, label: "48" },
  { value: "none", key: "settings.lineWidth.none" },
];
const COMPILE_OPTIONS: readonly { value: CompileMode; key: MessageKey }[] = [
  { value: "auto", key: "settings.compileMode.auto" },
  { value: "manual", key: "settings.compileMode.manual" },
];
const PRESET_KEY: Record<BuiltinProfileId, MessageKey> = {
  writing: "settings.profile.writing",
  proofreading: "settings.profile.proofreading",
  presentation: "settings.profile.presentation",
};
const IMPORT_ERROR_KEY: Record<ProfileImportError, MessageKey> = {
  "invalid-json": "settings.profiles.importError.invalid-json",
  "invalid-format": "settings.profiles.importError.invalid-format",
  "unsupported-version": "settings.profiles.importError.unsupported-version",
  "invalid-profile": "settings.profiles.importError.invalid-profile",
  empty: "settings.profiles.importError.empty",
};

/** 設定モーダル（3 カテゴリ: 見た目・書体 / 執筆・操作 / レビュー・提出） */
export function SettingsDialog(props: {
  theme: Theme;
  settings: Settings;
  locale?: Locale;
  onThemeChange: (theme: Theme) => void;
  onLocaleChange?: (locale: Locale) => void;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}) {
  const activeLocale = () => props.locale ?? locale();
  const [profiles, setProfiles] = createSignal<CustomSettingProfile[]>(
    loadCustomProfiles(localStorage),
  );
  const [profileName, setProfileName] = createSignal("");
  const [profileFeedback, setProfileFeedback] = createSignal<{
    kind: "ok" | "error";
    text: string;
  }>();
  let dialog: HTMLDialogElement | undefined = undefined;
  let importInput: HTMLInputElement | undefined = undefined;
  onSettled(() => {
    dialog?.showModal?.();
  });

  const persistProfiles = (next: CustomSettingProfile[]): boolean => {
    const saved = trySaveCustomProfiles(localStorage, next);
    if (!saved.ok) {
      setProfileFeedback({
        kind: "error",
        text:
          saved.error === "limit-exceeded"
            ? t("settings.profiles.error.limitExceeded", { max: MAX_CUSTOM_PROFILES })
            : t("settings.profiles.error.storageFailed"),
      });
      return false;
    }
    setProfiles(next);
    return true;
  };

  const handleSaveProfile = () => {
    const created = createCustomProfile(profileName(), props.settings);
    if (!created) return;
    const upserted = upsertCustomProfileResult(profiles(), created);
    if (!upserted.ok) {
      setProfileFeedback({
        kind: "error",
        text: t("settings.profiles.error.limitExceeded", { max: MAX_CUSTOM_PROFILES }),
      });
      return;
    }
    if (persistProfiles(upserted.profiles)) {
      setProfileName("");
      setProfileFeedback(undefined);
    }
  };

  const handleDeleteProfile = (id: string) => {
    if (persistProfiles(deleteCustomProfile(profiles(), id))) {
      setProfileFeedback(undefined);
    }
  };

  const handleExportProfiles = () => {
    const json = exportProfilesJson(profiles());
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "eliss-profiles.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_PROFILE_IMPORT_BYTES) {
      setProfileFeedback({
        kind: "error",
        text: t("settings.profiles.importError.tooLarge"),
      });
      return;
    }
    const text = await file.text();
    const parsed = parseProfilesJson(text);
    if (!parsed.ok) {
      setProfileFeedback({ kind: "error", text: t(IMPORT_ERROR_KEY[parsed.error]) });
      return;
    }
    const merged = mergeCustomProfilesResult(profiles(), parsed.profiles);
    if (merged.appliedCount === 0) {
      setProfileFeedback({
        kind: "error",
        text: t("settings.profiles.error.limitExceeded", { max: MAX_CUSTOM_PROFILES }),
      });
      return;
    }
    if (!persistProfiles(merged.profiles)) return;
    if (merged.droppedCount > 0) {
      setProfileFeedback({
        kind: "error",
        text: t("settings.profiles.importPartial", {
          applied: merged.appliedCount,
          dropped: merged.droppedCount,
          max: MAX_CUSTOM_PROFILES,
        }),
      });
      return;
    }
    setProfileFeedback({
      kind: "ok",
      text: t("settings.profiles.importOk", { count: merged.appliedCount }),
    });
  };

  return (
    <dialog
      class="settings-dialog"
      aria-labelledby="settings-title"
      ref={dialog}
      onClose={() => props.onClose()}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div class="settings-head">
        <h2 id="settings-title">{t("settings.title")}</h2>
        <button
          type="button"
          class="icon-button"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={() => props.onClose()}
        >
          <Icon name="x" />
        </button>
      </div>

      <section class="settings-section" aria-labelledby="settings-cat-appearance">
        <h3 id="settings-cat-appearance">{t("settings.cat.appearance")}</h3>
        <div class="settings-row">
          <span class="settings-label">{t("settings.profiles.presets")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.profiles.presets")}>
            <For each={BUILTIN_SETTING_PROFILES}>
              {(preset) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-preset={preset.id}
                  aria-pressed={matchesBuiltinProfile(props.settings, preset) ? "true" : "false"}
                  onClick={() => props.onChange(applyBuiltinProfile(props.settings, preset.id))}
                >
                  {t(PRESET_KEY[preset.id])}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row settings-profiles-row">
          <span class="settings-label">{t("settings.profiles.custom")}</span>
          <div class="settings-profile-controls">
            <input
              type="text"
              class="settings-input settings-profile-input"
              data-profile-name=""
              value={profileName()}
              maxlength={60}
              placeholder={t("settings.profiles.namePlaceholder")}
              onInput={(event) => setProfileName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleSaveProfile();
                }
              }}
            />
            <button
              type="button"
              class="button settings-option"
              data-profile-save=""
              disabled={!profileName().trim()}
              onClick={handleSaveProfile}
            >
              {t("settings.profiles.save")}
            </button>
          </div>
        </div>

        <Show when={profiles().length > 0}>
          <ul class="settings-profile-list">
            <For each={profiles()}>
              {(item) => (
                <li class="settings-profile-item" data-profile-id={item.id}>
                  <span class="settings-profile-item-name">{item.name}</span>
                  <div class="settings-group">
                    <button
                      type="button"
                      class="button settings-option"
                      data-profile-apply={item.id}
                      onClick={() => props.onChange(item.settings)}
                    >
                      {t("settings.profiles.apply")}
                    </button>
                    <button
                      type="button"
                      class="button settings-option"
                      data-profile-delete={item.id}
                      onClick={() => handleDeleteProfile(item.id)}
                    >
                      {t("settings.profiles.delete")}
                    </button>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <div class="settings-row">
          <span class="settings-label">{t("settings.cat.profiles")}</span>
          <div class="settings-group">
            <button
              type="button"
              class="button settings-option"
              data-profile-export=""
              disabled={profiles().length === 0}
              onClick={handleExportProfiles}
            >
              {t("settings.profiles.export")}
            </button>
            <button
              type="button"
              class="button settings-option"
              data-profile-import=""
              onClick={() => importInput?.click()}
            >
              {t("settings.profiles.import")}
            </button>
            <input
              ref={importInput}
              type="file"
              accept=".json,application/json"
              hidden
              data-profile-import-input=""
              onChange={(event) => void handleImportFile(event)}
            />
          </div>
        </div>

        <Show when={profileFeedback()}>
          {(fb) => (
            <p
              class={
                fb().kind === "error"
                  ? "settings-profile-feedback is-error"
                  : "settings-profile-feedback"
              }
              role={fb().kind === "error" ? "alert" : "status"}
            >
              {fb().text}
            </p>
          )}
        </Show>

        <div class="settings-row">
          <span class="settings-label">{t("locale.label")}</span>
          <div class="settings-group" role="group" aria-label={t("locale.label")}>
            <For each={LOCALES}>
              {(loc) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-locale={loc}
                  aria-pressed={activeLocale() === loc ? "true" : "false"}
                  onClick={() => props.onLocaleChange?.(loc)}
                >
                  {LOCALE_LABEL[loc]}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("theme.label")}</span>
          <div class="settings-group" role="group" aria-label={t("theme.label")}>
            <For each={THEMES}>
              {(theme) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-theme={theme}
                  aria-pressed={props.theme === theme ? "true" : "false"}
                  onClick={() => props.onThemeChange(theme)}
                >
                  {t(THEME_KEY[theme])}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("settings.editorFont")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.editorFont")}>
            <For each={FONT_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-font={option.value}
                  aria-pressed={props.settings.editorFont === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ editorFont: option.value })}
                >
                  {t(option.key)}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("settings.fontSize")}</span>
          <div class="settings-range">
            <button
              type="button"
              class="button settings-option settings-zoom-btn"
              data-setting-zoom-out=""
              aria-label={t("settings.zoomOut")}
              disabled={props.settings.fontSize <= MIN_FONT_SIZE}
              onClick={() =>
                props.onChange({ fontSize: stepFontSize(props.settings.fontSize, -1) })
              }
            >
              −
            </button>
            <input
              type="range"
              aria-label={t("settings.fontSize")}
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step="1"
              value={props.settings.fontSize}
              onInput={(event) => props.onChange({ fontSize: Number(event.currentTarget.value) })}
            />
            <button
              type="button"
              class="button settings-option settings-zoom-btn"
              data-setting-zoom-in=""
              aria-label={t("settings.zoomIn")}
              disabled={props.settings.fontSize >= MAX_FONT_SIZE}
              onClick={() => props.onChange({ fontSize: stepFontSize(props.settings.fontSize, 1) })}
            >
              +
            </button>
            <button
              type="button"
              class="button settings-option"
              data-setting-zoom-reset=""
              disabled={props.settings.fontSize === DEFAULT_FONT_SIZE}
              onClick={() => props.onChange({ fontSize: DEFAULT_FONT_SIZE })}
            >
              {t("settings.zoomReset")}
            </button>
            <span class="settings-value">{formatFontSizeLabel(props.settings.fontSize)}</span>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("settings.lineHeight")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.lineHeight")}>
            <For each={LINE_HEIGHT_OPTIONS}>
              {(value) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-line-height={String(value)}
                  aria-pressed={props.settings.lineHeight === value ? "true" : "false"}
                  onClick={() => props.onChange({ lineHeight: value })}
                >
                  {value.toFixed(1)}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("settings.lineWidth")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.lineWidth")}>
            <For each={WIDTH_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-line-width={String(option.value)}
                  aria-pressed={props.settings.lineWidth === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ lineWidth: option.value })}
                >
                  {option.key ? t(option.key) : option.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>

      <section class="settings-section" aria-labelledby="settings-cat-editing">
        <h3 id="settings-cat-editing">{t("settings.cat.editing")}</h3>
        <div class="settings-row">
          <span class="settings-label">{t("settings.tabWidth")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.tabWidth")}>
            <For each={TAB_WIDTH_OPTIONS}>
              {(value) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-tab-width={String(value)}
                  aria-pressed={props.settings.tabWidth === value ? "true" : "false"}
                  onClick={() => props.onChange({ tabWidth: value })}
                >
                  {value}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">{t("settings.compileMode")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.compileMode")}>
            <For each={COMPILE_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-compile-mode={option.value}
                  aria-pressed={props.settings.compileMode === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ compileMode: option.value })}
                >
                  {t(option.key)}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>

      <section class="settings-section" aria-labelledby="settings-cat-review">
        <h3 id="settings-cat-review">{t("settings.cat.review")}</h3>
        <label class="settings-row">
          <span class="settings-label">{t("settings.author")}</span>
          <input
            type="text"
            class="settings-input"
            data-setting-author=""
            value={props.settings.author}
            placeholder="local"
            onInput={(event) => props.onChange({ author: event.currentTarget.value })}
          />
        </label>

        <label class="settings-row">
          <span class="settings-label">{t("settings.maxPages")}</span>
          <input
            type="number"
            min="1"
            inputmode="numeric"
            class="settings-input settings-number"
            data-setting-max-pages=""
            value={props.settings.maxPages ?? ""}
            onInput={(event) =>
              props.onChange({ maxPages: normalizeMaxPages(event.currentTarget.value) })
            }
          />
        </label>

        <div class="settings-row">
          <span class="settings-label">{t("settings.showInternalFiles")}</span>
          <div class="settings-group" role="group" aria-label={t("settings.showInternalFiles")}>
            <For
              each={
                [
                  { value: false, key: "settings.showInternalFiles.off" },
                  { value: true, key: "settings.showInternalFiles.on" },
                ] as const
              }
            >
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-internal-files={String(option.value)}
                  aria-pressed={
                    props.settings.showInternalFiles === option.value ? "true" : "false"
                  }
                  onClick={() => props.onChange({ showInternalFiles: option.value })}
                >
                  {t(option.key)}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>
    </dialog>
  );
}
