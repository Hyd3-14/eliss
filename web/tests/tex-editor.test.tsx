import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Files } from "../src/files";
import type { TexCompileOptions } from "../src/tex";
import { initialProgress, reduceProgress } from "../src/tex-progress";
import type { WorkerReply } from "../src/tex-worker";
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
// happy-dom は canvas を描けない。描画は e2e/pdf-viewer.spec.ts で確かめる
vi.mock("../src/pdf-viewer", () => ({ PdfViewer: () => <div class="pdf-viewer" /> }));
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
const preview = () => host.querySelector(".pdf-viewer");
const select = () => host.querySelector<HTMLSelectElement>(".entry-select")!;

function switchTo(entry: string) {
  select().value = entry;
  select().dispatchEvent(new Event("change", { bubbles: true }));
}

function write(text: string) {
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

/** 実際の compileTex と同じく、開始を知らせてから Worker の通知を積んで渡す */
function progressSender(options: TexCompileOptions) {
  let progress = initialProgress(Date.now());
  options.onProgress?.(progress);
  return (event: WorkerReply) => options.onProgress?.((progress = reduceProgress(progress, event)));
}

const download = (name: string, bytes: number): WorkerReply => ({
  kind: "record",
  record: { type: "package-download", package: name, bytes, file: `${name}.sty` },
});

describe("LaTeX 原稿の編集", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.texCalls.length = 0;
    mocks.typst.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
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

    const send = progressSender(options);
    send({ kind: "download", file: "archive/jlreq.tar.xz" });
    await vi.waitFor(() => expect(status()).toBe("パッケージを取得中…"));
    expect(host.querySelector(".status-detail")?.textContent).toBe("jlreq.tar.xz");
    send({ kind: "record", record: { type: "progress", pass: 2, pages: 3 } });
    await vi.waitFor(() => expect(status()).toBe("コンパイル中…"));
    expect(host.querySelector(".status-detail")?.textContent).toBe("2回目 3ページ");

    finish({
      pdf: PDF,
      diagnostics: [{ severity: "error", path: "main.tex", line: 3, column: 1, message: "未定義" }],
      hasError: true,
    });
    await vi.waitFor(() => expect(status()).toBe("エラー 1件"));
    expect(preview()).not.toBeNull();
    expect(host.querySelector(".diagnostics li")?.textContent).toContain("main.tex 3行 1列");
    expect(host.querySelector(".status-detail")).toBeNull();
  });

  it("PDF が無い間は空き領域に段階を並べ、開いたパッケージ一覧は後の通知でも閉じない", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    const send = progressSender(mocks.texCalls[0].options);
    send({ kind: "engine" });
    send(download("jlreq", 40_000));
    const tree = () => host.querySelector<HTMLElement>(".preview-empty .compile-progress");
    await vi.waitFor(() => expect(tree()?.textContent).toContain("1件・40 KB"));
    tree()!.querySelector("details")!.open = true;

    send(download("pgf", 1_960_000));
    send({ kind: "record", record: { type: "progress", pass: 1, pages: 0, file: "main.tex" } });
    await vi.waitFor(() => expect(tree()?.textContent).toContain("プリアンブル"));
    expect(tree()!.textContent).toContain("2件・2.0 MB");
    expect(tree()!.querySelector("details")!.open).toBe(true);
    expect(
      [...tree()!.querySelectorAll<HTMLElement>(".compile-step")].map((li) => li.dataset.kind),
    ).toEqual(["engine", "packages", "preamble"]);
    // 読み上げが続かないよう、live region の中には置かない
    expect(tree()!.closest('[role="status"], [aria-live]')).toBeNull();
  });

  it("PDF がある間は、パッケージを取得する実行だけ自動で開き、状態を押すと開閉できる", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    mocks.texCalls[0].finish({ pdf: PDF });
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    const panel = () => host.querySelector<HTMLElement>(".progress-panel");
    const toggle = () => host.querySelector<HTMLButtonElement>(".status-toggle")!;

    write("second");
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(2));
    const send = progressSender(mocks.texCalls[1].options);
    send({ kind: "record", record: { type: "progress", pass: 1, pages: 1 } });
    await vi.waitFor(() => expect(panel()?.textContent).toContain("組版 1回目"));
    expect(panel()!.dataset.open).toBeUndefined();

    send(download("pgf", 1_000_000));
    await vi.waitFor(() => expect(panel()!.dataset.open).toBe("auto"));
    toggle().click();
    await vi.waitFor(() => expect(panel()!.dataset.open).toBeUndefined());
    send(download("xcolor", 1000));
    await vi.waitFor(() => expect(panel()!.textContent).toContain("2件"));
    expect(panel()!.dataset.open).toBeUndefined();

    mocks.texCalls[1].finish({ pdf: PDF });
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    toggle().click();
    await vi.waitFor(() => expect(panel()!.dataset.open).toBe("click"));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await vi.waitFor(() => expect(panel()!.dataset.open).toBeUndefined());
  });

  it("手で開いたパネルは、失敗したら出さない", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    progressSender(mocks.texCalls[0].options);
    mocks.texCalls[0].finish({ pdf: PDF });
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    host.querySelector<HTMLButtonElement>(".status-toggle")!.click();

    write("second");
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(2));
    progressSender(mocks.texCalls[1].options);
    mocks.texCalls[1].finish({ hasError: true });
    await vi.waitFor(() => expect(status()).toBe("エラーがあります"));
    expect(host.querySelector(".progress-panel")).toBeNull();
  });

  it("一覧を出したまま Typst へ切り替えても壊れない", async () => {
    mount(TEX_PROJECT);
    await vi.waitFor(() => expect(mocks.texCalls).toHaveLength(1));
    progressSender(mocks.texCalls[0].options)({ kind: "engine" });
    await vi.waitFor(() => expect(host.querySelector(".compile-progress")).not.toBeNull());

    switchTo("main.typ");
    await vi.waitFor(() => expect(status()).toBe("コンパイル成功"));
    expect(host.querySelector(".compile-progress")).toBeNull();
    mocks.texCalls[0].finish({ pdf: PDF });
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
