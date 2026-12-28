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
    await choose("compare");
    drag(".handle-tree", 100, 160);
    await vi.waitFor(() => expect(saved().treeWidth).toBe(240));
    key(".handle-tree", "ArrowLeft");
    await vi.waitFor(() => expect(saved().treeWidth).toBe(224));
    mount();
    expect($(".handle-tree").getAttribute("aria-valuenow")).toBe("224");
    expect($(".panes").style.getPropertyValue("--tree-width")).toBe("224px");
  });

  it("コメント欄は左へドラッグすると広がり、上限で止まる", async () => {
    await choose("compare");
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
    await choose("compare");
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
    await choose("compare");
    $(".sidebar-swap").click();
    await vi.waitFor(() => expect(saved().swapped).toBe(true));
    drag(".handle-tree", 500, 440);
    await vi.waitFor(() => expect(saved().treeWidth).toBe(240));
    mount();
    expect($(".panes").classList.contains("swapped")).toBe(true);
  });

  it("エディタのみ・PDFのみ・分割を切り替えられ、選択が保たれる", async () => {
    for (const mode of ["editor", "preview", "split"]) {
      $(".overflow-open").click();
      await vi.waitFor(() => expect($(`[data-mode="${mode}"]`)).not.toBeNull());
      $(`[data-mode="${mode}"]`).click();
      await vi.waitFor(() => expect($(".panes").classList.contains(`mode-${mode}`)).toBe(true));
      mount();
      $(".overflow-open").click();
      await vi.waitFor(() => expect($(`[data-mode="${mode}"]`)).not.toBeNull());
      expect($(`[data-mode="${mode}"]`).getAttribute("aria-checked")).toBe("true");
      $(".overflow-open").click();
      await vi.waitFor(() => expect($(".overflow-menu")).toBeNull());
    }
  });

  const pressed = () => $('[data-purpose][aria-pressed="true"]').dataset.purpose;
  const choose = async (purpose: string) => {
    $(`[data-purpose="${purpose}"]`).click();
    await vi.waitFor(() => expect(saved().purpose).toBe(purpose));
  };

  it("執筆・添削・比較で配置がまとめて切り替わり、再マウント後も保たれる", async () => {
    expect(pressed()).toBe("write");
    for (const [purpose, expected] of [
      ["review", { mode: "preview", treeOpen: false, reviewOpen: true }],
      ["compare", { mode: "split", treeOpen: true, reviewOpen: true }],
      ["write", { mode: "split", treeOpen: false, reviewOpen: false }],
    ] as const) {
      await choose(purpose);
      expect(saved()).toMatchObject(expected);
      mount();
      expect(pressed()).toBe(purpose);
      expect($(".panes").classList.contains(`mode-${expected.mode}`)).toBe(true);
      expect($(".sidebar-tree").classList.contains("collapsed")).toBe(!expected.treeOpen);
      expect($(".sidebar-review").classList.contains("collapsed")).toBe(!expected.reviewOpen);
    }
  });

  it("モード内の手直しはそのモードだけに残り、左右の入れ替えは共通になる", async () => {
    await choose("compare");
    await choose("write");
    $(".sidebar-tree .sidebar-toggle").click();
    $(".sidebar-swap").click();
    await vi.waitFor(() => expect($(".handle-tree")).not.toBeNull());
    key(".handle-tree", "End");
    await vi.waitFor(() => expect(saved()).toMatchObject({ treeOpen: true, treeWidth: 420 }));
    await choose("compare");
    expect(saved()).toMatchObject({ mode: "split", treeWidth: 180, swapped: true });
    mount();
    await choose("write");
    expect(saved()).toMatchObject({
      mode: "split",
      treeOpen: true,
      treeWidth: 420,
      swapped: true,
    });
  });

  it("キーボードとコマンドパレットでもモードを切り替えられる", async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "#", code: "Digit3", ctrlKey: true, shiftKey: true }),
    );
    await vi.waitFor(() => expect(saved().purpose).toBe("compare"));
    $(".palette-open").click();
    await vi.waitFor(() => expect($(".command-item")).not.toBeNull());
    [...host.querySelectorAll<HTMLElement>(".command-item")]
      .find((item) => item.textContent?.includes("モード: 添削"))!
      .click();
    await vi.waitFor(() => expect(saved().purpose).toBe("review"));
  });

  it("添削モードではコメントを選んでもエディタを出さない", async () => {
    await choose("review");
    await vi.waitFor(() => expect($(".review-item-head")).not.toBeNull());
    $(".review-item-head").click();
    await vi.waitFor(() => expect($(".review-item.selected")).not.toBeNull());
    expect($(".panes").classList.contains("mode-preview")).toBe(true);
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

  it("purpose を持たない旧形式の保存値は compare として扱い、執筆への切替も動く", async () => {
    const legacy = {
      mode: "split",
      swapped: false,
      treeOpen: true,
      reviewOpen: true,
      treeWidth: 220,
      reviewWidth: 320,
      editorPercent: 50,
    };
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(legacy));
    const loaded = loadLayout(localStorage);
    expect(loaded.purpose).toBe("compare");
    expect(loaded.treeOpen).toBe(true);
    expect(loaded.reviewOpen).toBe(true);
    mount();
    expect(pressed()).toBe("compare");
    await choose("write");
    expect(saved()).toMatchObject({
      purpose: "write",
      mode: "split",
      treeOpen: false,
      reviewOpen: false,
    });
  });

  it("既存の localStorage レイアウト設定を持つ利用者の配置を上書き・リセットしない", () => {
    const existing = {
      purpose: "compare",
      tweaks: {},
      mode: "split",
      swapped: true,
      treeOpen: true,
      reviewOpen: true,
      treeWidth: 240,
      reviewWidth: 360,
      editorPercent: 60,
    };
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(existing));
    expect(loadLayout(localStorage)).toEqual(existing);
    mount();
    expect(saved()).toEqual(existing);
    expect($(".panes").classList.contains("swapped")).toBe(true);
    expect($(".sidebar-tree").classList.contains("collapsed")).toBe(false);
    expect($(".sidebar-review").classList.contains("collapsed")).toBe(false);
  });
});
