import { For, onSettled } from "solid-js";
import { Icon } from "./icons";
import {
  COMPILE_MODE_OPTIONS,
  EDITOR_FONT_OPTIONS,
  LINE_HEIGHT_OPTIONS,
  LINE_WIDTH_OPTIONS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeMaxPages,
  TAB_WIDTH_OPTIONS,
  type Settings,
} from "./settings";
import { THEME_LABEL, type Theme } from "./theme";

const THEMES: readonly Theme[] = ["light", "dark", "navy"];

/** 設定モーダル（3 カテゴリ: 見た目・書体 / 執筆・操作 / レビュー・提出） */
export function SettingsDialog(props: {
  theme: Theme;
  settings: Settings;
  onThemeChange: (theme: Theme) => void;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}) {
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
        <h2 id="settings-title">設定</h2>
        <button
          type="button"
          class="icon-button"
          aria-label="閉じる"
          title="閉じる"
          onClick={() => props.onClose()}
        >
          <Icon name="x" />
        </button>
      </div>

      <section class="settings-section" aria-labelledby="settings-cat-appearance">
        <h3 id="settings-cat-appearance">見た目・書体</h3>
        <div class="settings-row">
          <span class="settings-label">テーマ</span>
          <div class="settings-group" role="group" aria-label="テーマ">
            <For each={THEMES}>
              {(theme) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-theme={theme}
                  aria-pressed={props.theme === theme ? "true" : "false"}
                  onClick={() => props.onThemeChange(theme)}
                >
                  {THEME_LABEL[theme]}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="settings-row">
          <span class="settings-label">エディタ書体</span>
          <div class="settings-group" role="group" aria-label="エディタ書体">
            <For each={EDITOR_FONT_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-font={option.value}
                  aria-pressed={props.settings.editorFont === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ editorFont: option.value })}
                >
                  {option.label}
                </button>
              )}
            </For>
          </div>
        </div>

        <label class="settings-row">
          <span class="settings-label">文字サイズ</span>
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
          <span class="settings-label">行間</span>
          <div class="settings-group" role="group" aria-label="行間">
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
          <span class="settings-label">1 行文字数</span>
          <div class="settings-group" role="group" aria-label="1 行文字数">
            <For each={LINE_WIDTH_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-line-width={String(option.value)}
                  aria-pressed={props.settings.lineWidth === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ lineWidth: option.value })}
                >
                  {option.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>

      <section class="settings-section" aria-labelledby="settings-cat-editing">
        <h3 id="settings-cat-editing">執筆・操作</h3>
        <div class="settings-row">
          <span class="settings-label">タブ幅</span>
          <div class="settings-group" role="group" aria-label="タブ幅">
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
          <span class="settings-label">自動コンパイル</span>
          <div class="settings-group" role="group" aria-label="自動コンパイル">
            <For each={COMPILE_MODE_OPTIONS}>
              {(option) => (
                <button
                  type="button"
                  class="button settings-option"
                  data-setting-compile-mode={option.value}
                  aria-pressed={props.settings.compileMode === option.value ? "true" : "false"}
                  onClick={() => props.onChange({ compileMode: option.value })}
                >
                  {option.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </section>

      <section class="settings-section" aria-labelledby="settings-cat-review">
        <h3 id="settings-cat-review">レビュー・提出</h3>
        <label class="settings-row">
          <span class="settings-label">コメント著者名</span>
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
          <span class="settings-label">上限ページ数</span>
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
      </section>
    </dialog>
  );
}
