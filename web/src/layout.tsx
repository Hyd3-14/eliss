import { For } from "solid-js";
import { t, type MessageKey } from "./i18n";
import { Icon, type IconName } from "./icons";

/** 760px 以下の1カラムで表示する画面（#57）。CSS が `.app[data-tab]` で切り替える */
export type Tab = "files" | "edit" | "preview" | "comments";

export const MOBILE_QUERY = "(max-width: 760px)";

const TABS: ReadonlyArray<{ tab: Tab; key: MessageKey; icon: IconName }> = [
  { tab: "files", key: "tab.files", icon: "folder" },
  { tab: "edit", key: "tab.edit", icon: "pencil" },
  { tab: "preview", key: "tab.preview", icon: "eye" },
  { tab: "comments", key: "tab.comments", icon: "message-square" },
];

export function TabBar(props: { tab: Tab; onChange: (tab: Tab) => void }) {
  return (
    <nav class="tab-bar" aria-label={t("tab.group")}>
      <For each={TABS}>
        {(item) => (
          <button
            type="button"
            class="tab-button"
            aria-current={props.tab === item.tab ? "page" : undefined}
            onClick={() => props.onChange(item.tab)}
          >
            <Icon name={item.icon} />
            {t(item.key)}
          </button>
        )}
      </For>
    </nav>
  );
}

/**
 * デスクトップのペイン配置（#66）。表示モード・サイドバーの左右と開閉・ペイン幅を
 * 1つの値にまとめて localStorage へ保存する。
 */

export type ViewMode = "split" | "editor" | "preview";

/** 目的別モード（#109）。配置の既定値をまとめて切り替え、手直しはモードごとに覚える */
export type Purpose = "write" | "review" | "compare";

export interface Layout {
  purpose: Purpose;
  /** 表示していないモードの配置。初めて選ぶモードは `PURPOSES` の既定値になる */
  tweaks: Partial<Record<Purpose, Tweak>>;
  mode: ViewMode;
  /** true ならファイルツリーが右、レビューが左 */
  swapped: boolean;
  treeOpen: boolean;
  reviewOpen: boolean;
  /** px */
  treeWidth: number;
  /** px */
  reviewWidth: number;
  /** エディタとプレビューの合計に対するエディタの割合（%） */
  editorPercent: number;
}

/** 左右の入れ替えは利き側の好みなので、モードをまたいで共通にする */
export type Tweak = Omit<Layout, "purpose" | "tweaks" | "swapped">;

export const LAYOUT_STORAGE_KEY = "eliss-web:layout";

export const DEFAULT_LAYOUT: Layout = {
  purpose: "write",
  tweaks: {},
  mode: "split",
  swapped: false,
  treeOpen: false,
  reviewOpen: false,
  treeWidth: 180,
  reviewWidth: 300,
  editorPercent: 50,
};

export const LIMITS = {
  treeWidth: [120, 420],
  reviewWidth: [220, 560],
  editorPercent: [20, 80],
} as const;

const clamp = (value: number, [min, max]: readonly [number, number]) =>
  Math.min(max, Math.max(min, Math.round(value)));

const MODES: ReadonlyArray<{ mode: ViewMode; label: string; key: MessageKey }> = [
  { mode: "editor", label: "エディタのみ", key: "viewMode.editor" },
  { mode: "split", label: "分割", key: "viewMode.split" },
  { mode: "preview", label: "PDFのみ", key: "viewMode.preview" },
];

export const PURPOSES: ReadonlyArray<{
  purpose: Purpose;
  label: string;
  key: MessageKey;
  icon: IconName;
  preset: Pick<Layout, "mode" | "treeOpen" | "reviewOpen">;
}> = [
  {
    purpose: "write",
    label: "執筆",
    key: "purpose.write",
    icon: "pencil",
    preset: { mode: "split", treeOpen: false, reviewOpen: false },
  },
  {
    purpose: "review",
    label: "添削",
    key: "purpose.review",
    icon: "highlighter",
    preset: { mode: "preview", treeOpen: false, reviewOpen: true },
  },
  {
    purpose: "compare",
    label: "比較",
    key: "purpose.compare",
    icon: "columns-2",
    preset: { mode: "split", treeOpen: true, reviewOpen: true },
  },
];

/** 一度も選んでいないモードへは、幅は今のまま、表示と開閉だけを既定値にして移る */
export function switchPurpose(layout: Layout, next: Purpose): Layout {
  if (next === layout.purpose) return layout;
  const { purpose, tweaks, swapped: _swapped, ...current } = layout;
  return {
    ...layout,
    ...PURPOSES.find((p) => p.purpose === next)!.preset,
    ...tweaks[next],
    purpose: next,
    tweaks: { ...tweaks, [purpose]: current },
  };
}

type Saved = Partial<Record<keyof Layout, unknown>>;

function parseTweak(saved: Saved): Tweak {
  const bool = (key: "treeOpen" | "reviewOpen") => {
    const value = saved[key];
    return typeof value === "boolean" ? value : DEFAULT_LAYOUT[key];
  };
  const size = (key: keyof typeof LIMITS) => {
    const value = saved[key];
    return Number.isFinite(value) ? clamp(value as number, LIMITS[key]) : DEFAULT_LAYOUT[key];
  };
  return {
    mode: MODES.some((m) => m.mode === saved.mode) ? (saved.mode as ViewMode) : DEFAULT_LAYOUT.mode,
    treeOpen: bool("treeOpen"),
    reviewOpen: bool("reviewOpen"),
    treeWidth: size("treeWidth"),
    reviewWidth: size("reviewWidth"),
    editorPercent: size("editorPercent"),
  };
}

/** 保存値は手で壊されうるため、項目ごとに検証して既定値で補う */
export function loadLayout(storage: Storage): Layout {
  let saved: Saved = {};
  try {
    saved = JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    // 壊れた保存値は既定の配置にする
  }
  const tweaks: Layout["tweaks"] = {};
  for (const { purpose } of PURPOSES) {
    const tweak = (saved.tweaks as Partial<Record<Purpose, unknown>> | undefined)?.[purpose];
    if (tweak && typeof tweak === "object") tweaks[purpose] = parseTweak(tweak as Saved);
  }
  const isLegacy =
    saved.purpose === undefined &&
    (typeof saved.treeOpen === "boolean" ||
      typeof saved.reviewOpen === "boolean" ||
      typeof saved.swapped === "boolean" ||
      MODES.some((m) => m.mode === saved.mode));
  return {
    ...parseTweak(saved),
    purpose:
      PURPOSES.find((p) => p.purpose === saved.purpose)?.purpose ??
      (isLegacy ? "compare" : DEFAULT_LAYOUT.purpose),
    tweaks,
    swapped: saved.swapped === true,
  };
}

export function PurposeSwitch(props: { purpose: Purpose; onChange: (purpose: Purpose) => void }) {
  return (
    <div class="layout-switch" role="group" aria-label={t("purpose.group")}>
      <For each={PURPOSES}>
        {(item, index) => (
          <button
            type="button"
            class="button layout-option"
            data-purpose={item.purpose}
            aria-pressed={props.purpose === item.purpose ? "true" : "false"}
            aria-label={t(item.key)}
            title={`${t(item.key)} (Ctrl+Shift+${index() + 1})`}
            onClick={() => props.onChange(item.purpose)}
          >
            <Icon name={item.icon} />
            <span class="purpose-name">{t(item.key)}</span>
          </button>
        )}
      </For>
    </div>
  );
}

export function LayoutSwitch(props: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  return (
    <div class="layout-switch" role="group" aria-label={t("viewMode.group")}>
      <For each={MODES}>
        {(item) => (
          <button
            type="button"
            class="button layout-option"
            data-mode={item.mode}
            aria-pressed={props.mode === item.mode ? "true" : "false"}
            onClick={() => props.onChange(item.mode)}
          >
            {t(item.key)}
          </button>
        )}
      </For>
    </div>
  );
}

/** サイドバーの開閉ボタン。閉じたときはこのボタンだけが帯として残る */
export function SidebarToggle(props: {
  name: string;
  side: "left" | "right";
  open: boolean;
  onToggle: () => void;
}) {
  const label = () => t(props.open ? "sidebar.close" : "sidebar.open", { name: props.name });
  return (
    <button
      type="button"
      class="icon-button sidebar-toggle"
      aria-expanded={props.open ? "true" : "false"}
      aria-label={label()}
      title={label()}
      onClick={() => props.onToggle()}
    >
      <Icon name={`panel-${props.side}-${props.open ? "close" : "open"}`} />
    </button>
  );
}

const KEY_STEP_PX = 16;

/**
 * ペインの境界。ドラッグと左右キー（Home / End で最小・最大）で大きさを変える。
 */
export function ResizeHandle(props: {
  class: string;
  label: string;
  value: number;
  limits: readonly [number, number];
  /** 右へ動かしたときに値が増えるなら 1、減るなら -1 */
  direction: 1 | -1;
  /** 値1あたりの px。割合のように px 以外で持つ値に使う */
  pxPerUnit?: () => number;
  onChange: (value: number) => void;
}) {
  let start: { x: number; value: number; unit: number } | undefined;
  const unit = () => props.pxPerUnit?.() || 1;
  const change = (value: number) => props.onChange(clamp(value, props.limits));
  const end = (event: PointerEvent) => {
    start = undefined;
    (event.currentTarget as HTMLElement).classList.remove("dragging");
  };
  return (
    <div
      class={`resize-handle ${props.class}`}
      role="separator"
      tabindex={0}
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={props.value}
      aria-valuemin={props.limits[0]}
      aria-valuemax={props.limits[1]}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        start = { x: event.clientX, value: props.value, unit: unit() };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        event.currentTarget.classList.add("dragging");
      }}
      onPointerMove={(event) => {
        if (!start) return;
        change(start.value + (props.direction * (event.clientX - start.x)) / start.unit);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={(event) => {
        const step = Math.max(1, Math.round(KEY_STEP_PX / unit()));
        const next = {
          ArrowLeft: props.value - props.direction * step,
          ArrowRight: props.value + props.direction * step,
          Home: props.limits[0],
          End: props.limits[1],
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        change(next);
      }}
    />
  );
}
