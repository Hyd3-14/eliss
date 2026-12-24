import { render } from "@solidjs/web";
import { EditorView } from "codemirror";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import { createThread, serializeThread, threadPath } from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const SOURCE = "一つ目の文です。二つ目の文です。三つ目の文です。\n";

function fixture(): Files {
  const files: Files = { "main.typ": SOURCE };
  ["一つ目の文です。", "二つ目の文です。", "三つ目の文です。"].forEach((quote, i) => {
    const threadId = `thr-00000000000${i + 1}`;
    const start = SOURCE.indexOf(quote);
    const thread = createThread({
      target: "main.typ",
      text: SOURCE,
      start,
      end: start + quote.length,
      body: "直してください",
      threadId,
    });
    files[threadPath(threadId)] = serializeThread(thread);
  });
  return files;
}

describe("ヘッダーの状態表示（#67）", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const saveState = () => host.querySelector(".save-state")?.textContent;
  const openButton = () => host.querySelector<HTMLButtonElement>(".open-comments")!;
  const type = (insert: string) =>
    EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!.dispatch({
      changes: { from: 0, insert },
    });

  beforeEach(async () => {
    localStorage.clear();
    saveProject(localStorage, { files: fixture(), active: "main.typ" });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect(host.querySelectorAll(".review-item")).toHaveLength(3));
    await vi.waitFor(() => expect(saveState()).toBe("保存済み"));
  });
  afterEach(() => {
    dispose();
    host.remove();
  });

  it("編集直後は「保存中…」、保存できたら「保存済み」になる", async () => {
    type("追記。");
    await vi.waitFor(() => expect(saveState()).toBe("保存中…"));
    await vi.waitFor(() => expect(saveState()).toBe("保存済み"));
    expect(localStorage.getItem(STORAGE_KEY)).toContain("追記。");
  });

  it("保存で例外が起きたら「保存失敗」を知らせる", async () => {
    // happy-dom の localStorage は spy を戻せないため、global ごと差し替える
    vi.stubGlobal("localStorage", {
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    type("追記。");
    await vi.waitFor(() => expect(saveState()).toBe("保存失敗"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("保存失敗");
  });

  it("未対応の件数を出し、押すと畳んだコメント欄を開いてそこへ移る", async () => {
    expect(openButton().textContent).toBe("未対応 3件");
    host.querySelector<HTMLButtonElement>('[aria-label="コメント欄を閉じる"]')!.click();
    await vi.waitFor(() => expect(host.querySelector(".sidebar-review.collapsed")).not.toBeNull());

    openButton().click();
    expect(host.querySelector(".sidebar-review.collapsed")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".review-panel"));
  });

  it("解決すると件数が減り、再オープンとコメントの追加で増える", async () => {
    const count = (n: number) =>
      vi.waitFor(() => expect(openButton().textContent).toBe(`未対応 ${n}件`));
    host.querySelector<HTMLButtonElement>(".review-item-head")!.click();
    await vi.waitFor(() => expect(host.querySelector(".review-status")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".review-status")!.click();
    await count(2);
    host.querySelector<HTMLButtonElement>(".review-status")!.click();
    await count(3);

    const draft = host.querySelector<HTMLTextAreaElement>(".review-add textarea")!;
    draft.value = "追加の指摘";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    host.querySelector<HTMLFormElement>(".review-add")!.requestSubmit();
    await count(4);
  });
});
