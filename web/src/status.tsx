import { Show } from "solid-js";
import type { Engine } from "./files";
import { Icon, type IconName } from "./icons";

export type CompileState = "waiting" | "running" | "success" | "error";

const ENGINE_LABEL: Record<Engine, string> = { typst: "Typst", tex: "LaTeX (retex)" };

const STATE_ICON: Record<CompileState, IconName> = {
  waiting: "clock",
  running: "loader-circle",
  success: "circle-check",
  error: "circle-x",
};

export type SaveState = "saved" | "saving" | "failed";

const SAVE: Record<SaveState, { icon: IconName; label: string }> = {
  saved: { icon: "circle-check", label: "保存済み" },
  saving: { icon: "loader-circle", label: "保存中…" },
  failed: { icon: "circle-x", label: "保存失敗" },
};

// role="status" はコンパイル状態だけにする。保存のたびの読み上げは多すぎるため、失敗だけ知らせる
export function SaveStatus(props: { state: SaveState }) {
  return (
    <div
      class={`save-state save-${props.state}`}
      role={props.state === "failed" ? "alert" : undefined}
    >
      <Icon name={SAVE[props.state].icon} />
      <span class="save-label">{SAVE[props.state].label}</span>
    </div>
  );
}

export function OpenCommentsButton(props: { count: number; onClick: () => void }) {
  return (
    <button type="button" class="button open-comments" onClick={() => props.onClick()}>
      <Icon name="message-square" />
      未対応 {props.count}件
    </button>
  );
}

export function EngineBadge(props: { engine: Engine }) {
  return (
    <span class="engine-badge" data-engine={props.engine}>
      {ENGINE_LABEL[props.engine]}
    </span>
  );
}

export function CompileStatus(props: {
  state: CompileState;
  text: string;
  detail?: string;
  onErrorClick?: () => void;
}) {
  return (
    <>
      <Show
        when={props.state === "error" && props.onErrorClick}
        fallback={
          <div class={`status status-${props.state}`} role="status">
            <Icon name={STATE_ICON[props.state]} />
            {props.text}
          </div>
        }
      >
        <button
          type="button"
          class={`status status-${props.state} status-button`}
          role="status"
          title="最初の診断エラーへ移動"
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
