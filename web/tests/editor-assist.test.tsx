import {
  acceptCompletion,
  CompletionContext,
  currentCompletions,
  startCompletion,
} from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { foldable } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { completionsFor, locateText, searchFiles } from "../src/assist";
import { STORAGE_KEY } from "../src/files";

const mocks = vi.hoisted(() => ({ typst: vi.fn(), tex: vi.fn() }));
vi.mock("../src/typst", () => ({ compileToPdf: mocks.typst }));
vi.mock("../src/tex", () => ({ compileTex: mocks.tex }));

const FILES = {
  "main.typ": "= はじめに <intro>\n本文 alpha\n== 手法\nbeta\n= まとめ\n",
  "chapters/a.typ": "alpha alpha <eq-one>\n",
  "refs.bib": "@article{knuth84,\n  title = {TeX},\n}\n",
  "main.tex": "\\section{序論}\\label{sec:intro}\n",
  ".review/note.json": "alpha",
};

describe("編集支援（#62）", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const view = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const doc = () => view().state.doc.toString();
  const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!).files;
  const press = (key: string, init: KeyboardEventInit, target: Element = view().contentDOM) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  // 実ブラウザと同じく、押したボタンへフォーカスを移す。
  // エディタに残すと happy-dom が selectionchange を同期で返し、CodeMirror が例外にする
  const click = (selector: string) => {
    const element = host.querySelector<HTMLElement>(selector)!;
    element.focus();
    element.click();
  };
  const type = (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    // 実ブラウザではイベントの合間に signal が反映される
    flush();
  };
  const labelsAt = async (text: string) => {
    const end = view().state.doc.length;
    view().dispatch({
      changes: { from: end, insert: text },
      selection: { anchor: end + text.length },
    });
    startCompletion(view());
    await vi.waitFor(() => expect(currentCompletions(view().state).length).toBeGreaterThan(0));
    return currentCompletions(view().state).map((c) => c.label);
  };

  beforeEach(async () => {
    localStorage.clear();
    mocks.typst.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    mocks.tex.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    vi.stubGlobal("confirm", () => true);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ files: FILES, active: "main.typ" }));
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect(host.querySelector(".outline-item")).not.toBeNull());
  });
  afterEach(() => {
    dispose();
    host.remove();
    vi.unstubAllGlobals();
  });

  it("別ファイルのラベルと .bib の引用キーを補完して挿入する", async () => {
    expect(await labelsAt("@")).toEqual(expect.arrayContaining(["intro", "eq-one", "knuth84"]));
    view().dispatch({
      changes: { from: view().state.doc.length, insert: "knu" },
      selection: { anchor: view().state.doc.length + 3 },
      userEvent: "input.type",
    });
    await vi.waitFor(() => expect(currentCompletions(view().state)[0]?.label).toBe("knuth84"));
    await vi.waitFor(() => expect(acceptCompletion(view())).toBe(true));
    expect(doc().endsWith("@knuth84")).toBe(true);
  });

  it("ファイルパスと Typst の関数を補完する", async () => {
    expect(await labelsAt('#include "')).toContain("chapters/a.typ");
    expect(await labelsAt("\n#fig")).toContain("figure");
  });

  it("見出しのアウトラインを出し、クリックした見出しの行へ移る", async () => {
    const items = [...host.querySelectorAll<HTMLButtonElement>(".outline-item")];
    expect(items.map((i) => i.textContent)).toEqual(["はじめに", "手法", "まとめ"]);
    items[1].click();
    expect(view().state.doc.lineAt(view().state.selection.main.head).text).toBe("== 手法");
    // 下位の節を含む見出しは、次の同じ階層の手前まで畳める
    const first = view().state.doc.line(1);
    expect(foldable(view().state, first.from, first.to)?.to).toBe(view().state.doc.line(4).to);
  });

  it("全テキストファイルを検索し、ヒットへ移動して、ファイル別と一括で置換する", async () => {
    press("F", { ctrlKey: true, shiftKey: true });
    type(".search-query", "alpha");
    await vi.waitFor(() =>
      expect(host.querySelector('.search-summary [role="status"]')?.textContent).toBe(
        "3件・2ファイル",
      ),
    );
    expect([...host.querySelectorAll(".search-path")].map((p) => p.textContent)).toEqual([
      "chapters/a.typ",
      "main.typ",
    ]);
    click(".search-hit");
    await vi.waitFor(() => expect(doc()).toContain("alpha alpha"));
    expect(
      view().state.sliceDoc(view().state.selection.main.from, view().state.selection.main.to),
    ).toBe("alpha");

    type(".search-replacement", "$&gamma");
    click('[aria-label="chapters/a.typ を置換"]');
    // 開いているファイルは画面にも反映する。$ はそのまま入る
    await vi.waitFor(() => expect(doc()).toBe("$&gamma $&gamma <eq-one>\n"));
    await vi.waitFor(() => expect(saved()["chapters/a.typ"]).toBe("$&gamma $&gamma <eq-one>\n"));
    expect(saved()["main.typ"]).toContain("alpha");

    type(".search-query", "beta");
    await vi.waitFor(() => expect(host.querySelectorAll(".search-hit").length).toBe(1));
    click(".search-replace-all");
    await vi.waitFor(() => expect(saved()["main.typ"]).not.toContain("beta"));
    expect(saved()[".review/note.json"]).toBe("alpha");
  });

  it("置換の確認を取り消すと、内容は変わらない", async () => {
    vi.stubGlobal("confirm", () => false);
    press("F", { ctrlKey: true, shiftKey: true });
    type(".search-query", "beta");
    await vi.waitFor(() => expect(host.querySelector(".search-hit")).not.toBeNull());
    click(".search-replace-all");
    expect(doc()).toBe(FILES["main.typ"]);
  });

  it("VS Code と同じキーで、行の複製・移動・削除・コメント切り替え・次の一致の選択ができる", () => {
    view().dispatch({ selection: { anchor: doc().indexOf("beta") } });
    press("ArrowDown", { altKey: true, shiftKey: true, keyCode: 40 });
    expect(doc()).toContain("beta\nbeta\n");
    press("K", { ctrlKey: true, shiftKey: true, keyCode: 75 });
    expect(doc()).toBe(FILES["main.typ"]);
    view().dispatch({ selection: { anchor: doc().indexOf("beta") } });
    press("ArrowUp", { altKey: true, keyCode: 38 });
    expect(doc()).toContain("beta\n== 手法");
    press("/", { ctrlKey: true, keyCode: 191 });
    expect(doc()).toContain("// beta");

    const at = doc().indexOf("alpha");
    view().dispatch({ selection: { anchor: at, head: at + 5 } });
    view().dispatch({ changes: { from: doc().length, insert: "alpha" } });
    press("d", { ctrlKey: true, keyCode: 68 });
    expect(view().state.selection.ranges.length).toBe(2);
  });

  it("LaTeX では % で行をコメントにし、\\ref に \\label を補完する", async () => {
    const select = host.querySelector<HTMLButtonElement>('[data-path="main.tex"]')!;
    select.click();
    await vi.waitFor(() => expect(doc()).toContain("\\section"));
    press("/", { ctrlKey: true, keyCode: 191 });
    expect(doc().startsWith("% \\section")).toBe(true);
    expect(await labelsAt("\\ref{")).toEqual(["sec:intro"]);
  });

  it("コマンドパレットを Ctrl+Shift+P で開き、検索して実行し、Escape で閉じる", async () => {
    press("P", { ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(host.querySelector(".command-input")).not.toBeNull());
    type(".command-input", "表示 PDF");
    await vi.waitFor(() => expect(host.querySelectorAll(".command-item").length).toBe(1));
    press("Enter", {}, host.querySelector(".command-input")!);
    await vi.waitFor(() => {
      expect(host.querySelector(".command-palette")).toBeNull();
      expect(host.querySelector(".panes")?.classList.contains("mode-preview")).toBe(true);
    });

    click(".palette-open");
    await vi.waitFor(() => expect(host.querySelector(".command-input")).not.toBeNull());
    press("Escape", {}, host.querySelector(".command-input")!);
    await vi.waitFor(() => expect(host.querySelector(".command-palette")).toBeNull());
  });

  it("PDF の文字列は、記法や改行が違っても原稿の位置に結び付く", () => {
    const files = { "a.typ": "前置き\nこれは *強調* された長い文です。\n" };
    const found = locateText(files, ["a.typ"], "これは 強調 された長い")!;
    expect(files["a.typ"].slice(found.from, found.to)).toBe("これは *強調* された長い");
    expect(locateText(files, ["a.typ"], "どこにもない語句")).toBeUndefined();
  });
});

describe("LaTeX のパス補完", () => {
  const files = {
    "thesis/main.tex": "",
    "thesis/chapters/a.tex": "",
    "thesis/fig/x.png": "data:image/png;base64,",
    "shared/y.tex": "",
  };
  const labels = (path: string, text: string) => {
    const state = EditorState.create({ doc: text });
    const context = new CompletionContext(state, text.length, true);
    return completionsFor(path, files, "thesis/main.tex")(context)?.options.map((o) => o.label);
  };

  it("章ファイルを編集中でも、コンパイル対象のディレクトリを基準にする", () => {
    expect(labels("thesis/chapters/a.tex", "\\input{")).toEqual(["main.tex", "../shared/y.tex"]);
    expect(labels("thesis/chapters/a.tex", "\\includegraphics{")).toEqual(["fig/x.png"]);
  });
});

describe("PDF の検索と補完", () => {
  const files = {
    "main.tex": "",
    "a.pdf": "data:application/pdf;base64,abc",
    "b.png": "data:image/png;base64,abc",
  };

  it("横断検索は data URL を対象にしない", () => {
    expect(searchFiles(files, "base64")).toEqual([]);
  });

  it("\\includepdf には PDF を、\\includegraphics には画像と PDF を出す", () => {
    const labels = (text: string) => {
      const state = EditorState.create({ doc: text });
      const context = new CompletionContext(state, text.length, true);
      return completionsFor("main.tex", files, "main.tex")(context)?.options.map((o) => o.label);
    };
    expect(labels("\\includepdf[pages=-]{")).toEqual(["a.pdf"]);
    expect(labels("\\includegraphics{")).toEqual(["a.pdf", "b.png"]);
  });
});
