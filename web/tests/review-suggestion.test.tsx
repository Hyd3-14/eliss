import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import {
  acceptSuggestion,
  createThread,
  parseThread,
  resolveThread,
  serializeThread,
  suggestionRange,
  threadPath,
  type ReviewThread,
} from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const SOURCE = "最初の文です。次の文です。最後の文です。\n";
const ID = "thr-00000000000a";
const OTHER_ID = "thr-00000000000b";
const ORPHAN_ID = "thr-00000000000c";

function thread(id: string, quote: string, suggestion?: string): ReviewThread {
  const start = SOURCE.indexOf(quote);
  const created = createThread({
    target: "main.typ",
    text: SOURCE,
    start,
    end: start + quote.length,
    body: "直してください",
    threadId: id,
  });
  if (suggestion !== undefined) created.comments[0].suggestion = suggestion;
  return created;
}

const resolve = (value: ReviewThread, text: string) =>
  resolveThread({ path: threadPath(value.id), thread: value }, text);

describe("修正案の採用（純粋ロジック）", () => {
  it("引用文を置き換えて解決にし、位置を置き換えた範囲にする", () => {
    const value = thread(ID, "次の文です。", "二番目の長い文です。");
    const accepted = acceptSuggestion(resolve(value, SOURCE), SOURCE, "二番目の長い文です。")!;
    expect(accepted.text).toBe("最初の文です。二番目の長い文です。最後の文です。\n");
    expect(accepted.thread.status).toBe("resolved");
    expect(accepted.thread.position).toEqual({ start: 7, end: 17, line: 1 });
    expect(accepted.thread.anchor.exact).toBe("次の文です。");
  });

  it("空文字の修正案は引用文を削除する", () => {
    const value = thread(ID, "次の文です。", "");
    expect(acceptSuggestion(resolve(value, SOURCE), SOURCE, "")!.text).toBe(
      "最初の文です。最後の文です。\n",
    );
  });

  it("引用文が無くなった原稿は書き換えない", () => {
    const value = thread(ID, "次の文です。", "x");
    const edited = SOURCE.replace("次の文です。", "別の文です。");
    expect(acceptSuggestion(resolve(value, edited), edited, "x")).toBeNull();
  });

  it("label アンカーはラベルではなく引用文を置き換え、引用文が無ければ採用しない", () => {
    const value = thread(ID, "次の文です。", "x");
    value.anchor.label = "sec";
    const labelled = `${SOURCE}<sec>\n`;
    expect(acceptSuggestion(resolve(value, labelled), labelled, "x")!.text).toBe(
      "最初の文です。x最後の文です。\n<sec>\n",
    );
    expect(suggestionRange(resolve(value, "<sec>\n"), "<sec>\n")).toBeNull();
  });

  it("suggestion の無い旧形式は読め、文字列でない suggestion は壊れたファイル扱い", () => {
    const value = thread(ID, "次の文です。");
    expect(parseThread(serializeThread(value))).toEqual(value);
    value.comments[0].suggestion = 1 as unknown as string;
    expect(parseThread(serializeThread(value))).toBeNull();
  });
});

describe("Suggestion Block", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const item = (id: string) => host.querySelector<HTMLElement>(`[data-thread-id="${id}"]`)!;
  const project = () => (JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { files: Files }).files;

  beforeEach(async () => {
    localStorage.clear();
    const orphan = thread(ORPHAN_ID, "最初の文です。", "置換");
    orphan.anchor.exact = "消えた文です。";
    const files: Files = { "main.typ": SOURCE };
    for (const value of [
      thread(ID, "次の文です。", "二番目の長い文です。"),
      thread(OTHER_ID, "最後の文です。"),
      orphan,
    ]) {
      files[threadPath(value.id)] = serializeThread(value);
    }
    saveProject(localStorage, { files, active: "main.typ", entry: "main.typ" });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() =>
      expect(host.querySelector(`[data-review-thread="${OTHER_ID}"]`)).not.toBeNull(),
    );
  });

  afterEach(() => {
    dispose();
    host.remove();
  });

  it("差分を出し、採用すると原稿を置き換えて解決する", async () => {
    const block = item(ID).querySelector(".review-suggestion")!;
    expect(block.querySelector("del")!.textContent).toBe("次の文です。");
    expect(block.querySelector("ins")!.textContent).toBe("二番目の長い文です。");
    expect(item(OTHER_ID).querySelector(".review-suggestion")).toBeNull();

    block.querySelector<HTMLButtonElement>(".review-accept")!.click();

    await vi.waitFor(() =>
      expect(project()["main.typ"]).toBe("最初の文です。二番目の長い文です。最後の文です。\n"),
    );
    expect(parseThread(project()[threadPath(ID)])!.status).toBe("resolved");
    await vi.waitFor(() => expect(item(ID).querySelector(".review-accept")).toBeNull());
    // ほかのスレッドのハイライトは置き換え後も引用文を指す
    await vi.waitFor(() =>
      expect(host.querySelector(`[data-review-thread="${OTHER_ID}"]`)!.textContent).toBe(
        "最後の文です。",
      ),
    );
  });

  it("orphaned では採用を無効にして理由を出す", () => {
    expect(item(ORPHAN_ID).querySelector<HTMLButtonElement>(".review-accept")!.disabled).toBe(true);
    expect(item(ORPHAN_ID).querySelector(".review-suggestion")!.textContent).toContain(
      "採用できません",
    );
  });
});
