import { forEachDiagnostic } from "@codemirror/lint";
import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { Editor, toCmDiagnostics } from "../src/editor";
import type { Diagnostic } from "../src/typst";

describe("toCmDiagnostics", () => {
  const doc = Text.of(["#let x = 1", "broken $", "ok"]);

  it("行・列・終了位置をオフセットへ変換し、severity を引き継ぐ", () => {
    const result = toCmDiagnostics(doc, [
      {
        severity: "error",
        path: "/main.typ",
        line: 2,
        column: 1,
        endLine: 2,
        endColumn: 7,
        message: "m",
      },
      { severity: "warning", path: "/main.typ", line: 1, column: 2, message: "w" },
    ]);
    expect(result).toHaveLength(2);
    // 2行目 "broken $" の 1列〜7列
    expect(result[0]).toMatchObject({ from: 11, to: 17, severity: "error", message: "m" });
    // 終了位置が無い警告は開始位置から行末まで
    expect(result[1]).toMatchObject({ from: 1, to: 10, severity: "warning", message: "w" });
  });

  it("位置が無い診断と、文書の範囲外の行はエディタへ出さない", () => {
    const result = toCmDiagnostics(doc, [
      { severity: "error", path: "", message: "no position" },
      { severity: "error", path: "/main.typ", line: 99, column: 1, message: "out of range" },
    ]);
    expect(result).toHaveLength(0);
  });
});

describe("Editor の診断マーカー", () => {
  it("診断が lint マーカーとして反映され、解消すると消える", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let view: EditorView | undefined;
    let setDiagnosticsInput: ((d: Diagnostic[]) => void) | undefined;

    const dispose = render(() => {
      const [diagnostics, setDiagnostics] = createSignal<Diagnostic[]>([]);
      setDiagnosticsInput = setDiagnostics;
      return (
        <Editor
          initialValue={"#let x = 1\nbroken $\nok"}
          diagnostics={diagnostics()}
          onChange={() => {}}
          onReady={(v) => {
            view = v;
          }}
        />
      );
    }, host);

    const countDiagnostics = () => {
      let count = 0;
      if (view) forEachDiagnostic(view.state, () => count++);
      return count;
    };

    try {
      await vi.waitFor(() => expect(view).toBeDefined());
      setDiagnosticsInput?.([
        {
          severity: "error",
          path: "/main.typ",
          line: 2,
          column: 1,
          endLine: 2,
          endColumn: 7,
          message: "m",
        },
      ]);
      await vi.waitFor(() => expect(countDiagnostics()).toBe(1));
      // ガターのマーカーも描画される
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-lint-marker-error")).not.toBeNull();
      });
      setDiagnosticsInput?.([]);
      await vi.waitFor(() => expect(countDiagnostics()).toBe(0));
    } finally {
      dispose();
      host.remove();
    }
  });
});
