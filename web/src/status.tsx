import { Show } from "solid-js";
import type { Engine } from "./files";
import { t, type MessageKey } from "./i18n";
import { FormatIcon, Icon, type IconName } from "./icons";

export type CompileState = "waiting" | "running" | "success" | "error";

const ENGINE_LABEL: Record<Engine, string> = { typst: "Typst", tex: "LaTeX (retex)" };

const STATE_ICON: Record<CompileState, IconName> = {
  waiting: "clock",
  running: "loader-circle",
  success: "circle-check",
  error: "circle-x",
};

export type SaveState = "saved" | "saving" | "failed";

const SAVE: Record<SaveState, { icon: IconName; key: MessageKey }> = {
  saved: { icon: "circle-check", key: "save.saved" },
  saving: { icon: "loader-circle", key: "save.saving" },
  failed: { icon: "circle-x", key: "save.failed" },
};

// role="status" はコンパイル状態だけにする。保存のたびの読み上げは多すぎるため、失敗だけ知らせる
export function SaveStatus(props: { state: SaveState }) {
  return (
    <div
      class={`save-state save-${props.state}`}
      role={props.state === "failed" ? "alert" : undefined}
    >
      <Icon name={SAVE[props.state].icon} />
      <span class="save-label">{t(SAVE[props.state].key)}</span>
    </div>
  );
}

export function OpenCommentsButton(props: { count: number; onClick: () => void }) {
  return (
    <button type="button" class="button open-comments" onClick={() => props.onClick()}>
      <Icon name="message-square" />
      {t("header.openComments", { count: props.count })}
    </button>
  );
}

export function EngineBadge(props: { engine: Engine }) {
  return (
    <span class="engine-badge" data-engine={props.engine}>
      <FormatIcon name={props.engine === "tex" ? "latex" : "typst"} />
      <span>{ENGINE_LABEL[props.engine]}</span>
    </span>
  );
}

export function CompileStatus(props: {
  state: CompileState;
  text: string;
  detail?: string;
  onErrorClick?: () => void;
  /** 進捗の一覧を開閉できるときだけ渡す。エラーのときは診断への移動を優先する */
  progressToggle?: { open: boolean; onToggle: () => void };
}) {
  return (
    <>
      <Show
        when={props.state === "error" && props.onErrorClick}
        fallback={
          <div class={`status status-${props.state}`} role="status">
            <Show
              when={props.progressToggle}
              fallback={
                <>
                  <Icon name={STATE_ICON[props.state]} />
                  {props.text}
                </>
              }
            >
              {(toggle) => (
                <button
                  type="button"
                  class="status-toggle"
                  title={t("compile.progressToggle")}
                  aria-expanded={toggle().open ? "true" : "false"}
                  aria-controls="compile-progress-panel"
                  onClick={() => toggle().onToggle()}
                >
                  <Icon name={STATE_ICON[props.state]} />
                  {props.text}
                </button>
              )}
            </Show>
          </div>
        }
      >
        <button
          type="button"
          class={`status status-${props.state} status-button`}
          role="status"
          title={t("compile.errorJumpTitle")}
          onClick={() => props.onErrorClick?.()}
        >
          <Icon name={STATE_ICON[props.state]} />
          {props.text}
        </button>
      </Show>
      {/* 数十件続く取得の通知を読み上げさせないよう、role="status" の外に置く */}
      <Show when={props.detail !== undefined}>
        <div class="status-detail" aria-hidden="true">
          {props.detail}
        </div>
      </Show>
    </>
  );
}
