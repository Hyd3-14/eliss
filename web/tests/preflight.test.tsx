import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, type Files } from "../src/files";
import {
  checkPreflight,
  loadMaxSizeMb,
  MAX_SIZE_MB_STORAGE_KEY,
  type PreflightInput,
} from "../src/preflight";
import {
  createThread,
  loadThreads,
  resolveThreads,
  serializeThread,
  threadPath,
} from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () =>
    Promise.resolve({
      diagnostics: [
        {
          severity: "error",
          path: "sub.typ",
          line: 1,
          message: "label `<x>` does not exist in the document",
        },
      ],
      hasError: true,
    }),
}));

const SOURCE = "一つ目の文です。\n";

function fixture(): Files {
  const files: Files = { "main.typ": "本文。\n", "sub.typ": SOURCE };
  const thread = createThread({
    target: "sub.typ",
    text: SOURCE,
    start: 0,
    end: 8,
    body: "直してください",
    tags: { blocking: true },
    threadId: "thr-00000000000a",
  });
  files[threadPath(thread.id)] = serializeThread(thread);
  const lost = {
    ...thread,
    id: "thr-00000000000b",
    anchor: { ...thread.anchor, exact: "消えた文" },
  };
  files[threadPath(lost.id)] = serializeThread(lost);
  return files;
}

const input = (patch: Partial<PreflightInput> = {}): PreflightInput => ({
  threads: [],
  diagnostics: [],
  compiling: false,
  pdf: { pages: 3, sizeBytes: 1_000_000, unresolvedPages: [] },
  paths: ["main.typ", "sub.typ"],
  ...patch,
});
const byId = (value: PreflightInput) =>
  Object.fromEntries(checkPreflight(value).map((c) => [c.id, c]));

describe("提出前検査の判定", () => {
  it("問題が無ければすべて OK", () => {
    expect(checkPreflight(input()).every((c) => c.ok)).toBe(true);
  });

  it("未対応・ブロッカー・孤児を数える", () => {
    const files = fixture();
    const checks = byId(input({ threads: resolveThreads(loadThreads(files), files) }));
    expect(checks.open.detail).toBe("1件（ブロッカー 1件）");
    expect(checks.orphaned).toMatchObject({ ok: false, detail: "1件" });
  });

  it("「??」とページ上限の超過は NG", () => {
    const checks = byId(
      input({ pdf: { pages: 3, sizeBytes: 1_000_000, unresolvedPages: [2] }, maxPages: 2 }),
    );
    expect(checks.references).toMatchObject({ ok: false, detail: "1件" });
    expect(checks.pages).toMatchObject({ ok: false, detail: "3ページ（上限 2）" });
  });

  it("PDF 容量が上限（MB）を超えたら NG。上限ちょうどは OK", () => {
    const sized = (sizeBytes: number, maxSizeMb?: number) =>
      byId(input({ pdf: { pages: 3, sizeBytes, unresolvedPages: [] }, maxSizeMb })).size;
    expect(sized(1_400_000, 1.5)).toMatchObject({ ok: true, detail: "1.40MB（上限 1.5MB）" });
    expect(sized(1_500_000, 1.5).ok).toBe(true);
    expect(sized(1_500_001, 1.5)).toMatchObject({ ok: false, detail: "1.50MB（上限 1.5MB）" });
    expect(sized(9_000_000)).toMatchObject({ ok: true, detail: "9.00MB" });
  });

  it("コンパイル中や失敗のときは、古い PDF を根拠に OK にしない", () => {
    expect(checkPreflight(input({ compiling: true })).filter((c) => c.ok)).toHaveLength(2);
    expect(checkPreflight(input({ compiling: true })).filter((c) => c.pending)).toHaveLength(5);
    const failed = byId(input({ diagnostics: [{ severity: "error", path: "", message: "x" }] }));
    expect(failed.references.ok).toBe(false);
    expect(failed.references.pending).toBeUndefined();
    expect(failed.pages.ok).toBe(false);
    expect(failed.size.ok).toBe(false);
  });

  it("PDF 検査中の項目は pending になり、NG 件数に数える対象から外せる", () => {
    const checks = checkPreflight(input({ pdf: undefined }));
    const pending = checks.filter((c) => c.pending);
    expect(pending.map((c) => c.id)).toEqual(["references", "pages", "size"]);
    expect(checks.filter((c) => !c.ok && !c.pending)).toHaveLength(0);
  });
});

describe("提出前検査の画面", () => {
  let host: HTMLDivElement;
  let dispose: () => void;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;

  beforeEach(async () => {
    localStorage.clear();
    saveProject(localStorage, { files: fixture(), active: "main.typ" });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect($(".status").textContent).toContain("エラー 1件"));
    $("button.overflow-open").click();
    await vi.waitFor(() =>
      expect(
        [...host.querySelectorAll<HTMLButtonElement>(".overflow-item")].find((el) =>
          el.textContent?.includes("提出前チェック"),
        ),
      ).toBeTruthy(),
    );
    [...host.querySelectorAll<HTMLButtonElement>(".overflow-item")]
      .find((el) => el.textContent?.includes("提出前チェック"))!
      .click();
    await vi.waitFor(() => expect($(".preflight")).toBeTruthy());
  });
  afterEach(() => {
    dispose();
    host.remove();
  });

  it("NG の項目を並べ、コメントを押すと対象ファイルのそのスレッドへ移る", async () => {
    expect($('[data-check="open"]').dataset.ok).toBe("false");
    $('[data-check="open"] button.preflight-item').click();
    await vi.waitFor(() => {
      expect(host.querySelector(".preflight")).toBeNull();
      expect($(".review-item.selected").dataset.threadId).toBe("thr-00000000000a");
    });
  });

  it("容量上限（MB）を入力すると保存され、PDF 容量の項目が並ぶ", () => {
    expect($('[data-check="size"]').dataset.ok).toBe("false");
    const input = [...host.querySelectorAll<HTMLInputElement>(".preflight-limit input")].find(
      (el) => el.step === "any",
    )!;
    input.value = "1.5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(localStorage.getItem(MAX_SIZE_MB_STORAGE_KEY)).toBe("1.5");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(loadMaxSizeMb(localStorage)).toBeUndefined();
  });

  it("診断を押すとエラーのファイルを開く", async () => {
    $('[data-check="references"] button.preflight-item').click();
    await vi.waitFor(() => expect($(".cm-content").textContent).toContain("一つ目の文です。"));
  });
});
