import { createDeferred, createEffect, createSignal, Loading, onSettled, Show } from "solid-js";
import { DiagnosticsPanel, Editor, useEditorJump } from "./editor";
import sampleSource from "./sample.typ?raw";
import { compileToPdf, type CompileOutcome, type Diagnostic } from "./typst";
import "./styles.css";

const STORAGE_KEY = "eliss-web:main.typ";
const DEBOUNCE_MS = 400;

/**
 * コンパイル状態の表示。非同期な outcome を読むのはこの部品だけで、
 * 呼び出し側で <Loading> 境界の中に置く。境界の外で読むと初回マウントが
 * コンパイルの settle まで遅れ、外枠ごと表示が遅くなる（#6）。
 */
function CompileStatus(props: {
  outcome: () => CompileOutcome | undefined;
  compiling: () => boolean;
}) {
  // Solid 2.0 では非同期な値は追跡スコープ（JSX や memo）の中で読む。
  // 部品の本体で直接読むと PENDING_ASYNC_UNTRACKED_READ になるため、
  // 読み取りは JSX の式の中に置く
  const statusText = () => {
    const result = props.outcome();
    if (!result) return "コンパイラを読み込み中…";
    if (props.compiling()) return "コンパイル中…";
    return result.hasError ? "エラーがあります" : "コンパイル成功";
  };
  return (
    <div class={`status${props.outcome()?.hasError ? " status-error" : ""}`} role="status">
      {statusText()}
    </div>
  );
}

export function App() {
  const initialSource = localStorage.getItem(STORAGE_KEY) ?? sampleSource;
  const [source, setSource] = createSignal(initialSource);
  const [debouncedSource, setDebouncedSource] = createSignal(initialSource);
  const [compiling, setCompiling] = createSignal(true);
  const [pdfUrl, setPdfUrl] = createSignal<string>();
  // 診断は outcome（非同期）を消費する effect が通常の signal へ写し、
  // Editor と診断パネルは非同期値を読まない。これで初回描画を止めない
  const [diagnostics, setDiagnostics] = createSignal<Diagnostic[]>([]);
  const editorJump = useEditorJump();

  // 入力を debounce して localStorage 保存と再コンパイルへ流す
  // Solid 2.0 の createEffect は compute（追跡側）と apply（副作用側）の分割形式。
  // apply の戻り値が cleanup になり、次の apply の前と破棄時にタイマーを止める
  createEffect(
    () => source(),
    (value) => {
      const timer = setTimeout(() => {
        localStorage.setItem(STORAGE_KEY, value);
        setCompiling(true);
        setDebouncedSource(value);
      }, DEBOUNCE_MS);
      return () => clearTimeout(timer);
    },
  );

  // Solid 2.0 の async な deferred memo。再計算中は直前の結果を保持する
  const outcome = createDeferred(async (): Promise<CompileOutcome> =>
    compileToPdf(debouncedSource()),
  );

  let currentUrl: string | undefined;
  createEffect(
    () => outcome(),
    (result) => {
      if (!result) return;
      setCompiling(false);
      setDiagnostics(result.diagnostics);
      if (result.pdf) {
        const url = URL.createObjectURL(
          new Blob([result.pdf as BlobPart], { type: "application/pdf" }),
        );
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        currentUrl = url;
        setPdfUrl(url);
      }
    },
  );
  onSettled(() => () => {
    if (currentUrl) URL.revokeObjectURL(currentUrl);
  });

  return (
    <div class="app">
      <header class="app-header">
        <div class="app-title">
          Eliss <span>Typst エディタ</span>
        </div>
        <Loading
          fallback={
            <div class="status" role="status">
              コンパイラを読み込み中…
            </div>
          }
        >
          <CompileStatus outcome={outcome} compiling={compiling} />
        </Loading>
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
        <Editor
          initialValue={initialSource}
          diagnostics={diagnostics()}
          onChange={setSource}
          onReady={editorJump.setView}
        />
        <div class="preview-pane">
          <Show
            when={pdfUrl()}
            fallback={
              <div class="preview-empty">
                {compiling() ? "コンパイラを読み込み中…" : "コンパイル結果がここに表示されます"}
              </div>
            }
          >
            {(url) => <iframe src={url()} title="PDFプレビュー" />}
          </Show>
        </div>
      </main>
      <DiagnosticsPanel diagnostics={diagnostics()} onSelect={editorJump.jump} />
    </div>
  );
}
