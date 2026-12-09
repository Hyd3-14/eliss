import { createDeferred, createEffect, createSignal, onCleanup, onSettled, Show } from "solid-js";
import { DiagnosticsPanel, Editor, useEditorJump } from "./editor";
import sampleSource from "./sample.typ?raw";
import { compileToPdf, type CompileOutcome } from "./typst";
import "./styles.css";

const STORAGE_KEY = "eliss-web:main.typ";
const DEBOUNCE_MS = 400;

export function App() {
  const initialSource = localStorage.getItem(STORAGE_KEY) ?? sampleSource;
  const [source, setSource] = createSignal(initialSource);
  const [debouncedSource, setDebouncedSource] = createSignal(initialSource);
  const [compiling, setCompiling] = createSignal(true);
  const [pdfUrl, setPdfUrl] = createSignal<string>();
  const editorJump = useEditorJump();

  // 入力を debounce して localStorage 保存と再コンパイルへ流す
  createEffect(() => {
    const value = source();
    const timer = setTimeout(() => {
      localStorage.setItem(STORAGE_KEY, value);
      setCompiling(true);
      setDebouncedSource(value);
    }, DEBOUNCE_MS);
    onCleanup(() => clearTimeout(timer));
  });

  // Solid 2.0 の async な deferred memo。再計算中は直前の結果を保持する
  const outcome = createDeferred(async (): Promise<CompileOutcome> =>
    compileToPdf(debouncedSource()),
  );

  let currentUrl: string | undefined;
  createEffect(() => {
    const result = outcome();
    if (!result) return;
    setCompiling(false);
    if (result.pdf) {
      const url = URL.createObjectURL(
        new Blob([result.pdf as BlobPart], { type: "application/pdf" }),
      );
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      currentUrl = url;
      setPdfUrl(url);
    }
  });
  onSettled(() => () => {
    if (currentUrl) URL.revokeObjectURL(currentUrl);
  });

  const statusText = () => {
    const result = outcome();
    if (!result) return "コンパイラを読み込み中…";
    if (compiling()) return "コンパイル中…";
    return result.hasError ? "エラーがあります" : "コンパイル成功";
  };

  return (
    <div class="app">
      <header class="app-header">
        <div class="app-title">
          Eliss <span>Typst エディタ</span>
        </div>
        <div class={`status${outcome()?.hasError ? " status-error" : ""}`} role="status">
          {statusText()}
        </div>
        <div class="header-actions">
          <a
            class="button"
            href={pdfUrl()}
            download="main.pdf"
            aria-disabled={pdfUrl() === undefined}
          >
            PDFを保存
          </a>
        </div>
      </header>
      <main class="panes">
        <Editor initialValue={initialSource} onChange={setSource} onReady={editorJump.setView} />
        <div class="preview-pane">
          <Show
            when={pdfUrl()}
            fallback={<div class="preview-empty">コンパイル結果がここに表示されます</div>}
          >
            {(url) => <iframe src={url()} title="PDFプレビュー" />}
          </Show>
        </div>
      </main>
      <DiagnosticsPanel diagnostics={outcome()?.diagnostics ?? []} onSelect={editorJump.jump} />
    </div>
  );
}
