import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject } from "../src/files";
import {
  applyEditorSettings,
  DEFAULT_SETTINGS,
  loadSettings,
  MAX_PAGES_STORAGE_KEY,
  normalizeSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
} from "../src/settings";
import { THEME_STORAGE_KEY } from "../src/theme";
import type { CompileOutcome } from "../src/typst";

const compileMock = vi.hoisted(() => ({
  fn: vi.fn<() => Promise<CompileOutcome>>(),
}));

vi.mock("../src/typst", () => ({
  compileToPdf: () => compileMock.fn(),
}));

describe("設定の正規化と永続化", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty("--editor-font-family");
    document.documentElement.style.removeProperty("--editor-font-size");
    document.documentElement.style.removeProperty("--editor-line-height");
    document.documentElement.style.removeProperty("--editor-line-width");
  });

  it("不正な値を既定値や範囲内へ丸める", () => {
    expect(
      normalizeSettings({
        editorFont: "unknown",
        fontSize: 99,
        lineHeight: 3.0,
        lineWidth: 12,
        tabWidth: 8,
        compileMode: "invalid",
        author: "   ",
        maxPages: -5,
      }),
    ).toEqual({
      ...DEFAULT_SETTINGS,
      fontSize: 18,
    });
  });

  it("保存と復元ができ、既存の eliss-web:max-pages とも同期する", () => {
    saveSettings(localStorage, {
      editorFont: "mincho",
      fontSize: 16,
      lineHeight: 2.0,
      lineWidth: "none",
      tabWidth: 4,
      compileMode: "manual",
      author: "tantan",
      maxPages: 12,
      showInternalFiles: true,
    });
    expect(localStorage.getItem(MAX_PAGES_STORAGE_KEY)).toBe("12");
    expect(loadSettings(localStorage)).toEqual({
      editorFont: "mincho",
      fontSize: 16,
      lineHeight: 2.0,
      lineWidth: "none",
      tabWidth: 4,
      compileMode: "manual",
      author: "tantan",
      maxPages: 12,
      showInternalFiles: true,
    });
  });

  it("eliss-web:max-pages だけが保存されている場合は初期値として引き継ぐ", () => {
    localStorage.setItem(MAX_PAGES_STORAGE_KEY, "8");
    expect(loadSettings(localStorage).maxPages).toBe(8);
  });

  it("applyEditorSettings が既定の 13px ではインラインの --editor-font-size を外す", () => {
    const root = document.documentElement;
    applyEditorSettings({ ...DEFAULT_SETTINGS, fontSize: 15, lineWidth: "none" }, root);
    expect(root.style.getPropertyValue("--editor-font-size")).toBe("15px");
    expect(root.style.getPropertyValue("--editor-line-width")).toBe("100cqi");

    applyEditorSettings(DEFAULT_SETTINGS, root);
    expect(root.style.getPropertyValue("--editor-font-size")).toBe("");
    expect(root.style.getPropertyValue("--editor-line-width")).toBe("48em");
    expect(root.style.getPropertyValue("--editor-font-family")).toBe("var(--font-editor-mono)");
  });
});

describe("設定モーダルとアプリ連動", () => {
  let host: HTMLDivElement;
  let dispose: () => void;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;

  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    compileMock.fn.mockReset().mockResolvedValue({
      pdf: undefined,
      diagnostics: [],
      hasError: false,
    });
    saveProject(localStorage, {
      files: { "main.typ": "最初の本文です。" },
      active: "main.typ",
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect($(".status").textContent).toContain("コンパイル成功"));
  });

  afterEach(() => {
    dispose();
    host.remove();
  });

  it("歯車ボタンと Ctrl+, で設定モーダルを開閉できる", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());
    $('.settings-dialog button[aria-label="閉じる"]').click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).toBeNull());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true }));
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());
  });

  it("テーマ・書体・文字サイズ・行間・1行文字数・タブ幅が反映・保存される", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());

    $('[data-setting-theme="navy"]').click();
    $('[data-setting-font="mincho"]').click();
    $('[data-setting-line-height="2"]').click();
    $('[data-setting-line-width="none"]').click();
    $('[data-setting-tab-width="4"]').click();

    const range = $('.settings-dialog input[type="range"]') as HTMLInputElement;
    range.value = "16";
    range.dispatchEvent(new Event("input", { bubbles: true }));

    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("navy");
      expect($('[data-setting-theme="navy"]').getAttribute("aria-pressed")).toBe("true");
      expect($('[data-setting-theme="light"]').getAttribute("aria-pressed")).toBe("false");
      expect($('[data-setting-font="mincho"]').getAttribute("aria-pressed")).toBe("true");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("navy");
      expect(document.documentElement.style.getPropertyValue("--editor-font-family")).toBe(
        "var(--font-editor-mincho)",
      );
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("16px");
      expect(document.documentElement.style.getPropertyValue("--editor-line-height")).toBe("2");
      expect(document.documentElement.style.getPropertyValue("--editor-line-width")).toBe("100cqi");
      expect(EditorView.findFromDOM($(".cm-editor"))?.state.tabSize).toBe(4);
    });

    const saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!);
    expect(saved).toMatchObject({
      editorFont: "mincho",
      fontSize: 16,
      lineHeight: 2,
      lineWidth: "none",
      tabWidth: 4,
    });
  });

  it("手動モードでは編集中に自動コンパイルせず、Ctrl+S とボタンでコンパイルする", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());
    $('[data-setting-compile-mode="manual"]').click();
    $('.settings-dialog button[aria-label="閉じる"]').click();
    await vi.waitFor(() => expect(host.querySelector(".compile-run")).not.toBeNull());

    const callsBefore = compileMock.fn.mock.calls.length;
    const view = EditorView.findFromDOM($(".cm-editor"))!;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "更新した本文です。" },
    });

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(compileMock.fn.mock.calls.length).toBe(callsBefore);

    // Ctrl+S でコンパイルが走る
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
    await vi.waitFor(() => expect(compileMock.fn.mock.calls.length).toBe(callsBefore + 1));

    // さらに編集して手動コンパイルボタンでもコンパイルが走る
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "もう一度更新しました。" },
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(compileMock.fn.mock.calls.length).toBe(callsBefore + 1);
    ($(".compile-run") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(compileMock.fn.mock.calls.length).toBe(callsBefore + 2));
  });

  it("上限ページ数が提出前チェックと双方向連動し、著者名が新規コメントと返信へ反映される", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());

    const authorInput = $("[data-setting-author]") as HTMLInputElement;
    authorInput.value = "yamada";
    authorInput.dispatchEvent(new Event("input", { bubbles: true }));

    const maxPagesInput = $("[data-setting-max-pages]") as HTMLInputElement;
    maxPagesInput.value = "10";
    maxPagesInput.dispatchEvent(new Event("input", { bubbles: true }));

    $('.settings-dialog button[aria-label="閉じる"]').click();

    await vi.waitFor(() => {
      expect(localStorage.getItem(MAX_PAGES_STORAGE_KEY)).toBe("10");
    });

    // 提出前チェック側で上限ページ数が反映されており、そこからの変更も設定へ戻る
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
    await vi.waitFor(() => expect($(".preflight-limit input")).not.toBeNull());
    const preflightPages = $(".preflight-limit input") as HTMLInputElement;
    expect(preflightPages.value).toBe("10");
    preflightPages.value = "6";
    preflightPages.dispatchEvent(new Event("input", { bubbles: true }));
    $('.preflight button[aria-label="閉じる"]').click();

    await vi.waitFor(() => {
      expect(localStorage.getItem(MAX_PAGES_STORAGE_KEY)).toBe("6");
    });

    // コメントを追加し、著者名が yamada になることを確認
    const addForm = $(".review-add") as HTMLFormElement;
    const addTextarea = addForm.querySelector("textarea")!;
    addTextarea.value = "表現を確認してください";
    addTextarea.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    addForm.querySelector<HTMLButtonElement>('[type="submit"]')!.click();

    await vi.waitFor(() => {
      expect(host.querySelector(".review-item")?.classList.contains("selected")).toBe(true);
      expect(host.querySelector(".review-item .review-author")?.textContent).toBe("yamada");
    });

    // 返信も著者名 yamada で追加される
    const replyForm = $(".review-reply") as HTMLFormElement;
    const replyTextarea = replyForm.querySelector("textarea")!;
    replyTextarea.value = "修正しました";
    replyTextarea.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    replyForm.querySelector<HTMLButtonElement>('[type="submit"]')!.click();

    await vi.waitFor(() => {
      const authors = [...host.querySelectorAll(".review-comments .review-author")].map(
        (el) => el.textContent,
      );
      expect(authors).toEqual(["yamada", "yamada"]);
    });
  });
});
