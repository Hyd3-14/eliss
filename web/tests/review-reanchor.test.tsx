import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import {
  acceptSuggestion,
  createThread,
  parseThread,
  reanchorCandidates,
  reanchorThread,
  resolveThread,
  serializeThread,
  threadPath,
} from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const QUOTE = "対象の文章はここにある。";
const REWRITTEN = "対象の文章はそこに在る。";
const SOURCE = `前の文です。${QUOTE}後の文です。\n`;
const EDITED = SOURCE.replace(QUOTE, REWRITTEN);
const ID = "thr-00000000000a";

function orphan(quote = QUOTE) {
  const start = SOURCE.indexOf(QUOTE);
  const thread = createThread({
    target: "main.typ",
    text: SOURCE,
    start,
    end: start + QUOTE.length,
    body: "直してください",
    threadId: ID,
  });
  thread.anchor.exact = quote;
  thread.comments[0].suggestion = "新しい文。";
  return thread;
}

describe("孤児の再アンカー（純粋ロジック）", () => {
  it("書き換えられた文を先頭の候補にする", () => {
    const [best] = reanchorCandidates(EDITED, orphan().anchor, orphan().position);
    expect(best.text).toBe(REWRITTEN);
    expect(best).toMatchObject({ start: 6, end: 6 + REWRITTEN.length, line: 1 });
  });

  it("似た箇所が無いか引用文が短すぎれば候補を出さない", () => {
    expect(reanchorCandidates(EDITED, orphan("全く無関係な実験条件の記述").anchor)).toEqual([]);
    expect(reanchorCandidates(EDITED, orphan("文章").anchor)).toEqual([]);
  });

  it("付け直すと未対応に戻り、元の引用文への修正案は採用できない", () => {
    const next = reanchorThread(orphan(), EDITED, 6, 6 + REWRITTEN.length);
    expect(next.status).toBe("open");
    expect(next.anchor.exact).toBe(REWRITTEN);
    expect(next.comments[0].suggestion_for).toBe(QUOTE);
    const resolved = resolveThread({ path: threadPath(ID), thread: next }, EDITED);
    expect(acceptSuggestion(resolved, EDITED, "新しい文。")).toBeNull();
  });
});

describe("孤児の再アンカー（画面）", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    dispose();
    host.remove();
    vi.useRealTimers();
  });

  function mount(source: string, quote?: string) {
    const files: Files = {
      "main.typ": source,
      [threadPath(ID)]: serializeThread(orphan(quote)),
    };
    saveProject(localStorage, { files, active: "main.typ", entry: "main.typ" });
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
  }
  const tick = () => vi.advanceTimersByTimeAsync(2000);
  const click = async (text: string) => {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
    button.click();
    await tick();
  };
  const saved = () =>
    parseThread(JSON.parse(localStorage.getItem(STORAGE_KEY)!).files[threadPath(ID)])!;
  const select = async () => {
    await tick();
    host.querySelector<HTMLButtonElement>(".review-item-head")!.click();
    await tick();
  };

  it("候補を1クリックで付け直し、ハイライトが戻る", async () => {
    mount(EDITED);
    await select();
    await click("ここに再アンカー");
    expect(saved().status).toBe("open");
    expect(saved().anchor.exact).toBe(REWRITTEN);
    expect(host.querySelector(".cm-review-highlight")?.textContent).toBe(REWRITTEN);
  });

  it("候補が無ければ案内だけを出し、修正済みとして解決できる", async () => {
    mount(EDITED, "全く無関係な実験条件の記述");
    await select();
    expect(host.querySelector(".review-candidate")).toBeNull();
    expect(host.querySelector(".review-candidates-empty")).not.toBeNull();
    await click("修正済みとして解決");
    expect(saved().status).toBe("resolved");
  });
});
