import { basicSetup, EditorView } from "codemirror";
import { For, onSettled, Show } from "solid-js";
import type { Diagnostic } from "./typst";

/**
 * CodeMirror 6 を Solid コンポーネントから命令的にマウントする部品。
 * 原稿の正本は CodeMirror 側に置き、変更を Signal へ流す。
 * 診断が変わったら、対象行へジャンプできるよう EditorView を外へ渡す。
 */
export function Editor(props: {
  initialValue: string;
  onChange: (value: string) => void;
  onReady: (view: EditorView) => void;
}) {
  let host: HTMLDivElement | undefined = undefined;

  // Solid 2.0 では onMount の後継として onSettled で初期化し、cleanup を返す
  onSettled(() => {
    if (!host) return;
    const view = new EditorView({
      doc: props.initialValue,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            props.onChange(update.state.doc.toString());
          }
        }),
      ],
      parent: host,
    });
    props.onReady(view);
    return () => view.destroy();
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
                      ? `main.typ ${d.line}行 ${d.column ?? 1}列`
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
