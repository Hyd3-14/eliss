import {
  lintGutter,
  linter,
  setDiagnostics,
  type Diagnostic as CmDiagnostic,
} from "@codemirror/lint";
import { Compartment, EditorState, type Text } from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { createEffect, For, onSettled, Show } from "solid-js";
import { type Theme } from "./theme";
import type { Diagnostic } from "./typst";

/**
 * エディタの色は CSS 変数（--surface など）で受ける。変数の値は
 * html の data-theme 属性で切り替わるため、このテーマ拡張自体は
 * ライト／ダークで差し替えなくてよい。dark フラグだけを切り替えて、
 * CodeMirror 標準テーマの &dark / &light の出し分けを追随させる。
 */
const editorThemeSpec: Parameters<typeof EditorView.theme>[0] = {
  "&": { backgroundColor: "var(--surface)", color: "var(--text)" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  ".cm-selectionBackground": { backgroundColor: "var(--selection-bg)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selection-bg)" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--text)" },
  ".cm-gutters": {
    backgroundColor: "var(--bg)",
    color: "var(--muted)",
    borderColor: "var(--border)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--surface)",
    color: "var(--text)",
    borderColor: "var(--border)",
  },
};

function editorTheme(theme: Theme | undefined) {
  return EditorView.theme(editorThemeSpec, theme === "dark" ? { dark: true } : undefined);
}

const themeCompartment = new Compartment();

/**
 * Typst の診断（1 始まりの行・列）を CodeMirror の lint 診断へ変換する。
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
      source: "typst",
    });
  }
  return result;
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
  initialValue: string;
  diagnostics: Diagnostic[];
  /** ライト／ダーク。変わるとエディタのテーマだけを差し替える */
  theme?: Theme;
  onChange: (value: string) => void;
  onReady: (view: EditorView) => void;
}) {
  let host: HTMLDivElement | undefined = undefined;
  let view: EditorView | undefined = undefined;

  // テーマは呼び出しのたびに現在の props から組み立てる。
  // ファイル切り替えで状態を作り直しても、切り替え後のテーマを維持するため
  const makeExtensions = () => [
    basicSetup,
    // source に null を渡すと lint の表示基盤だけが有効になり、
    // 診断は setDiagnostics での手動投入（コンパイル結果）だけが基準になる
    linter(null),
    lintGutter(),
    EditorView.lineWrapping,
    themeCompartment.of(editorTheme(props.theme)),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        props.onChange(update.state.doc.toString());
      }
    }),
  ];

  const applyDiagnostics = (diagnostics: Diagnostic[]) => {
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state.doc, diagnostics)));
  };

  // 診断が差し替わるたびにマーカーを追従させる（解消されたら空で上書きされ消える）
  createEffect(
    () => props.diagnostics,
    (diagnostics) => applyDiagnostics(diagnostics),
  );

  // ファイルを切り替えたら状態ごと作り直す。同じ文書の中身だけ差し替えると、
  // undo の履歴が別ファイルをまたいでしまうため
  createEffect(
    () => props.path,
    () => {
      if (!view) return;
      view.setState(EditorState.create({ doc: props.initialValue, extensions: makeExtensions() }));
      applyDiagnostics(props.diagnostics);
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

  // Solid 2.0 では onMount の後継として onSettled で初期化し、cleanup を返す
  onSettled(() => {
    if (!host) return;
    view = new EditorView({ doc: props.initialValue, extensions: makeExtensions(), parent: host });
    applyDiagnostics(props.diagnostics);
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

export function useEditorJump() {
  let view: EditorView | undefined;
  return {
    setView: (v: EditorView) => {
      view = v;
    },
    jump: (d: Diagnostic) => {
      if (view) jumpToDiagnostic(view, d);
    },
  };
}

export function DiagnosticsPanel(props: {
  diagnostics: Diagnostic[];
  onSelect: (diagnostic: Diagnostic) => void;
}) {
  return (
    <section class="diagnostics" aria-label="コンパイル診断">
      <h2>診断（{props.diagnostics.length}件）</h2>
      <Show when={props.diagnostics.length > 0} fallback={<p>エラーと警告はありません。</p>}>
        <ul>
          <For each={props.diagnostics}>
            {(d) => (
              <li class={`severity-${d.severity}`}>
                <button type="button" onClick={() => props.onSelect(d)}>
                  <span class="diag-pos">
                    {d.line !== undefined
                      ? `${d.path || "main.typ"} ${d.line}行 ${d.column ?? 1}列`
                      : d.path || "位置なし"}
                  </span>
                  {`: ${d.severity}: ${d.message}`}
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}
