import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import { locateSelection } from "../src/pdf-source";
import {
  acceptSuggestion,
  createThread,
  parseThread,
  reanchorCandidates,
  reanchorThread,
  resolveThread,
  serializeThread,
  threadPath,
} from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));
vi.mock("../src/pdf-viewer", () => ({ PdfViewer: () => <div class="pdf-viewer" /> }));
vi.mock("../src/tex", () => ({
  compileTex: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const TEX_MAIN = String.raw`\documentclass[lualatex]{jlreq}
\begin{document}
\section{はじめに}\label{sec:intro}
% コメント行
\input{sections/method}
\end{document}
`;

const TEX_METHOD = String.raw`\subsection{提案手法}\label{sec:method}
この手法は \textbf{高精度} かつ \emph{高速} に動作する\cite{tanaka}。
We evaluate the method with \textbf{strong} baselines.
`;

const TARGET_QUOTE = String.raw`この手法は \textbf{高精度} かつ \emph{高速} に動作する\cite{tanaka}。`;
const ID = "thr-0000000000aa";

describe(".tex ファイルでのレビュー・再アンカー・Suggestion 採用", () => {
  it("スレッドの保存・読み込み・再アンカー・Suggestion 採用が .tex で動作する", () => {
    const start = TEX_METHOD.indexOf(TARGET_QUOTE);
    const created = createThread({
      target: "sections/method.tex",
      text: TEX_METHOD,
      start,
      end: start + TARGET_QUOTE.length,
      body: "表現を簡潔にしてください",
      threadId: ID,
    });
    const suggestion = String.raw`この手法は \textbf{高精度} で高速に動作する\cite{tanaka}。`;
    created.comments[0].suggestion = suggestion;

    const roundTripped = parseThread(serializeThread(created));
    expect(roundTripped).toEqual(created);

    // 段落が前方へ移動しても、アンカーは追従する
    const shifted = `% 先頭に追記\n\n${TEX_METHOD}`;
    const followed = resolveThread({ path: threadPath(ID), thread: roundTripped! }, shifted);
    expect(followed.status).toBe("open");
    expect(followed.range?.start).toBe(shifted.indexOf(TARGET_QUOTE));

    // 本文が書き換えられて孤児になった場合、類似候補を出して付け直せる
    const rewrittenLine = String.raw`この手法は \textbf{極めて高精度} かつ \emph{高速} に動作する\cite{tanaka}。`;
    const rewritten = TEX_METHOD.replace(TARGET_QUOTE, rewrittenLine);
    const orphaned = resolveThread({ path: threadPath(ID), thread: roundTripped! }, rewritten);
    expect(orphaned.status).toBe("orphaned");
    const [best] = reanchorCandidates(rewritten, orphaned.thread.anchor, orphaned.thread.position);
    expect(best.text).toBe(rewrittenLine);
    const reanchored = reanchorThread(orphaned.thread, rewritten, best.start, best.end);
    expect(reanchored.status).toBe("open");
    expect(reanchored.anchor.exact).toBe(rewrittenLine);

    // Suggestion 採用で .tex 本文が置き換わり resolved になる
    const resolved = resolveThread({ path: threadPath(ID), thread: roundTripped! }, TEX_METHOD);
    const accepted = acceptSuggestion(resolved, TEX_METHOD, suggestion)!;
    expect(accepted.thread.status).toBe("resolved");
    expect(accepted.text).toContain(suggestion);
    expect(accepted.text).not.toContain(TARGET_QUOTE);
  });

  it("PDF 選択の locateSelection が \\input 先の .tex を返す", () => {
    const files: Files = { "main.tex": TEX_MAIN, "sections/method.tex": TEX_METHOD };
    const found = locateSelection(files, ["main.tex", "sections/method.tex"], {
      exact: "We evaluate the method with strong baselines.",
      prefix: "",
      suffix: "",
    });
    expect(found).toMatchObject({ path: "sections/method.tex", exact: true });
    expect(files[found!.path].slice(found!.from, found!.to)).toBe(
      String.raw`We evaluate the method with \textbf{strong} baselines.`,
    );
  });
});

describe(".tex Suggestion の画面操作", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    localStorage.clear();
    const start = TEX_METHOD.indexOf(TARGET_QUOTE);
    const thread = createThread({
      target: "sections/method.tex",
      text: TEX_METHOD,
      start,
      end: start + TARGET_QUOTE.length,
      body: "語尾を整えてください",
      threadId: ID,
    });
    const suggestion = String.raw`この手法は \textbf{高精度} で高速に動作する\cite{tanaka}。`;
    thread.comments[0].suggestion = suggestion;

    const files: Files = {
      "main.typ": "= Typst\n",
      "main.tex": TEX_MAIN,
      "sections/method.tex": TEX_METHOD,
      [threadPath(ID)]: serializeThread(thread),
    };
    saveProject(localStorage, { files, active: "sections/method.tex", entry: "main.tex" });
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
  });

  afterEach(() => {
    dispose();
    host.remove();
  });

  it("Suggestion を採用すると .tex 原稿が置換され解決状態になる", async () => {
    await vi.waitFor(() =>
      expect(host.querySelector(`[data-review-thread="${ID}"]`)).not.toBeNull(),
    );
    host.querySelector<HTMLButtonElement>(".open-comments")?.click();
    await vi.waitFor(() => expect(host.querySelector(`[data-thread-id="${ID}"]`)).not.toBeNull());
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "採用")!;
    button.click();
    await vi.waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { files: Files };
      expect(saved.files["sections/method.tex"]).toContain(
        String.raw`この手法は \textbf{高精度} で高速に動作する\cite{tanaka}。`,
      );
      expect(parseThread(saved.files[threadPath(ID)])?.status).toBe("resolved");
    });
  });
});
