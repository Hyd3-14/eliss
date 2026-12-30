import { createSignal, flush, For, onSettled, Show } from "solid-js";
import { CompileProgress } from "./compile-progress";
import { buildMcpConfigSnippet } from "./github-remote";
import { Icon } from "./icons";
import { t, type MessageKey } from "./i18n";
import { PurposeSwitch, type Layout, type Purpose, type ViewMode } from "./layout";
import {
  CompileStatus,
  EngineBadge,
  OpenCommentsButton,
  SaveStatus,
  type CompileState,
  type SaveState,
} from "./status";
import type { Engine, Entry } from "./files";
import type { TexProgress } from "./tex";
import { nextTheme, THEME_ICON, type Theme } from "./theme";

export const THEME_KEY: Record<Theme, MessageKey> = {
  light: "theme.light",
  dark: "theme.dark",
  navy: "theme.navy",
};

const VIEW_MODES: ReadonlyArray<{ mode: ViewMode; key: MessageKey }> = [
  { mode: "editor", key: "viewMode.editor" },
  { mode: "split", key: "viewMode.split" },
  { mode: "preview", key: "viewMode.preview" },
];

function progressDetail(progress: TexProgress): string {
  if (progress.stage === "download") return progress.file?.split("/").pop() ?? "";
  if (progress.note) return progress.note;
  return [
    progress.pass && t("compile.progressPass", { pass: progress.pass }),
    progress.pages && t("compile.progressPages", { pages: progress.pages }),
    progress.file,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface AppHeaderProps {
  layout: Layout;
  treeSide: "left" | "right";
  targets: string[];
  paths: string[];
  entry: Entry;
  engine: Engine;
  saveState: SaveState;
  compileState: CompileState;
  statusText: string;
  progress: TexProgress | undefined;
  compileMode: "auto" | "manual";
  openCount: number;
  theme: Theme;
  pdfUrl: string | undefined;
  pdfName: string;
  downloadLinkRef: (element: HTMLAnchorElement) => void;
  onOpenProjects: () => void;
  onToggleTree: () => void;
  onSelectEntry: (entry: Entry) => void;
  onChangePurpose: (purpose: Purpose) => void;
  onErrorClick: () => void;
  onManualCompile: () => void;
  onShowReview: () => void;
  onOpenPalette: () => void;
  onOpenGuide?: () => void;
  onOpenSettings: () => void;
  onLayoutChange: (patch: Partial<Layout>) => void;
  onSearchAll: () => void;
  onPreflight: () => void;
  onSaveAsTemplate: () => void;
  onToggleTheme: () => void;
  hasRemote?: boolean;
  repoName?: string;
  remoteDirtyCount?: number;
  onOpenCheckpoint?: () => void;
  onOpenPromote?: () => void;
}

export function AppHeader(props: AppHeaderProps) {
  const [overflowOpen, setOverflowOpen] = createSignal(false);
  const [mcpCopyState, setMcpCopyState] = createSignal<"idle" | "copied" | "failed">("idle");
  let mcpTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  const copyMcpConfig = async () => {
    const snippet = buildMcpConfigSnippet(props.repoName);
    try {
      await navigator.clipboard.writeText(snippet);
      setMcpCopyState("copied");
    } catch {
      setMcpCopyState("failed");
    }
    if (mcpTimer !== undefined) clearTimeout(mcpTimer);
    mcpTimer = setTimeout(() => setMcpCopyState("idle"), 2000);
  };
  // 手で開いた一覧は次の実行でも開いたまま。閉じた指定は、その実行の間だけ自動で開くのを止める
  const [panelChoice, setPanelChoice] = createSignal<{ open: boolean; run: number }>();
  // エラーのときは状態表示が診断への移動になり、閉じる操作がなくなるのでパネルも出さない
  const panelProgress = () =>
    props.pdfUrl === undefined || props.compileState === "error" ? undefined : props.progress;
  const panelState = (): "click" | "auto" | undefined => {
    const progress = panelProgress();
    if (!progress) return undefined;
    const choice = panelChoice();
    if (choice?.open) return "click";
    // 編集のたびには開かず、パッケージを取得する実行だけ開く
    const auto = progress.endedAt === undefined && progress.packages.length > 0;
    return auto && choice?.run !== progress.startedAt ? "auto" : undefined;
  };
  const setPanelOpen = (open: boolean) =>
    setPanelChoice({ open, run: props.progress?.startedAt ?? 0 });
  let statusContainer: HTMLDivElement | undefined = undefined;
  let overflowContainer: HTMLDivElement | undefined = undefined;
  let overflowButton: HTMLButtonElement | undefined = undefined;
  const closeOverflow = (restoreFocus = false) => {
    if (!overflowOpen()) return;
    setOverflowOpen(false);
    if (restoreFocus) {
      flush();
      overflowButton?.focus();
    }
  };
  onSettled(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (panelState() && !statusContainer?.contains(event.target as Node)) setPanelOpen(false);
      if (!overflowOpen()) return;
      if (overflowContainer && !overflowContainer.contains(event.target as Node)) {
        closeOverflow(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && overflowOpen()) {
        event.preventDefault();
        closeOverflow(true);
      } else if (event.key === "Escape" && panelState()) {
        // 他の場所（ダイアログや入力欄）の Escape は奪わない
        const inside = statusContainer?.contains(document.activeElement);
        setPanelOpen(false);
        if (!inside) return;
        event.preventDefault();
        statusContainer?.querySelector<HTMLElement>(".status-toggle")?.focus();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  return (
    <header class="app-header">
      <div class="header-group header-brand">
        <button
          type="button"
          class="app-title header-projects-link"
          aria-label={t("header.projectsAria")}
          title={t("header.projectsAria")}
          onClick={props.onOpenProjects}
        >
          <img
            class="app-logo"
            src="/favicon.svg"
            alt=""
            width="22"
            height="22"
            aria-hidden="true"
          />
          <span>Eliss</span>
        </button>
        <button
          type="button"
          class="icon-button header-tree-toggle"
          aria-label={t("header.toggleTree")}
          aria-pressed={props.layout.treeOpen ? "true" : "false"}
          title={props.layout.treeOpen ? t("header.closeTree") : t("header.openTree")}
          onClick={props.onToggleTree}
        >
          <Icon name={`panel-${props.treeSide}-${props.layout.treeOpen ? "close" : "open"}`} />
        </button>
        <select
          class="entry-select"
          aria-label={t("header.compileTarget")}
          title={t("header.compileTarget")}
          onChange={(event) => props.onSelectEntry(event.currentTarget.value)}
        >
          <For each={props.targets}>
            {(path) => (
              <option value={path} selected={path === props.entry}>
                {props.paths.includes(path) ? path : t("header.newEntryOption", { path })}
              </option>
            )}
          </For>
        </select>
        <EngineBadge engine={props.engine} />
      </div>

      <div class="header-group header-modes">
        <PurposeSwitch purpose={props.layout.purpose} onChange={props.onChangePurpose} />
      </div>

      <div class="header-group header-status" ref={statusContainer}>
        <SaveStatus state={props.saveState} />
        <CompileStatus
          state={props.compileState}
          text={props.statusText}
          detail={
            props.progress && props.progress.endedAt === undefined
              ? progressDetail(props.progress)
              : undefined
          }
          onErrorClick={props.onErrorClick}
          progressToggle={
            panelProgress() && {
              open: panelState() !== undefined,
              onToggle: () => setPanelOpen(panelState() === undefined),
            }
          }
        />
        <Show when={panelProgress()}>
          {(progress) => (
            <div id="compile-progress-panel" class="progress-panel" data-open={panelState()}>
              <CompileProgress progress={progress()} title={props.statusText} />
            </div>
          )}
        </Show>
        <Show when={props.compileMode === "manual"}>
          <button
            type="button"
            class="icon-button compile-run"
            aria-label={t("header.manualCompileButton")}
            title={t("header.manualCompileTitle")}
            onClick={props.onManualCompile}
          >
            <Icon name="play" />
          </button>
        </Show>
        <Show when={props.hasRemote && props.onOpenCheckpoint}>
          <button
            type="button"
            class="button theme-toggle header-checkpoint-btn"
            aria-label={
              (props.remoteDirtyCount ?? 0) > 0
                ? t("gitSync.checkpointWithCount", { count: props.remoteDirtyCount ?? 0 })
                : t("gitSync.checkpoint")
            }
            title={t("gitSync.checkpoint")}
            onClick={() => props.onOpenCheckpoint?.()}
          >
            <Icon name="git-branch" />
            <span>
              {(props.remoteDirtyCount ?? 0) > 0
                ? t("gitSync.checkpointWithCount", { count: props.remoteDirtyCount ?? 0 })
                : t("gitSync.checkpoint")}
            </span>
          </button>
        </Show>
        <OpenCommentsButton count={props.openCount} onClick={props.onShowReview} />
      </div>

      <div class="header-group header-tools">
        <button
          type="button"
          class="icon-button palette-open"
          aria-label={t("header.palette")}
          title={t("header.paletteTitle")}
          onClick={props.onOpenPalette}
        >
          <Icon name="command" />
        </button>
        <Show when={props.onOpenGuide}>
          <button
            type="button"
            class="icon-button guide-open"
            aria-label={t("guide.open")}
            title={t("guide.open")}
            onClick={() => props.onOpenGuide?.()}
          >
            <Icon name="help-circle" />
          </button>
        </Show>
        <button
          type="button"
          class="icon-button settings-open"
          aria-label={t("header.settings")}
          title={t("header.settingsTitle")}
          onClick={props.onOpenSettings}
        >
          <Icon name="settings" />
        </button>
        <div class="overflow-wrap" ref={overflowContainer}>
          <button
            type="button"
            class="icon-button overflow-open"
            ref={overflowButton}
            aria-label={t("header.overflow")}
            title={t("header.overflow")}
            aria-haspopup="menu"
            aria-expanded={overflowOpen() ? "true" : "false"}
            onClick={() => setOverflowOpen((prev) => !prev)}
          >
            <Icon name="ellipsis" />
          </button>
          <Show when={overflowOpen()}>
            <div class="overflow-menu" role="menu" aria-label={t("header.overflow")}>
              <div class="overflow-section" role="group" aria-label={t("viewMode.group")}>
                <For each={VIEW_MODES}>
                  {(item) => (
                    <button
                      type="button"
                      class="overflow-item"
                      role="menuitemradio"
                      data-mode={item.mode}
                      aria-checked={props.layout.mode === item.mode ? "true" : "false"}
                      onClick={() => {
                        props.onLayoutChange({ mode: item.mode });
                        closeOverflow(true);
                      }}
                    >
                      <span class="overflow-check" aria-hidden="true">
                        {props.layout.mode === item.mode ? "✓" : ""}
                      </span>
                      <span class="overflow-label">{t(item.key)}</span>
                    </button>
                  )}
                </For>
              </div>
              <div class="overflow-divider" role="separator" />
              <div class="overflow-section">
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => {
                    closeOverflow(false);
                    props.onSearchAll();
                  }}
                >
                  <Icon name="search" />
                  <span class="overflow-label">{t("header.searchAll")}</span>
                  <kbd>Ctrl+Shift+F</kbd>
                </button>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => {
                    closeOverflow(false);
                    props.onManualCompile();
                  }}
                >
                  <Icon name="play" />
                  <span class="overflow-label">{t("header.manualCompile")}</span>
                  <kbd>Ctrl+S</kbd>
                </button>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => {
                    closeOverflow(false);
                    props.onPreflight();
                  }}
                >
                  <Icon name="list-checks" />
                  <span class="overflow-label">{t("header.preflight")}</span>
                </button>
                <Show when={props.hasRemote && props.onOpenCheckpoint}>
                  <button
                    type="button"
                    class="overflow-item"
                    role="menuitem"
                    onClick={() => {
                      closeOverflow(false);
                      props.onOpenCheckpoint?.();
                    }}
                  >
                    <Icon name="git-branch" />
                    <span class="overflow-label">
                      {(props.remoteDirtyCount ?? 0) > 0
                        ? t("gitSync.checkpointWithCount", { count: props.remoteDirtyCount ?? 0 })
                        : t("gitSync.checkpoint")}
                    </span>
                  </button>
                </Show>
                <Show when={!props.hasRemote && props.onOpenPromote}>
                  <button
                    type="button"
                    class="overflow-item"
                    role="menuitem"
                    onClick={() => {
                      closeOverflow(false);
                      props.onOpenPromote?.();
                    }}
                  >
                    <Icon name="git-branch" />
                    <span class="overflow-label">{t("gitSync.promoteMenu")}</span>
                  </button>
                </Show>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  data-action="copy-mcp-config"
                  onClick={() => {
                    void copyMcpConfig();
                  }}
                >
                  <Icon
                    name={
                      mcpCopyState() === "copied"
                        ? "circle-check"
                        : mcpCopyState() === "failed"
                          ? "alert-triangle"
                          : "copy"
                    }
                  />
                  <span class="overflow-label">
                    {mcpCopyState() === "copied"
                      ? t("mcp.copied")
                      : mcpCopyState() === "failed"
                        ? t("mcp.copyFailed")
                        : t("mcp.copyConfig")}
                  </span>
                </button>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => {
                    closeOverflow(false);
                    props.onSaveAsTemplate();
                  }}
                >
                  <Icon name="file-plus" />
                  <span class="overflow-label">{t("templates.saveAs")}</span>
                </button>
                <button
                  type="button"
                  class="overflow-item"
                  role="menuitem"
                  onClick={() => {
                    props.onLayoutChange({ swapped: !props.layout.swapped });
                    closeOverflow(true);
                  }}
                >
                  <Icon name="arrow-left-right" />
                  <span class="overflow-label">{t("header.swapSidebars")}</span>
                </button>
              </div>
              <div class="overflow-divider" role="separator" />
              <div class="overflow-section">
                <button
                  type="button"
                  class="overflow-item theme-toggle"
                  role="menuitem"
                  aria-label={t("theme.ariaLabel", {
                    current: t(THEME_KEY[props.theme]),
                    next: t(THEME_KEY[nextTheme(props.theme)]),
                  })}
                  onClick={props.onToggleTheme}
                >
                  <Icon name={THEME_ICON[props.theme]} />
                  <span class="overflow-label theme-name">{t(THEME_KEY[props.theme])}</span>
                </button>
                <a
                  class="overflow-item overflow-download"
                  role="menuitem"
                  href={props.pdfUrl}
                  download={props.pdfName}
                  aria-disabled={props.pdfUrl === undefined ? "true" : "false"}
                  onClick={(event) => {
                    if (props.pdfUrl === undefined) {
                      event.preventDefault();
                      return;
                    }
                    closeOverflow(false);
                  }}
                >
                  <Icon name="download" />
                  <span class="overflow-label">{t("header.savePdf")}</span>
                </a>
              </div>
            </div>
          </Show>
        </div>
        <a
          ref={props.downloadLinkRef}
          href={props.pdfUrl}
          download={props.pdfName}
          hidden
          aria-hidden="true"
          tabindex={-1}
        />
      </div>
    </header>
  );
}
