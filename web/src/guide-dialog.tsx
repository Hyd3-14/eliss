import { createSignal, For, onSettled, Show } from "solid-js";
import { buildMcpConfigSnippet } from "./github-remote";
import { t, type MessageKey } from "./i18n";
import { Icon } from "./icons";

export type GuideTab = "quickstart" | "github" | "ai";

const TABS: readonly { id: GuideTab; key: MessageKey }[] = [
  { id: "quickstart", key: "guide.tab.quickstart" },
  { id: "github", key: "guide.tab.github" },
  { id: "ai", key: "guide.tab.ai" },
];

const QUICKSTART_STEPS: readonly { title: MessageKey; body: MessageKey }[] = [
  { title: "guide.quickstart.step1.title", body: "guide.quickstart.step1.body" },
  { title: "guide.quickstart.step2.title", body: "guide.quickstart.step2.body" },
  { title: "guide.quickstart.step3.title", body: "guide.quickstart.step3.body" },
];

const GITHUB_STEPS: readonly { title: MessageKey; body: MessageKey }[] = [
  { title: "guide.github.step1.title", body: "guide.github.step1.body" },
  { title: "guide.github.step2.title", body: "guide.github.step2.body" },
  { title: "guide.github.step3.title", body: "guide.github.step3.body" },
  { title: "guide.github.step4.title", body: "guide.github.step4.body" },
];

export interface GuideDialogProps {
  repoName?: string;
  rootPath?: string;
  initialTab?: GuideTab;
  onClose: () => void;
}

/** アプリ内ガイドモーダル（3 タブ: はじめかた / GitHub 連携 / AI 連携） */
export function GuideDialog(props: GuideDialogProps) {
  const [activeTab, setActiveTab] = createSignal<GuideTab>(props.initialTab ?? "quickstart");
  const [skillCopyState, setSkillCopyState] = createSignal<"idle" | "copied" | "failed">("idle");
  const [mcpCopyState, setMcpCopyState] = createSignal<"idle" | "copied" | "failed">("idle");
  let dialog: HTMLDialogElement | undefined = undefined;
  let skillTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  let mcpTimer: ReturnType<typeof setTimeout> | undefined = undefined;

  const mcpSnippet = () => buildMcpConfigSnippet(props.repoName, props.rootPath);

  const copyText = async (
    text: string,
    setState: (state: "idle" | "copied" | "failed") => void,
    kind: "skill" | "mcp",
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    const timer = kind === "skill" ? skillTimer : mcpTimer;
    if (timer !== undefined) clearTimeout(timer);
    const nextTimer = setTimeout(() => setState("idle"), 2000);
    if (kind === "skill") skillTimer = nextTimer;
    else mcpTimer = nextTimer;
  };

  const handleTabKeyDown = (event: KeyboardEvent, index: number) => {
    let nextIndex = -1;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = TABS[nextIndex]!;
    setActiveTab(next.id);
    const el = dialog?.querySelector<HTMLButtonElement>(`[data-guide-tab="${next.id}"]`);
    el?.focus();
  };

  onSettled(() => {
    dialog?.showModal?.();
    return () => {
      if (skillTimer !== undefined) clearTimeout(skillTimer);
      if (mcpTimer !== undefined) clearTimeout(mcpTimer);
    };
  });

  return (
    <dialog
      class="settings-dialog guide-dialog"
      aria-labelledby="guide-title"
      ref={dialog}
      onClose={() => props.onClose()}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div class="settings-head">
        <h2 id="guide-title">{t("guide.title")}</h2>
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

      <div class="guide-tabs" role="tablist" aria-label={t("guide.title")}>
        <For each={TABS}>
          {(tab, index) => (
            <button
              type="button"
              id={`guide-tab-${tab.id}`}
              role="tab"
              class="guide-tab"
              data-guide-tab={tab.id}
              aria-selected={activeTab() === tab.id ? "true" : "false"}
              aria-controls={`guide-panel-${tab.id}`}
              tabIndex={activeTab() === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index())}
            >
              {t(tab.key)}
            </button>
          )}
        </For>
      </div>

      <div
        id="guide-panel-quickstart"
        class="guide-panel"
        role="tabpanel"
        aria-labelledby="guide-tab-quickstart"
        hidden={activeTab() !== "quickstart"}
      >
        <Show when={activeTab() === "quickstart"}>
          <ol class="guide-steps">
            <For each={QUICKSTART_STEPS}>
              {(step) => (
                <li class="guide-step">
                  <strong class="guide-step-title">{t(step.title)}</strong>
                  <span class="guide-step-body">{t(step.body)}</span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>

      <div
        id="guide-panel-github"
        class="guide-panel"
        role="tabpanel"
        aria-labelledby="guide-tab-github"
        hidden={activeTab() !== "github"}
      >
        <Show when={activeTab() === "github"}>
          <ol class="guide-steps">
            <For each={GITHUB_STEPS}>
              {(step) => (
                <li class="guide-step">
                  <strong class="guide-step-title">{t(step.title)}</strong>
                  <span class="guide-step-body">{t(step.body)}</span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>

      <div
        id="guide-panel-ai"
        class="guide-panel"
        role="tabpanel"
        aria-labelledby="guide-tab-ai"
        hidden={activeTab() !== "ai"}
      >
        <Show when={activeTab() === "ai"}>
          <div class="guide-ai-section">
            <div class="guide-code-head">
              <h3 class="guide-subheading">{t("guide.ai.skillHeading")}</h3>
              <button
                type="button"
                class="button theme-toggle guide-copy-btn"
                data-action="copy-skill-cmd"
                onClick={() =>
                  void copyText(t("guide.ai.skillCommand"), setSkillCopyState, "skill")
                }
              >
                <Icon
                  name={
                    skillCopyState() === "copied"
                      ? "check"
                      : skillCopyState() === "failed"
                        ? "alert-triangle"
                        : "copy"
                  }
                />
                <span>
                  {skillCopyState() === "copied"
                    ? t("guide.ai.skillCopied")
                    : skillCopyState() === "failed"
                      ? t("guide.ai.copyFailed")
                      : t("guide.ai.copySkill")}
                </span>
              </button>
            </div>
            <pre class="guide-code">
              <code>{t("guide.ai.skillCommand")}</code>
            </pre>
          </div>

          <div class="guide-ai-section">
            <div class="guide-code-head">
              <h3 class="guide-subheading">{t("guide.ai.mcpHeading")}</h3>
              <button
                type="button"
                class="button theme-toggle guide-copy-btn"
                data-action="copy-mcp-snippet"
                onClick={() => void copyText(mcpSnippet(), setMcpCopyState, "mcp")}
              >
                <Icon
                  name={
                    mcpCopyState() === "copied"
                      ? "check"
                      : mcpCopyState() === "failed"
                        ? "alert-triangle"
                        : "copy"
                  }
                />
                <span>
                  {mcpCopyState() === "copied"
                    ? t("guide.ai.skillCopied")
                    : mcpCopyState() === "failed"
                      ? t("guide.ai.copyFailed")
                      : t("guide.ai.copyMcp")}
                </span>
              </button>
            </div>
            <pre class="guide-code">
              <code>{mcpSnippet()}</code>
            </pre>
          </div>
        </Show>
      </div>

      <p class="guide-roadmap">
        <a
          href="https://github.com/Hyd3-14/eliss/milestones"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("guide.roadmap")}
        </a>
      </p>
    </dialog>
  );
}
