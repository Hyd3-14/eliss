import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject } from "../src/files";
import {
  applyBuiltinProfile,
  applyEditorSettings,
  BUILTIN_SETTING_PROFILES,
  clampFontSize,
  createCustomProfile,
  DEFAULT_SETTINGS,
  deleteCustomProfile,
  exportProfilesJson,
  fontSizePercent,
  formatFontSizeLabel,
  loadCustomProfiles,
  loadSettings,
  MAX_CUSTOM_PROFILES,
  MAX_FONT_SIZE,
  MAX_PAGES_STORAGE_KEY,
  MAX_PROFILE_IMPORT_BYTES,
  mergeCustomProfiles,
  mergeCustomProfilesResult,
  MIN_FONT_SIZE,
  normalizeSettings,
  parseProfilesJson,
  saveCustomProfiles,
  saveSettings,
  SETTING_PROFILES_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  stepFontSize,
  trySaveCustomProfiles,
  upsertCustomProfile,
  upsertCustomProfileResult,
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
      fontSize: MAX_FONT_SIZE,
    });
  });

  it("拡大率の範囲（11–28px）・ステップ・パーセント表示を正しく計算する", () => {
    expect(MIN_FONT_SIZE).toBe(11);
    expect(MAX_FONT_SIZE).toBe(28);
    expect(clampFontSize(5)).toBe(11);
    expect(clampFontSize(40)).toBe(28);
    expect(stepFontSize(13, 1)).toBe(14);
    expect(stepFontSize(11, -1)).toBe(11);
    expect(stepFontSize(28, 1)).toBe(28);
    expect(fontSizePercent(13)).toBe(100);
    expect(fontSizePercent(16)).toBe(123);
    expect(formatFontSizeLabel(16)).toBe("16px (123%)");
  });

  it("組み込みプリセット 3 種が対象項目だけを適用し、著者名などは保持する", () => {
    const base = { ...DEFAULT_SETTINGS, author: "alice", maxPages: 12 };
    expect(BUILTIN_SETTING_PROFILES.map((p) => p.id)).toEqual([
      "writing",
      "proofreading",
      "presentation",
    ]);

    expect(applyBuiltinProfile(base, "writing")).toMatchObject({
      fontSize: 15,
      lineHeight: 1.8,
      lineWidth: 48,
      editorFont: "mincho",
      author: "alice",
      maxPages: 12,
    });
    expect(applyBuiltinProfile(base, "proofreading")).toMatchObject({
      fontSize: 14,
      lineHeight: 2.0,
      lineWidth: "none",
      editorFont: "mono",
      author: "alice",
    });
    expect(applyBuiltinProfile(base, "presentation")).toMatchObject({
      fontSize: 20,
      lineHeight: 1.8,
      lineWidth: "none",
      editorFont: "gothic",
      author: "alice",
    });
  });

  it("カスタムプロファイルの保存・更新・削除・JSON 往復ができる", () => {
    expect(createCustomProfile("   ", DEFAULT_SETTINGS)).toBeNull();
    const first = createCustomProfile("論文執筆", { ...DEFAULT_SETTINGS, fontSize: 16 })!;
    const second = createCustomProfile("発表用", { ...DEFAULT_SETTINGS, fontSize: 22 })!;
    const list = upsertCustomProfile(upsertCustomProfile([], first), second);
    saveCustomProfiles(localStorage, list);
    expect(loadCustomProfiles(localStorage)).toEqual(list);

    const exported = exportProfilesJson(list);
    const parsed = parseProfilesJson(exported);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.profiles).toEqual(list);
      const merged = mergeCustomProfiles(list, [
        { ...first, settings: { ...first.settings, fontSize: 17 } },
      ]);
      expect(merged).toHaveLength(2);
      expect(merged[0]?.settings.fontSize).toBe(17);
    }

    const removed = deleteCustomProfile(list, first.id);
    expect(removed).toHaveLength(1);
    expect(removed[0]?.name).toBe("発表用");
  });

  it("JSON インポートの信頼境界で不正なデータを拒否する", () => {
    expect(parseProfilesJson("{broken")).toEqual({ ok: false, error: "invalid-json" });
    expect(parseProfilesJson(JSON.stringify([]))).toEqual({ ok: false, error: "invalid-format" });
    expect(
      parseProfilesJson(JSON.stringify({ format: "other", version: 1, profiles: [] })),
    ).toEqual({ ok: false, error: "invalid-format" });
    expect(
      parseProfilesJson(
        JSON.stringify({ format: "eliss-setting-profiles", version: 99, profiles: [] }),
      ),
    ).toEqual({ ok: false, error: "unsupported-version" });
    expect(
      parseProfilesJson(
        JSON.stringify({ format: "eliss-setting-profiles", version: 1, profiles: [] }),
      ),
    ).toEqual({ ok: false, error: "empty" });
    expect(
      parseProfilesJson(
        JSON.stringify({
          format: "eliss-setting-profiles",
          version: 1,
          profiles: [{ name: "", settings: {} }],
        }),
      ),
    ).toEqual({ ok: false, error: "invalid-profile" });
    expect(
      parseProfilesJson(
        JSON.stringify({
          format: "eliss-setting-profiles",
          version: 1,
          profiles: Array.from({ length: MAX_CUSTOM_PROFILES + 1 }, (_, i) => ({
            name: `p${i}`,
            settings: DEFAULT_SETTINGS,
          })),
        }),
      ),
    ).toEqual({ ok: false, error: "invalid-format" });
  });

  it("B2: プロファイルは author / maxPages を除外し、部分 JSON は既存値を保持する", () => {
    const profile = createCustomProfile("共有用", {
      ...DEFAULT_SETTINGS,
      author: "secret-author",
      maxPages: 8,
      fontSize: 16,
    })!;
    expect("author" in profile.settings).toBe(false);
    expect("maxPages" in profile.settings).toBe(false);

    const parsed = parseProfilesJson(
      JSON.stringify({
        format: "eliss-setting-profiles",
        version: 1,
        profiles: [
          {
            id: "partial-1",
            name: "文字のみ",
            settings: { fontSize: 19, author: "other-user", maxPages: 99 },
          },
        ],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.profiles[0]?.settings).toEqual({ fontSize: 19 });
    }
  });

  it("B3 / m5: 上限超過・保存失敗を戻り値で返し、id と名前衝突で重複名を作らない", () => {
    const full = Array.from({ length: MAX_CUSTOM_PROFILES }, (_, i) =>
      createCustomProfile(`p${i}`, DEFAULT_SETTINGS, `id-${i}`)!,
    );
    const extra = createCustomProfile("overflow", DEFAULT_SETTINGS, "id-overflow")!;
    expect(upsertCustomProfileResult(full, extra)).toEqual({
      ok: false,
      error: "limit-exceeded",
    });

    const partial = mergeCustomProfilesResult(
      full.slice(0, 40),
      Array.from({ length: 20 }, (_, i) =>
        createCustomProfile(`new-${i}`, DEFAULT_SETTINGS, `new-id-${i}`)!,
      ),
    );
    expect(partial.appliedCount).toBe(10);
    expect(partial.droppedCount).toBe(10);
    expect(partial.profiles).toHaveLength(50);

    const failingStorage = {
      ...localStorage,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    } as unknown as Storage;
    expect(trySaveCustomProfiles(failingStorage, [extra])).toEqual({
      ok: false,
      error: "storage-failed",
    });

    // m5: id="1" と name="B" が別々の既存項目へ一致しても重複名を作らない
    const existing = [
      createCustomProfile("A", DEFAULT_SETTINGS, "1")!,
      createCustomProfile("B", DEFAULT_SETTINGS, "2")!,
    ];
    const renamed = createCustomProfile("B", { ...DEFAULT_SETTINGS, fontSize: 18 }, "1")!;
    const merged = upsertCustomProfileResult(existing, renamed);
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.profiles.map((p) => [p.id, p.name])).toEqual([["1", "B"]]);
    }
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

  it("B4: Ctrl+= / Ctrl+- / Ctrl+0 はエディタフォーカス時のみ拡大率を変え、設定モーダルではブラウザ標準ズームを妨げない", async () => {
    // 設定モーダル内では処理しない（defaultPrevented === false）
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());
    const authorInput = $("[data-setting-author]") as HTMLInputElement;
    const modalFocusSpy = vi.spyOn(document, "activeElement", "get").mockReturnValue(authorInput);
    const modalEv = new KeyboardEvent("keydown", { key: "=", ctrlKey: true, cancelable: true });
    window.dispatchEvent(modalEv);
    modalFocusSpy.mockRestore();
    expect(modalEv.defaultPrevented).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("");
    $('.settings-dialog button[aria-label="閉じる"]').click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).toBeNull());

    // エディタ内フォーカス時はズームする（happy-dom の Selection.collapse 再入を避けるため dispatch 中のみ activeElement を差し替える）
    const cmContent = $(".cm-content") as HTMLElement;
    const dispatchInEditor = (init: KeyboardEventInit) => {
      const ev = new KeyboardEvent("keydown", { ...init, cancelable: true });
      const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(cmContent);
      try {
        window.dispatchEvent(ev);
      } finally {
        spy.mockRestore();
      }
      return ev;
    };

    const zoomInEv = dispatchInEditor({ key: "=", ctrlKey: true });
    expect(zoomInEv.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("14px"),
    );

    dispatchInEditor({ key: "+", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("15px"),
    );

    dispatchInEditor({ key: "-", ctrlKey: true });
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("14px"),
    );

    dispatchInEditor({ key: "0", ctrlKey: true });
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe(""),
    );
  });

  it("B3 / m4 / m6: IME 変換中の Enter は保存せず、保存失敗時は入力欄を保持し、大容量 JSON を拒否する", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());

    const nameInput = $("[data-profile-name]") as HTMLInputElement;
    nameInput.value = "変換中";
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    flush();

    // m4: IME 変換中の Enter は無視
    nameInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
    );
    expect(localStorage.getItem(SETTING_PROFILES_STORAGE_KEY)).toBeNull();

    // B3: localStorage 保存失敗時にエラーを出し、入力値を消さない
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      $("[data-profile-save]").click();
      await vi.waitFor(() => {
        const fb = host.querySelector(".settings-profile-feedback.is-error");
        expect(fb?.textContent).toContain("保存に失敗");
      });
      expect(nameInput.value).toBe("変換中");
    } finally {
      spy.mockRestore();
    }

    // m6: 256KB 超の JSON ファイルは読込前に拒否
    const fileInput = $("[data-profile-import-input]") as HTMLInputElement;
    const oversized = new File(["x"], "huge.json", { type: "application/json" });
    Object.defineProperty(oversized, "size", { value: MAX_PROFILE_IMPORT_BYTES + 1 });
    Object.defineProperty(fileInput, "files", { value: [oversized], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => {
      const fb = host.querySelector(".settings-profile-feedback.is-error");
      expect(fb?.textContent).toContain("256KB");
    });
  });

  it("設定ダイアログからプリセット適用とカスタムプロファイル保存・適用・削除ができる", async () => {
    $("button.settings-open").click();
    await vi.waitFor(() => expect(host.querySelector(".settings-dialog")).not.toBeNull());

    $('[data-setting-preset="presentation"]').click();
    await vi.waitFor(() => {
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("20px");
      expect($('[data-setting-preset="presentation"]').getAttribute("aria-pressed")).toBe("true");
    });

    const nameInput = $("[data-profile-name]") as HTMLInputElement;
    nameInput.value = "ゼミ発表";
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    $("[data-profile-save]").click();

    await vi.waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(SETTING_PROFILES_STORAGE_KEY)!);
      expect(saved).toHaveLength(1);
      expect(saved[0].name).toBe("ゼミ発表");
      expect(saved[0].settings.fontSize).toBe(20);
    });

    $('[data-setting-preset="writing"]').click();
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("15px"),
    );

    $("[data-profile-apply]").click();
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--editor-font-size")).toBe("20px"),
    );

    $("[data-profile-delete]").click();
    await vi.waitFor(() => {
      expect(host.querySelectorAll(".settings-profile-item")).toHaveLength(0);
      expect(JSON.parse(localStorage.getItem(SETTING_PROFILES_STORAGE_KEY)!)).toEqual([]);
    });
  });
});
