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
import { DiagnosticsPanel, Editor, getSelectionRange, useEditorJump } from "./editor";
import { FileTree } from "./file-tree";
import { Icon } from "./icons";
import {
  LEGACY_STORAGE_KEY,
  loadProject,
  MAIN_FILE,
  saveProject,
  STORAGE_KEY,
  type Files,
} from "./files";
import {
  createThread,
  loadThreads,
  resolveThreads,
  sampleThread,
  selectionOrSentenceRange,
  serializeThread,
  threadPath,
  withResolvedPosition,
  type ResolvedThread,
} from "./review";
import { ReviewPanel } from "./review-panel";
import sampleSource from "./sample.typ?raw";
import {
  applyTheme,
  loadTheme,
  nextTheme,
  saveTheme,
  THEME_ICON,
  THEME_LABEL,
  type Theme,
} from "./theme";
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
    const next = nextTheme(theme());
    setTheme(next);
    try {
      saveTheme(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };

  const initial = loadProject(localStorage, sampleSource);
  // 初回だけサンプルのコメントを .review/threads/ のファイルとして種付けする。
  // 保存済みのプロジェクトでは勝手に足さない（消したサンプルを復活させないため）
  const isFresh =
    localStorage.getItem(STORAGE_KEY) === null && localStorage.getItem(LEGACY_STORAGE_KEY) === null;
  const sample = isFresh ? sampleThread(initial.files[MAIN_FILE] ?? "") : null;
  const initialFiles: Files = sample
    ? { ...initial.files, [sample.path]: serializeThread(sample.thread) }
    : initial.files;
  // 原稿の状態はこの2つだけ。コンパイラ層は files を、エディタは active のファイルを見る
  const [files, setFiles] = createSignal<Files>(initialFiles);
  const [active, setActive] = createSignal(initial.active);
  const [compiledFiles, setCompiledFiles] = createSignal(initialFiles);
  const [selectedThreadId, setSelectedThreadId] = createSignal<string>();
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

  // 再アンカー結果の書き戻し。本文の編集に追従して、解決後の位置と状態
  // （孤児化を含む）をスレッド JSON へ反映する。位置・状態が変わらなければ書かないため、
  // 書き戻し自体が次の実行で無限に続くことはない
  createEffect(
    () => files(),
    (snapshot) => {
      const timer = setTimeout(() => {
        const resolved = resolveThreads(loadThreads(snapshot), snapshot);
        const updates: Files = {};
        for (const entry of resolved) {
          const updated = withResolvedPosition(entry);
          if (updated) updates[entry.path] = serializeThread(updated);
        }
        if (Object.keys(updates).length > 0) {
          setFiles({ ...snapshot, ...updates });
        }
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

  // .review/threads/*.json をプロジェクトファイルとして読み、現在の本文で解決し直す。
  // 編集のたびにアンカーが追従し、見つからなければ orphaned として表示される
  const resolvedThreads = createMemo(() => resolveThreads(loadThreads(files()), files()));
  const activeThreads = createMemo(() =>
    resolvedThreads().filter((r) => r.thread.target === active()),
  );
  const otherThreadCount = createMemo(
    () => resolvedThreads().filter((r) => r.thread.target !== active()).length,
  );
  const reviewRanges = createMemo(() =>
    activeThreads()
      .filter((r) => r.range !== null)
      .map((r) => ({
        from: r.range!.start,
        to: r.range!.end,
        threadId: r.thread.id,
        status: r.status,
        selected: selectedThreadId() === r.thread.id,
      })),
  );

  const selectThread = (resolved: ResolvedThread) => {
    setSelectedThreadId(resolved.thread.id);
    if (resolved.range) {
      editorJump.jumpToRange(resolved.range.start, resolved.range.end);
    }
  };
  const selectThreadById = (threadId: string) => {
    const resolved = activeThreads().find((r) => r.thread.id === threadId);
    if (resolved) selectThread(resolved);
  };

  // エディタの選択範囲（無ければカーソル位置の文）を対象に、新しいスレッドを足す
  const addReviewComment = (body: string): string | undefined => {
    const view = editorJump.getView();
    if (!view) return "エディタがまだ準備できていません";
    const text = view.state.doc.toString();
    const { from, to } = getSelectionRange(view);
    const range = selectionOrSentenceRange(text, from, to);
    if (range.start >= range.end || text.slice(range.start, range.end).trim() === "") {
      return "コメントの対象が空です。範囲を選ぶか、文の中にカーソルを置いてください";
    }
    let thread: ReturnType<typeof createThread>;
    try {
      thread = createThread({ target: active(), text, start: range.start, end: range.end, body });
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    let path = threadPath(thread.id);
    while (Object.hasOwn(files(), path)) {
      thread = createThread({ target: active(), text, start: range.start, end: range.end, body });
      path = threadPath(thread.id);
    }
    const serialized = serializeThread(thread);
    setFiles((prev) => ({ ...prev, [path]: serialized }));
    setSelectedThreadId(thread.id);
    return undefined;
  };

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
            aria-label={`テーマ: ${THEME_LABEL[theme()]}（${THEME_LABEL[nextTheme(theme())]}に切り替え）`}
          >
            <Icon name={THEME_ICON[theme()]} />
            {THEME_LABEL[theme()]}
          </button>
          <a
            class="button"
            href={pdfUrl()}
            download="main.pdf"
            aria-disabled={pdfUrl() === undefined}
          >
            <Icon name="download" />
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
        <div class="editor-column">
          <Editor
            path={active()}
            initialValue={files()[active()] ?? ""}
            diagnostics={activeDiagnostics()}
            reviewRanges={reviewRanges()}
            theme={theme()}
            onChange={updateActiveFile}
            onReady={editorJump.setView}
            onReviewRangeClick={selectThreadById}
          />
          <ReviewPanel
            threads={activeThreads()}
            otherCount={otherThreadCount()}
            selectedId={selectedThreadId()}
            onSelect={selectThread}
            onAdd={addReviewComment}
          />
        </div>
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
