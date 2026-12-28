import { EditorView } from "@codemirror/view";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor";
import { commentTokenForPath, languageIdForPath } from "../src/editor-syntax";
import type { Theme } from "../src/theme";

const SAMPLES: Record<string, string> = {
  "main.typ": '= 見出し\n// コメント\n#let title = "Eliss"\n$x^2 + 1$\n@ref1\n12pt',
  "paper.tex": "\\section{Intro}\n% comment\n\\cite{doe2026}\n$a + b$\n10pt",
  "refs.bib": '@article{doe2026,\n  title = "Paper Title",\n  year = 2026,\n}\n% note',
  "README.md": "# Title\n- item **bold** `code` [link](https://example.com)\n> quote",
  ".review/threads/t1.json": '{\n  "id": "thr-1",\n  "count": 3,\n  "open": true\n}',
};

describe("editor-syntax", () => {
  it("5言語の拡張子を識別し、行コメント記号を返す", () => {
    expect(languageIdForPath("main.typ")).toBe("typst");
    expect(languageIdForPath("chapters/intro.TEX")).toBe("latex");
    expect(languageIdForPath("refs.bib")).toBe("bibtex");
    expect(languageIdForPath("README.md")).toBe("markdown");
    expect(languageIdForPath(".review/threads/thr-1.json")).toBe("json");
    expect(languageIdForPath("notes.txt")).toBeUndefined();
    expect(languageIdForPath(undefined)).toBeUndefined();

    expect(commentTokenForPath("main.typ")).toBe("//");
    expect(commentTokenForPath("paper.tex")).toBe("%");
    expect(commentTokenForPath("refs.bib")).toBe("%");
    expect(commentTokenForPath("README.md")).toBeUndefined();
    expect(commentTokenForPath("data.json")).toBeUndefined();
  });

  it("5言語すべてでハイライト用トークンが描画され、テーマ切替に追従する", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let view: EditorView | undefined;
    let setPath: ((path: string) => void) | undefined;
    let setDoc: ((doc: string) => void) | undefined;
    let setTheme: ((theme: Theme) => void) | undefined;

    const dispose = render(() => {
      const [path, _setPath] = createSignal("main.typ");
      const [doc, _setDoc] = createSignal(SAMPLES["main.typ"]);
      const [theme, _setTheme] = createSignal<Theme>("light");
      setPath = _setPath;
      setDoc = _setDoc;
      setTheme = _setTheme;
      return (
        <Editor
          path={path()}
          initialValue={doc()}
          diagnostics={[]}
          theme={theme()}
          onChange={() => {}}
          onReady={(v) => {
            view = v;
          }}
        />
      );
    }, host);

    try {
      await vi.waitFor(() => expect(view).toBeDefined());

      for (const [path, sample] of Object.entries(SAMPLES)) {
        setPath?.(path);
        setDoc?.(sample);
        await vi.waitFor(() => {
          const colored = host.querySelectorAll(".cm-line span[class]");
          expect(colored.length, `${path} でハイライト span が描画される`).toBeGreaterThan(0);
        });
      }

      // テーマ切替で darkTheme facet（CodeMirror の &dark 出し分け）が切り替わる
      setTheme?.("dark");
      await vi.waitFor(() => {
        expect(view?.state.facet(EditorView.darkTheme)).toBe(true);
      });
      setTheme?.("navy");
      await vi.waitFor(() => {
        expect(view?.state.facet(EditorView.darkTheme)).toBe(true);
      });
      setTheme?.("light");
      await vi.waitFor(() => {
        expect(view?.state.facet(EditorView.darkTheme)).toBe(false);
      });
    } finally {
      dispose();
      host.remove();
    }
  });

  it("BibTeX の単一中括弧値（title = {...}）にハイライト用クラスが付く", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let view: EditorView | undefined;
    const bib = "@article{doe2026,\n  title = {A Sample Paper},\n  year = 2026,\n}";
    const dispose = render(
      () => (
        <Editor
          path="refs.bib"
          initialValue={bib}
          diagnostics={[]}
          theme="light"
          onChange={() => {}}
          onReady={(v) => {
            view = v;
          }}
        />
      ),
      host,
    );

    try {
      await vi.waitFor(() => expect(view).toBeDefined());
      await vi.waitFor(() => {
        const spans = Array.from(host.querySelectorAll(".cm-line span[class]"));
        const valueSpan = spans.find((el) => el.textContent?.includes("A Sample Paper"));
        expect(valueSpan, "title の単一括弧値にハイライト span が付く").toBeDefined();
      });
    } finally {
      dispose();
      host.remove();
    }
  });
});
