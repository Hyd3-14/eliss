import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { LAYOUT_STORAGE_KEY, loadLayout, DEFAULT_LAYOUT } from "../src/layout";

// Typst コンパイラは CDN 取得が要るため差し替える（mount.test.tsx と同じ理由）
vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

function mount() {
  dispose?.();
  host?.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => <App />, host);
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector)!;
const saved = () => JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "{}");
const drag = (selector: string, from: number, to: number) => {
  const handle = $(selector);
  const event = (type: string, clientX: number) =>
    handle.dispatchEvent(new PointerEvent(type, { clientX, button: 0, bubbles: true }));
  event("pointerdown", from);
  event("pointermove", to);
  event("pointerup", to);
};
const key = (selector: string, name: string) =>
  $(selector).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));

describe("ペイン配置（#66）", () => {
  beforeEach(() => {
    localStorage.clear();
    mount();
  });
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    host.remove();
  });

  it("コメントはエディタの下ではなく独立したサイドバーに出て、引用は省略されない", async () => {
    await vi.waitFor(() => expect($(".sidebar-review .review-item")).not.toBeNull());
    expect($(".editor-column .review-panel")).toBeNull();
    expect($(".review-quote-text").textContent).not.toContain("…");
  });

  it("ファイル一覧の幅はドラッグと矢印キーで変わり、再マウント後も保たれる", async () => {
    drag(".handle-tree", 100, 160);
    await vi.waitFor(() => expect(saved().treeWidth).toBe(240));
    key(".handle-tree", "ArrowLeft");
    await vi.waitFor(() => expect(saved().treeWidth).toBe(224));
    mount();
    expect($(".handle-tree").getAttribute("aria-valuenow")).toBe("224");
    expect($(".panes").style.getPropertyValue("--tree-width")).toBe("224px");
  });

  it("コメント欄は左へドラッグすると広がり、上限で止まる", async () => {
    drag(".handle-review", 500, 400);
    await vi.waitFor(() => expect(saved().reviewWidth).toBe(400));
    drag(".handle-review", 500, -500);
    await vi.waitFor(() => expect(saved().reviewWidth).toBe(560));
  });

  it("エディタとプレビューの割合は矢印キーで変わる", async () => {
    key(".handle-split", "End");
    await vi.waitFor(() => expect(saved().editorPercent).toBe(80));
  });

  it("ファイル一覧とコメント欄を畳むと境界が消え、開閉状態が保たれる", async () => {
    $(".sidebar-tree .sidebar-toggle").click();
    $(".sidebar-review .sidebar-toggle").click();
    await vi.waitFor(() => expect(saved()).toMatchObject({ treeOpen: false, reviewOpen: false }));
    mount();
    expect($(".sidebar-tree").classList.contains("collapsed")).toBe(true);
    expect($(".sidebar-review").classList.contains("collapsed")).toBe(true);
    expect($(".handle-tree")).toBeNull();
    expect($(".handle-review")).toBeNull();
    expect($(".sidebar-tree .sidebar-toggle").getAttribute("aria-expanded")).toBe("false");
  });

  it("サイドバーの左右を入れ替えるとドラッグの向きも反転し、配置が保たれる", async () => {
    $(".sidebar-swap").click();
    await vi.waitFor(() => expect(saved().swapped).toBe(true));
    drag(".handle-tree", 500, 440);
    await vi.waitFor(() => expect(saved().treeWidth).toBe(240));
    mount();
    expect($(".panes").classList.contains("swapped")).toBe(true);
  });

  it("エディタのみ・PDFのみ・分割を切り替えられ、選択が保たれる", async () => {
    for (const mode of ["editor", "preview", "split"]) {
      $(`[data-mode="${mode}"]`).click();
      await vi.waitFor(() => expect($(".panes").classList.contains(`mode-${mode}`)).toBe(true));
      mount();
      expect($(`[data-mode="${mode}"]`).getAttribute("aria-pressed")).toBe("true");
    }
  });

  it("壊れた保存値は項目ごとに既定値と上下限へ直す", () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, "{");
    expect(loadLayout(localStorage)).toEqual(DEFAULT_LAYOUT);
    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ mode: "x", treeWidth: 9999, reviewWidth: "a", swapped: "yes" }),
    );
    expect(loadLayout(localStorage)).toEqual({ ...DEFAULT_LAYOUT, treeWidth: 420 });
  });
});
