import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import {
  createThread,
  parseThread,
  serializeThread,
  setThreadStatus,
  threadPath,
} from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const SOURCE = "最初の文です。次の文です。\n";
const OPEN_ID = "thr-00000000000a";
const RESOLVED_ID = "thr-00000000000b";

function fixture(): Files {
  const thread = (threadId: string, quote: string, body: string) => {
    const start = SOURCE.indexOf(quote);
    return createThread({
      target: "main.typ",
      text: SOURCE,
      start,
      end: start + quote.length,
      body,
      threadId,
    });
  };
  return {
    "main.typ": SOURCE,
    [threadPath(OPEN_ID)]: serializeThread(thread(OPEN_ID, "最初の文です。", "直してください")),
    [threadPath(RESOLVED_ID)]: serializeThread(
      setThreadStatus(thread(RESOLVED_ID, "次の文です。", "確認しました"), "resolved"),
    ),
  };
}

describe("レビューの返信・解決・絞り込み", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const item = (id: string) => host.querySelector<HTMLElement>(`[data-thread-id="${id}"]`);
  const stored = (id: string) => {
    const project = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { files: Files };
    return parseThread(project.files[threadPath(id)])!;
  };
  const highlight = (id: string) => host.querySelector(`[data-review-thread="${id}"]`);
  const select = async (id: string) => {
    item(id)!.querySelector<HTMLButtonElement>(".review-item-head")!.click();
    await vi.waitFor(() => expect(item(id)!.querySelector(".review-reply")).not.toBeNull());
  };

  beforeEach(async () => {
    localStorage.clear();
    saveProject(localStorage, { files: fixture(), active: "main.typ", entry: "main.typ" });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect(highlight(RESOLVED_ID)).not.toBeNull());
  });

  afterEach(() => {
    dispose();
    host.remove();
  });

  it("引用テキストをクリックしてもスレッドを選択できる", async () => {
    item(OPEN_ID)!.querySelector<HTMLElement>(".review-quote-text")!.click();
    await vi.waitFor(() => expect(item(OPEN_ID)!.querySelector(".review-reply")).not.toBeNull());
  });

  it("コメント本文をクリックしてもスレッドを選択できる", async () => {
    item(RESOLVED_ID)!.querySelector<HTMLElement>(".review-body")!.click();
    await vi.waitFor(() =>
      expect(item(RESOLVED_ID)!.querySelector(".review-reply")).not.toBeNull(),
    );
  });

  it("返信が sidecar に保存され、CLI でも同じ内容が読める", async () => {
    await select(OPEN_ID);
    const textarea = item(OPEN_ID)!.querySelector<HTMLTextAreaElement>(".review-reply textarea")!;
    textarea.value = "直しました";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    item(OPEN_ID)!.querySelector<HTMLButtonElement>('.review-reply [type="submit"]')!.click();

    await vi.waitFor(() => expect(stored(OPEN_ID).comments).toHaveLength(2));
    await vi.waitFor(() => expect(item(OPEN_ID)!.textContent).toContain("直しました"));

    const project = mkdtempSync(join(tmpdir(), "eliss-review-"));
    try {
      mkdirSync(join(project, ".review/threads"), { recursive: true });
      writeFileSync(join(project, threadPath(OPEN_ID)), serializeThread(stored(OPEN_ID)));
      const listed = JSON.parse(
        execFileSync(
          process.execPath,
          ["../packages/review-core/src/cli.ts", "--project", project, "--json", "list"],
          { encoding: "utf-8" },
        ),
      );
      expect(listed).toEqual([stored(OPEN_ID)]);
      expect(listed[0].comments[1].body).toBe("直しました");
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it("解決すると resolved で保存され、ハイライトが解決済みの色になる", async () => {
    await select(OPEN_ID);
    item(OPEN_ID)!.querySelector<HTMLButtonElement>(".review-status")!.click();

    await vi.waitFor(() => expect(stored(OPEN_ID).status).toBe("resolved"));
    await vi.waitFor(() =>
      expect(highlight(OPEN_ID)!.classList.contains("cm-review-resolved")).toBe(true),
    );
  });

  it("再オープンすると open に戻る", async () => {
    await select(RESOLVED_ID);
    item(RESOLVED_ID)!.querySelector<HTMLButtonElement>(".review-status")!.click();

    await vi.waitFor(() => expect(stored(RESOLVED_ID).status).toBe("open"));
    await vi.waitFor(() =>
      expect(highlight(RESOLVED_ID)!.classList.contains("cm-review-open")).toBe(true),
    );
  });

  it("「未対応のみ」で解決済みのスレッドが一覧から外れる", async () => {
    const filter = host.querySelector<HTMLButtonElement>(".review-filter")!;
    filter.click();
    await vi.waitFor(() => expect(item(RESOLVED_ID)).toBeNull());
    expect(item(OPEN_ID)).not.toBeNull();
    expect(filter.getAttribute("aria-pressed")).toBe("true");

    filter.click();
    await vi.waitFor(() => expect(item(RESOLVED_ID)).not.toBeNull());
  });

  const choose = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    flush();
  };

  it("種別とブロッカーを付けて追加でき、絞り込める", async () => {
    const form = host.querySelector<HTMLFormElement>(".review-add")!;
    const textarea = form.querySelector("textarea")!;
    textarea.value = "根拠がありません";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    choose(form.querySelector("select")!, "logic");
    form.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    flush();
    form.querySelector<HTMLButtonElement>('[type="submit"]')!.click();

    const items = () => [...host.querySelectorAll<HTMLElement>("[data-thread-id]")];
    await vi.waitFor(() => expect(items()).toHaveLength(3));
    const added = items()
      .map((element) => element.dataset.threadId!)
      .find((id) => id !== OPEN_ID && id !== RESOLVED_ID)!;
    await vi.waitFor(() => expect(stored(added)).toMatchObject({ kind: "logic", blocking: true }));
    expect(item(added)!.textContent).toContain("ブロッカー");
    expect(item(added)!.textContent).toContain("論理");
    expect(stored(OPEN_ID)).not.toHaveProperty("kind");

    const blocking = host.querySelector<HTMLButtonElement>(".review-filter-blocking")!;
    blocking.click();
    await vi.waitFor(() => expect(items()).toHaveLength(1));
    expect(item(added)).not.toBeNull();
    blocking.click();
    await vi.waitFor(() => expect(items()).toHaveLength(3));

    const kindFilter = host.querySelector<HTMLSelectElement>(".review-filters select")!;
    choose(kindFilter, "typo");
    await vi.waitFor(() => expect(items()).toHaveLength(0));
    choose(kindFilter, "logic");
    await vi.waitFor(() => expect(items()).toHaveLength(1));
  });
});
