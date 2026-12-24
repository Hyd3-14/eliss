import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, type Files } from "../src/files";
import { createThread, serializeThread, setThreadStatus, threadPath } from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const SOURCE = "一つ目の文です。二つ目の文です。三つ目の文です。\n";
// ID の順と原稿の順をずらし、原稿の順に巡回することを確かめる
const FIRST = "thr-00000000000c";
const SECOND = "thr-00000000000a";
const THIRD = "thr-00000000000b";

function fixture(status: "open" | "resolved"): Files {
  const files: Files = { "main.typ": SOURCE };
  for (const [threadId, quote] of [
    [FIRST, "一つ目の文です。"],
    [SECOND, "二つ目の文です。"],
    [THIRD, "三つ目の文です。"],
  ] as const) {
    const start = SOURCE.indexOf(quote);
    const thread = createThread({
      target: "main.typ",
      text: SOURCE,
      start,
      end: start + quote.length,
      body: "直してください",
      threadId,
    });
    files[threadPath(threadId)] = serializeThread(setThreadStatus(thread, status));
  }
  return files;
}

describe("未対応コメントの巡回", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  const current = () =>
    host.querySelector(".review-item.selected")?.getAttribute("data-thread-id") ?? null;
  const highlighted = () =>
    host.querySelector(".cm-review-selected")?.getAttribute("data-review-thread") ?? null;

  const mount = async (status: "open" | "resolved") => {
    saveProject(localStorage, { files: fixture(status), active: "main.typ" });
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect(host.querySelectorAll(".review-item")).toHaveLength(3));
  };

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    dispose();
    host.remove();
  });

  it("「次へ」は原稿の順にハイライトとカードの選択を移し、末尾の次は先頭に戻る", async () => {
    await mount("open");
    for (const id of [FIRST, SECOND, THIRD, FIRST]) {
      button("次の未対応へ").click();
      await vi.waitFor(() => {
        expect(current()).toBe(id);
        expect(highlighted()).toBe(id);
      });
    }
    // 続けて押せるよう、フォーカスはエディタへ移さない
    expect(document.activeElement?.closest(".cm-editor") ?? null).toBeNull();
  });

  it("「前へ」は先頭の前で末尾に戻る", async () => {
    await mount("open");
    for (const id of [THIRD, SECOND, FIRST, THIRD]) {
      button("前の未対応へ").click();
      await vi.waitFor(() => expect(current()).toBe(id));
    }
  });

  it("未対応が無いときは巡回ボタンを無効にする", async () => {
    await mount("resolved");
    expect(button("前の未対応へ").disabled).toBe(true);
    expect(button("次の未対応へ").disabled).toBe(true);
  });
});
