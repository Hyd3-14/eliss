import { For, onSettled } from "solid-js";
import { locale, LOCALE_LABEL, LOCALES, t, type Locale, type MessageKey } from "./i18n";
import { Icon } from "./icons";
import {
  LINE_HEIGHT_OPTIONS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeMaxPages,
  TAB_WIDTH_OPTIONS,
  type CompileMode,
  type EditorFont,
  type EditorLineWidth,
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
  let dialog: HTMLDialogElement | undefined = undefined;
  onSettled(() => {
    dialog?.showModal?.();
  });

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

        <label class="settings-row">
          <span class="settings-label">{t("settings.fontSize")}</span>
          <div class="settings-range">
            <input
              type="range"
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step="1"
              value={props.settings.fontSize}
              onInput={(event) => props.onChange({ fontSize: Number(event.currentTarget.value) })}
            />
            <span class="settings-value">{props.settings.fontSize}px</span>
          </div>
        </label>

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
