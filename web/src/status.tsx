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

export function EngineBadge(props: { engine: Engine }) {
  return (
    <span class="engine-badge" data-engine={props.engine}>
      {ENGINE_LABEL[props.engine]}
    </span>
  );
}

export function CompileStatus(props: { state: CompileState; text: string; detail?: string }) {
  return (
    <>
      <div class={`status status-${props.state}`} role="status">
        <Icon name={STATE_ICON[props.state]} />
        {props.text}
      </div>
      {/* 数十件続く取得の通知を読み上げさせないよう、role="status" の外に置く */}
      <Show when={props.detail !== undefined}>
        <div class="status-detail" aria-hidden="true">
          {props.detail}
        </div>
      </Show>
    </>
  );
}
