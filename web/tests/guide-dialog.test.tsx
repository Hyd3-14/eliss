import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GuideDialog } from "../src/guide-dialog";
import { createSignal, flush } from "solid-js";
import { LocaleProvider } from "../src/i18n";

describe("GuideDialog", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    document.body.innerHTML = "";
  });

  it("3タブを切り替えて Skill コマンドと MCP 設定をコピーできる", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const onClose = vi.fn();
    const [loc] = createSignal<"ja" | "en">("ja");

    cleanup = render(
      () => (
        <LocaleProvider value={loc}>
          <GuideDialog
            repoName="Hyd3-14/sample-paper"
            rootPath="papers/css-2026"
            onClose={onClose}
          />
        </LocaleProvider>
      ),
      container,
    );

    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("#guide-panel-quickstart")?.hasAttribute("hidden")).toBe(false);

    const roadmap = container.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/Hyd3-14/eliss/milestones"]',
    );
    expect(roadmap?.textContent).toBe("ロードマップ（GitHub）");
    expect(roadmap?.target).toBe("_blank");
    expect(roadmap?.rel).toBe("noopener noreferrer");

    // GitHub 連携タブへ切替
    tabs[1]!.click();
    flush();
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("#guide-panel-github")?.hasAttribute("hidden")).toBe(false);

    // AI 連携タブへ切替 & コピー
    tabs[2]!.click();
    flush();
    expect(tabs[2]?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("#guide-panel-ai")?.hasAttribute("hidden")).toBe(false);

    const skillBtn = container.querySelector<HTMLButtonElement>('[data-action="copy-skill-cmd"]')!;
    skillBtn.click();
    expect(writeText).toHaveBeenCalledWith("npx skills add Hyd3-14/eliss");

    const mcpBtn = container.querySelector<HTMLButtonElement>('[data-action="copy-mcp-snippet"]')!;
    mcpBtn.click();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText.mock.calls[1]?.[0]).toContain("eliss-review");
    expect(writeText.mock.calls[1]?.[0]).toContain("sample-paper/papers/css-2026");
  });
});
