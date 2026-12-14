import {
  createDeferred,
  createEffect,
  createMemo,
  createSignal,
  flush,
  Loading,
  onSettled,
  Show,
} from "solid-js";
import { DiagnosticsPanel, Editor, useEditorJump } from "./editor";
import { FileTree } from "./file-tree";
import { loadProject, MAIN_FILE, saveProject, type Files } from "./files";
import sampleSource from "./sample.typ?raw";
import { applyTheme, loadTheme, saveTheme, type Theme } from "./theme";
import { compileToPdf, type CompileOutcome, type Diagnostic } from "./typst";
import "./styles.css";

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
  // テーマの初期値は保存済みの選択、無ければ OS 設定（#50）
  const initialTheme = loadTheme(localStorage);
  applyTheme(initialTheme);
  const [theme, setTheme] = createSignal<Theme>(initialTheme);
  const toggleTheme = () => {
    const next: Theme = theme() === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      saveTheme(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };

  const initial = loadProject(localStorage, sampleSource);
  // 原稿の状態はこの2つだけ。コンパイラ層は files を、エディタは active のファイルを見る
  const [files, setFiles] = createSignal<Files>(initial.files);
  const [active, setActive] = createSignal(initial.active);
  const [compiledFiles, setCompiledFiles] = createSignal(initial.files);
  const [compiling, setCompiling] = createSignal(true);
  const [pdfUrl, setPdfUrl] = createSignal<string>();
  // 診断は outcome（非同期）を消費する effect が通常の signal へ写し、
  // Editor と診断パネルは非同期値を読まない。これで初回描画を止めない
  const [diagnostics, setDiagnostics] = createSignal<Diagnostic[]>([]);
  const editorJump = useEditorJump();

  // 切り替えの反映先は html の data-theme 属性だけ。色は CSS 変数が拾う
  createEffect(
    () => theme(),
    (next) => {
      applyTheme(next);
    },
  );

  // 入力を debounce して localStorage 保存と再コンパイルへ流す
  // Solid 2.0 の createEffect は compute（追跡側）と apply（副作用側）の分割形式。
  // apply の戻り値が cleanup になり、次の apply の前と破棄時にタイマーを止める
  createEffect(
    () => ({ files: files(), active: active() }),
    (project) => {
      const timer = setTimeout(() => {
        try {
          saveProject(localStorage, project);
        } catch {
          // 容量超過などで保存できなくても、プレビューの更新は止めない
        }
        // ファイルの切り替えだけなら再コンパイルしない（compiling が戻らなくなる）
        if (project.files === compiledFiles()) return;
        setCompiling(true);
        setCompiledFiles(project.files);
      }, DEBOUNCE_MS);
      return () => clearTimeout(timer);
    },
  );

  // Solid 2.0 の async な deferred memo。再計算中は直前の結果を保持する
  const outcome = createDeferred(async (): Promise<CompileOutcome> =>
    compileToPdf(compiledFiles()),
  );

  const paths = createMemo(() =>
    Object.keys(files()).sort((a, b) =>
      a === MAIN_FILE ? -1 : b === MAIN_FILE ? 1 : a.localeCompare(b),
    ),
  );
  const activeDiagnostics = createMemo(() => diagnostics().filter((d) => d.path === active()));

  const updateActiveFile = (value: string) => {
    const path = active();
    setFiles((prev) => ({ ...prev, [path]: value }));
  };
  const addFile = (path: string) => {
    setFiles((prev) => ({ ...prev, [path]: "" }));
    setActive(path);
  };
  const deleteFile = (path: string) => {
    if (path === MAIN_FILE || !confirm(`${path} を削除しますか？`)) return;
    setFiles((prev) => {
      const { [path]: _removed, ...rest } = prev;
      return rest;
    });
    if (active() === path) setActive(MAIN_FILE);
  };
  const selectDiagnostic = (d: Diagnostic) => {
    if (d.path !== active()) {
      // 削除済みなど、開けないファイルの診断では、開いているファイルの上へ移動しない
      if (!Object.hasOwn(files(), d.path)) return;
      setActive(d.path);
      // エディタが対象ファイルを開き直してから移動する
      flush();
    }
    editorJump.jump(d);
  };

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
          <button
            class="button theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-pressed={theme() === "dark" ? "true" : "false"}
            aria-label={theme() === "dark" ? "ライトモードに切り替え" : "ダークモードに切り替え"}
          >
            {theme() === "dark" ? "ライト" : "ダーク"}
          </button>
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
        <FileTree
          paths={paths()}
          active={active()}
          onSelect={setActive}
          onAdd={addFile}
          onDelete={deleteFile}
        />
        <Editor
          path={active()}
          initialValue={files()[active()] ?? ""}
          diagnostics={activeDiagnostics()}
          theme={theme()}
          onChange={updateActiveFile}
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
      <DiagnosticsPanel diagnostics={diagnostics()} onSelect={selectDiagnostic} />
    </div>
  );
}
