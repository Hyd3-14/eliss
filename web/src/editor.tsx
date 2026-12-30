import type { CompletionContext } from "@codemirror/autocomplete";
import { foldService, indentUnit } from "@codemirror/language";
import {
  lintGutter,
  linter,
  setDiagnostics,
  type Diagnostic as CmDiagnostic,
} from "@codemirror/lint";
import { Compartment, EditorState, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { completionsFor, foldRange } from "./assist";
import { commentComposer } from "./comment-composer";
import { formatDiagnostics } from "./diagnostics-format";
import { triggerDownload } from "./download";
import {
  commentTokenForPath,
  editorSyntaxHighlighting,
  languageExtensionForPath,
} from "./editor-syntax";
import { t } from "./i18n";
import { Icon } from "./icons";
import type { ReviewTags } from "./review";
import type { Entry, Files } from "./files";
import type { ReviewStatus } from "./review";
import type { TabWidth } from "./settings";
import { isDarkTheme, type Theme } from "./theme";
import type { Diagnostic } from "./typst";

/**
 * エディタの色は CSS 変数（--surface など）で受ける。変数の値は
 * html の data-theme 属性で切り替わるため、このテーマ拡張自体は
 * ライト／ダークで差し替えなくてよい。dark フラグだけを切り替えて、
 * CodeMirror 標準テーマの &dark / &light の出し分けを追随させる。
 */
const editorThemeSpec: Parameters<typeof EditorView.theme>[0] = {
  "&": { backgroundColor: "var(--surface)", color: "var(--text)" },
  // フォーカスはカーソルと現在行の面で示す
  "&.cm-focused": { outline: "none" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  ".cm-selectionBackground": { backgroundColor: "var(--selection-bg)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selection-bg)" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--text)" },
  ".cm-gutters": {
    backgroundColor: "var(--surface)",
    color: "var(--muted)",
    border: "none",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--surface)",
    color: "var(--text)",
    borderColor: "var(--border)",
  },
};

function editorTheme(theme: Theme | undefined) {
  return EditorView.theme(editorThemeSpec, isDarkTheme(theme) ? { dark: true } : undefined);
}

const themeCompartment = new Compartment();
const tabWidthCompartment = new Compartment();
const languageCompartment = new Compartment();
const editableCompartment = new Compartment();

function tabWidthExtension(tabWidth: TabWidth) {
  return [EditorState.tabSize.of(tabWidth), indentUnit.of(" ".repeat(tabWidth))];
}

/**
 * コンパイラの診断（1 始まりの行・列）を CodeMirror の lint 診断へ変換する。
 * 位置が無い診断はエディタへ出さず、診断パネル側だけで扱う。
 * 終了位置が無い／範囲が空の診断は、開始位置から行末までを対象にする。
 */
export function toCmDiagnostics(doc: Text, diagnostics: Diagnostic[]): CmDiagnostic[] {
  const result: CmDiagnostic[] = [];
  for (const d of diagnostics) {
    if (d.line === undefined || d.line > doc.lines) continue;
    const line = doc.line(d.line);
    const from = line.from + Math.min((d.column ?? 1) - 1, line.length);
    let to = line.to;
    if (d.endLine !== undefined && d.endColumn !== undefined && d.endLine <= doc.lines) {
      const endLine = doc.line(d.endLine);
      to = endLine.from + Math.min(d.endColumn - 1, endLine.length);
    }
    if (to <= from) to = Math.max(line.to, Math.min(from + 1, doc.length));
    result.push({
      from,
      to,
      severity: d.severity === "error" ? "error" : d.severity === "warning" ? "warning" : "info",
      message: d.message,
      source: d.path.endsWith(".typ") ? "typst" : "latex",
    });
  }
  return result;
}

/** エディタ上でハイライトするレビューコメントの範囲（診断とは別のレイヤ） */
export interface ReviewMark {
  from: number;
  to: number;
  threadId: string;
  status: ReviewStatus;
  selected?: boolean;
}

const setReviewMarks = StateEffect.define<DecorationSet>();

const reviewMarksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setReviewMarks)) next = effect.value;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 範囲一覧からハイライトのデコレーションを作る。文書の外にはみ出る範囲は切り詰める */
export function buildReviewDecorations(docLength: number, marks: ReviewMark[]): DecorationSet {
  const decorations = marks
    .filter((m) => m.to > m.from && m.from < docLength && m.to > 0)
    .map((m) =>
      Decoration.mark({
        class: `cm-review-highlight cm-review-${m.status}${m.selected ? " cm-review-selected" : ""}`,
        attributes: { "data-review-thread": m.threadId },
      }).range(Math.max(0, m.from), Math.min(docLength, m.to)),
    );
  return Decoration.set(decorations, true);
}

/**
 * CodeMirror 6 を Solid コンポーネントから命令的にマウントする部品。
 * 原稿の元になるデータは CodeMirror 側に置き、変更を Signal へ流す。
 * 診断が変わったら、対象行へジャンプできるよう EditorView を外へ渡す。
 * 診断は lint のマーカー（波線とガター）としてもエディタへ反映する。
 */
export function Editor(props: {
  /** 開いているファイル。変わると initialValue の内容で開き直す */
  path?: string;
  /** 補完の候補を集めるプロジェクト全体 */
  files?: Files;
  /** コンパイル対象。LaTeX のパス補完はこのディレクトリを基準にする */
  entry?: string;
  initialValue: string;
  diagnostics: Diagnostic[];
  /** レビューコメントのハイライト範囲。診断とは別のレイヤで重ねる */
  reviewRanges?: ReviewMark[];
  /** ライト／ダーク。変わるとエディタのテーマだけを差し替える */
  theme?: Theme;
  /** タブ幅（2 または 4）。変わると tabSize と indentUnit だけを差し替える */
  tabWidth?: TabWidth;
  /** true の間はユーザー入力を受け付けない（初期復元中などの誤上書き防止） */
  readOnly?: boolean;
  onChange: (value: string) => void;
  onReady: (view: EditorView) => void;
  /** ハイライトされた範囲がクリックされたときに、そのスレッドを通知する */
  onReviewRangeClick?: (threadId: string) => void;
  /** 選択範囲の上の入力から保存する。失敗したら理由の文字列を返す */
  onComment?: (
    body: string,
    range: { from: number; to: number },
    tags: ReviewTags,
  ) => string | undefined;
}) {
  let host: HTMLDivElement | undefined = undefined;
  let view: EditorView | undefined = undefined;
  // クリック判定用に、直近のハイライト範囲を保持する
  let latestReviewRanges: ReviewMark[] = props.reviewRanges ?? [];

  // テーマは呼び出しのたびに現在の props から組み立てる。
  // ファイル切り替えで状態を作り直しても、切り替え後のテーマを維持するため
  // 補完は関数の同一性で候補の問い合わせを追うため、同じ関数を返し続ける
  const complete = (context: CompletionContext) =>
    completionsFor(props.path ?? "", props.files ?? {}, props.entry)(context);
  const makeExtensions = () => [
    basicSetup,
    // source に null を渡すと lint の表示基盤だけが有効になり、
    // 診断は setDiagnostics での手動投入（コンパイル結果）だけが基準になる
    linter(null),
    lintGutter(),
    reviewMarksField,
    commentComposer((body, range, tags) => props.onComment?.(body, range, tags)),
    EditorView.lineWrapping,
    themeCompartment.of(editorTheme(props.theme)),
    tabWidthCompartment.of(tabWidthExtension(props.tabWidth ?? 2)),
    editableCompartment.of(EditorView.editable.of(!props.readOnly)),
    languageCompartment.of(languageExtensionForPath(props.path)),
    editorSyntaxHighlighting,
    // 行操作・Ctrl+D・折りたたみのキーは basicSetup が持つ。言語ごとに要るものだけを足す
    EditorState.languageData.of(() => [
      {
        ...(commentTokenForPath(props.path)
          ? { commentTokens: { line: commentTokenForPath(props.path) } }
          : {}),
        autocomplete: complete,
      },
    ]),
    foldService.of((state, lineStart) => foldRange(props.path ?? "", state, lineStart)),
    // 既定の Ctrl / Cmd に加えて、VS Code と同じ Alt+クリックでもカーソルを足す
    EditorView.clickAddsSelectionRange.of((e) => e.altKey || e.ctrlKey || e.metaKey),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        props.onChange(update.state.doc.toString());
      }
    }),
    EditorView.domEventHandlers({
      click(event, editorView) {
        const pos = editorView.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos === null) return;
        const hit = latestReviewRanges.find((m) => pos >= m.from && pos < m.to);
        if (hit) props.onReviewRangeClick?.(hit.threadId);
      },
    }),
  ];

  const applyDiagnostics = (diagnostics: Diagnostic[]) => {
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state.doc, diagnostics)));
  };

  const applyReviewRanges = (ranges: ReviewMark[] | undefined) => {
    latestReviewRanges = ranges ?? [];
    if (!view) return;
    view.dispatch({
      effects: setReviewMarks.of(buildReviewDecorations(view.state.doc.length, latestReviewRanges)),
    });
  };

  // 診断が差し替わるたびにマーカーを追従させる（解消されたら空で上書きされ消える）
  createEffect(
    () => props.diagnostics,
    (diagnostics) => applyDiagnostics(diagnostics),
  );

  // ハイライトも同じく追従させる。編集でアンカーが動いても、こちらで表示が追いつく
  createEffect(
    () => props.reviewRanges,
    (ranges) => applyReviewRanges(ranges),
  );

  // ファイルを切り替えたら状態ごと作り直す。同じ文書の中身だけ差し替えると、
  // undo の履歴が別ファイルをまたいでしまうため
  createEffect(
    () => props.path,
    () => {
      if (!view) return;
      view.setState(EditorState.create({ doc: props.initialValue, extensions: makeExtensions() }));
      applyDiagnostics(props.diagnostics);
      applyReviewRanges(props.reviewRanges);
    },
  );

  // 横断置換のように外で書き換わった内容を反映する。変わった範囲だけを差し替え、undo を残す
  createEffect(
    () => props.initialValue,
    (value) => {
      if (!view) return;
      const current = view.state.doc.toString();
      if (current === value) return;
      let from = 0;
      while (from < current.length && current[from] === value[from]) from++;
      let tail = 0;
      const max = Math.min(current.length, value.length) - from;
      while (tail < max && current[current.length - 1 - tail] === value[value.length - 1 - tail])
        tail++;
      view.dispatch({
        changes: {
          from,
          to: current.length - tail,
          insert: value.slice(from, value.length - tail),
        },
      });
      // 先に当たったハイライトは新しい本文の位置なので、差し替え後にもう一度当て直す
      applyReviewRanges(props.reviewRanges);
    },
  );

  // テーマが変わったら文書を作り直さず、テーマ拡張だけを差し替える
  createEffect(
    () => props.theme,
    (theme) => {
      if (!view) return;
      view.dispatch({ effects: themeCompartment.reconfigure(editorTheme(theme)) });
    },
  );

  // タブ幅が変わったら文書を作り直さず、tabSize と indentUnit だけを差し替える
  createEffect(
    () => props.tabWidth,
    (tabWidth) => {
      if (!view) return;
      view.dispatch({ effects: tabWidthCompartment.reconfigure(tabWidthExtension(tabWidth ?? 2)) });
    },
  );

  // 初期復元完了などで入力可否だけを切り替える
  createEffect(
    () => Boolean(props.readOnly),
    (readOnly) => {
      if (!view) return;
      view.dispatch({
        effects: editableCompartment.reconfigure(EditorView.editable.of(!readOnly)),
      });
    },
  );

  // Solid 2.0 では onMount の後継として onSettled で初期化し、cleanup を返す
  onSettled(() => {
    if (!host) return;
    view = new EditorView({ doc: props.initialValue, extensions: makeExtensions(), parent: host });
    applyDiagnostics(props.diagnostics);
    applyReviewRanges(props.reviewRanges);
    props.onReady(view);
    return () => {
      view?.destroy();
      view = undefined;
    };
  });

  return <div class="editor-pane" ref={host} />;
}

/** 診断の位置（1 始まりの行・列）へカーソルを移してスクロールする */
export function jumpToDiagnostic(view: EditorView, diagnostic: Diagnostic): void {
  if (diagnostic.line === undefined) return;
  const doc = view.state.doc;
  const lineNumber = Math.min(diagnostic.line, doc.lines);
  const line = doc.line(lineNumber);
  const column = Math.min((diagnostic.column ?? 1) - 1, line.length);
  view.dispatch({
    selection: { anchor: line.from + column },
    scrollIntoView: true,
  });
  view.focus();
}

/** 範囲を選択してスクロールする（レビューコメントを開くとき） */
export function jumpToRange(view: EditorView, from: number, to: number, focus = true): void {
  const doc = view.state.doc;
  const start = Math.max(0, Math.min(from, doc.length));
  const end = Math.max(start, Math.min(to, doc.length));
  view.dispatch({
    selection: { anchor: start, head: end },
    scrollIntoView: true,
  });
  if (focus) view.focus();
}

/** 現在の主選択範囲を返す。選択が無ければ from === to（カーソル位置） */
export function getSelectionRange(view: EditorView): { from: number; to: number } {
  const selection = view.state.selection.main;
  return { from: selection.from, to: selection.to };
}

export function useEditorJump() {
  let view: EditorView | undefined;
  return {
    setView: (v: EditorView) => {
      view = v;
    },
    getView: () => view,
    jump: (d: Diagnostic) => {
      if (view) jumpToDiagnostic(view, d);
    },
    jumpToRange: (from: number, to: number, focus?: boolean) => {
      if (view) jumpToRange(view, from, to, focus);
    },
  };
}

export function DiagnosticsPanel(props: {
  diagnostics: Diagnostic[];
  onSelect: (diagnostic: Diagnostic) => void;
  /** コンパイル対象。保存する Markdown の先頭に書く */
  entry?: Entry;
}) {
  const [expanded, setExpanded] = createSignal(false);
  const visible = () => (expanded() ? props.diagnostics : props.diagnostics.slice(0, 1));
  const hiddenCount = () => Math.max(0, props.diagnostics.length - 1);
  // 直近にコピーしたもの。押したボタンの表示で成否を知らせる
  const [copied, setCopied] = createSignal<{ target: Diagnostic | "all"; ok: boolean }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const copy = async (target: Diagnostic | "all") => {
    const list = target === "all" ? props.diagnostics : [target];
    let ok = true;
    try {
      await navigator.clipboard.writeText(formatDiagnostics(list, "text"));
    } catch {
      ok = false;
    }
    setCopied({ target, ok });
    clearTimeout(timer);
    timer = setTimeout(() => setCopied(undefined), 2000);
  };
  const copyIcon = (target: Diagnostic | "all") => {
    const done = copied();
    if (done?.target !== target) return "copy";
    return done.ok ? "circle-check" : "alert-triangle";
  };
  const copyLabel = (
    target: Diagnostic | "all",
    idle: "diagnostics.copy" | "diagnostics.copyAll",
  ) => {
    const done = copied();
    if (done?.target !== target) return t(idle);
    return t(done.ok ? "diagnostics.copied" : "diagnostics.copyFailed");
  };
  const save = () =>
    triggerDownload(
      "diagnostics.md",
      formatDiagnostics(props.diagnostics, "markdown", props.entry),
      "text/markdown",
    );
  return (
    <Show when={props.diagnostics.length > 0}>
      <section class="diagnostics" aria-label={t("diagnostics.ariaLabel")}>
        <div class="diagnostics-head">
          <h2>{t("diagnostics.heading", { count: props.diagnostics.length })}</h2>
          <button type="button" class="diagnostics-action" onClick={() => void copy("all")}>
            <Icon name={copyIcon("all")} />
            <span aria-live="polite">{copyLabel("all", "diagnostics.copyAll")}</span>
          </button>
          <button type="button" class="diagnostics-action" onClick={save}>
            <Icon name="download" />
            {t("diagnostics.save")}
          </button>
        </div>
        <ul>
          <For each={visible()}>
            {(d) => (
              <li class={`severity-${d.severity}`}>
                <button type="button" class="diag-main" onClick={() => props.onSelect(d)}>
                  <span class="diag-pos">
                    {d.line !== undefined
                      ? t("diagnostics.pos", {
                          path: d.path || "main.typ",
                          line: d.line,
                          column: d.column ?? 1,
                        })
                      : d.path || t("diagnostics.noPos")}
                  </span>
                  {`: ${d.severity}: ${d.message}`}
                </button>
                <button
                  type="button"
                  class="icon-button diag-copy"
                  aria-label={copyLabel(d, "diagnostics.copy")}
                  title={copyLabel(d, "diagnostics.copy")}
                  onClick={() => void copy(d)}
                >
                  <Icon name={copyIcon(d)} />
                </button>
              </li>
            )}
          </For>
        </ul>
        <Show when={hiddenCount() > 0}>
          <button
            type="button"
            class="diagnostics-toggle"
            aria-expanded={expanded() ? "true" : "false"}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded()
              ? t("diagnostics.collapse")
              : t("diagnostics.showMore", { count: hiddenCount() })}
          </button>
        </Show>
      </section>
    </Show>
  );
}
