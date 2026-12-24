import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Files } from "../src/files";
import type { TexCompileOptions } from "../src/tex";
import type { CompileOutcome } from "../src/typst";

interface TexCall {
  files: Files;
  options: TexCompileOptions;
  finish: (outcome: Partial<CompileOutcome>) => void;
}

const mocks = vi.hoisted(() => ({
  typst: vi.fn(),
  texCalls: [] as TexCall[],
}));
vi.mock("../src/typst", () => ({ compileToPdf: mocks.typst }));
vi.mock("../src/tex", () => ({
  compileTex: (files: Files, options: TexCompileOptions) =>
    new Promise<CompileOutcome>((resolve) => {
      const finish: TexCall["finish"] = (outcome) =>
        resolve({ diagnostics: [], hasError: false, ...outcome });
      mocks.texCalls.push({ files, options, finish });
    }),
}));

const PDF = new Uint8Array([1]);
const TEX_PROJECT = {
  files: { "main.typ": "= Typst", "main.tex": "first", "sections/intro.tex": "intro" },
  active: "main.tex",
  entry: "main.tex",
};

let host: HTMLDivElement;
let dispose: () => void;

function mount(project?: object) {
  if (project) localStorage.setItem("eliss-web:project", JSON.stringify(project));
  dispose = render(() => <App />, host);
}

const saved = () => JSON.parse(localStorage.getItem("eliss-web:project") ?? "{}");
const status = () => host.querySelector('[role="status"]')?.textContent;
const preview = () => host.querySelector(".preview-pane iframe");
const select = () => host.querySelector<HTMLSelectElement>(".entry-select")!;

function switchTo(entry: string) {
  select().value = entry;
  select().dispatchEvent(new Event("change", { bubbles: true }));
}

function write(text: string) {
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

describe("LaTeX 原稿の編集", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.texCalls.length = 0;
    mocks.typst.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    // happy-dom は既定では iframe を開かず、エラーを出力するため
    vi.spyOn(URL, "createObjectURL").mockReturnValue("about:blank");
    Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, {
      enableIframePageLoading: true,
    });
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    dispose();
    host.remove();
    vi.restoreAllMocks();
  });

  it("種類を切り替えると main.tex を作り、進捗を表示して、エラーがあっても PDF と診断を並べる", async () => {
    mount();
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));

    switchTo("main.tex");
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    const [{ files, options, finish }] = mocks.texCalls;
    expect(files["main.tex"]).toContain("jlreq");
    expect(options.entry).toBe("main.tex");
    expect(saved()).toMatchObject({ active: "main.tex", entry: "main.tex" });
    expect(saved().files["main.typ"]).toContain("サンプル原稿");

    options.onProgress?.({ stage: "download", file: "archive/jlreq.tar.xz" });
    await vi.waitFor(() => expect(status()).toBe("パッケージを取得中…"));
    expect(host.querySelector(".status-detail")?.textContent).toBe("jlreq.tar.xz");
    options.onProgress?.({ stage: "compile", pass: 2, pages: 3 });
    await vi.waitFor(() => expect(status()).toBe("コンパイル中…"));
    expect(host.querySelector(".status-detail")?.textContent).toBe("2回目 3ページ");

    finish({
      pdf: PDF,
      diagnostics: [{ severity: "error", path: "main.tex", line: 3, column: 1, message: "未定義" }],
      hasError: true,
    });
    await vi.waitFor(() => expect(status()).toBe("エラーがあります"));
    expect(preview()).not.toBeNull();
    expect(host.querySelector(".diagnostics li")?.textContent).toContain("main.tex 3行 1列");
    expect(host.querySelector(".status-detail")).toBeNull();
  });

  it("実行中の編集は最新の1つだけを後から実行し、終わった分の PDF は先に表示する", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));

    write("second");
    await vi.waitFor(() => expect(saved().files["main.tex"]).toBe("second"));
    write("third");
    await vi.waitFor(() => expect(saved().files["main.tex"]).toBe("third"));
    expect(mocks.texCalls).toHaveLength(1);

    mocks.texCalls[0].finish({ pdf: PDF });
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(2));
    expect(mocks.texCalls[1].files["main.tex"]).toBe("third");
    await vi.waitFor(() => expect(preview()).not.toBeNull());
    expect(status()).toBe("コンパイル中…");

    mocks.texCalls[1].finish({ pdf: PDF });
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    expect(mocks.texCalls).toHaveLength(2);
  });

  it("LaTeX の実行中でも Typst はすぐ実行し、LaTeX の結果で上書きしない", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    expect(mocks.typst).not.toHaveBeenCalled();

    switchTo("main.typ");
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    expect(mocks.typst).toHaveBeenCalledTimes(1);

    // 戻しても、前の LaTeX が終わるまで2本目は始めない
    switchTo("main.tex");
    await vi.waitFor(() => expect(saved().entry).toBe("main.tex"));
    expect(mocks.texCalls).toHaveLength(1);
    mocks.texCalls[0].finish({ pdf: PDF });
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(2));
    expect(preview()).toBeNull();

    switchTo("main.typ");
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    mocks.texCalls[1].finish({ pdf: PDF, hasError: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(preview()).toBeNull();
    expect(status()).toBe("コンパイル成功");
  });

  it("main.tex を削除すると Typst の原稿に戻る", async () => {
    vi.stubGlobal("confirm", () => true);
    try {
      mount(TEX_PROJECT);
      await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
      host.querySelector<HTMLButtonElement>('[aria-label="main.tex を削除"]')?.click();
      await vi.waitFor(() => expect(mocks.typst).toHaveBeenCalledTimes(1));
      expect(select().value).toBe("main.typ");
      expect(saved().active).toBe("main.typ");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
