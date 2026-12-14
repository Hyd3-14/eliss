import { render } from "@solidjs/web";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Files } from "../src/files";
import type { CompileOutcome } from "../src/typst";

// Typst コンパイラは CDN 取得が要るため、テストではモックへ差し替える。
// ここで確かめるのは「アプリがマウントし、外枠が描画されること」で、
// コンパイル結果そのものは test:smoke（Node 経路）が担う。
// compileToPdf の解決タイミングはテストごとに差し替えられるようにする（#6）。
const compileMock = vi.hoisted(() => ({
  impl: null as null | ((files: Files) => Promise<CompileOutcome>),
}));
vi.mock("../src/typst", () => ({
  compileToPdf: (files: Files) =>
    compileMock.impl
      ? compileMock.impl(files)
      : Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const SUCCESS: CompileOutcome = { pdf: undefined, diagnostics: [], hasError: false };

describe("App のマウント", () => {
  beforeEach(() => {
    compileMock.impl = null;
    localStorage.clear();
  });

  it("例外なくマウントし、ヘッダーと各ペインが描画される", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      await vi.waitFor(() => {
        expect(host.querySelector(".app-title")?.textContent).toContain("Eliss");
        expect(host.querySelector(".status")?.textContent).toContain("コンパイル成功");
      });
      const title = host.querySelector(".app-title");
      expect(title?.textContent).toContain("Typst エディタ");
      expect(host.querySelector(".editor-pane")).not.toBeNull();
      expect(host.querySelector(".preview-pane")).not.toBeNull();
      expect(host.querySelector("a.button")?.textContent).toContain("PDFを保存");
    } finally {
      dispose();
      host.remove();
    }
  });

  it("サンプルのコメントがアンカー位置にハイライトされ、パネルに表示される", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-review-highlight")).not.toBeNull();
        expect(host.querySelector(".review-panel")?.textContent).toContain(
          "コンパイルエラーは位置つきで下のパネルに出ます",
        );
      });
      expect(host.querySelector(".review-panel")?.textContent).toContain("未対応");
      // 種付けされたサンプルは .review/threads/ のプロジェクトファイルとして保存される
      await vi.waitFor(() => {
        expect(localStorage.getItem("eliss-web:project")).toContain("thr-000000000001");
      });
    } finally {
      dispose();
      host.remove();
    }
  });

  // #6 の再発防止：非同期なコンパイル結果を Loading 境界の外で読むと、
  // 初回マウントが settle まで遅れて外枠ごと出なくなる。
  // コンパイルが終わらない間も、外枠と「読み込み中」表示が先に出ることを確かめる。
  it("初回コンパイルの完了前に、外枠と読み込み中表示が描画される", async () => {
    let release: ((outcome: CompileOutcome) => void) | undefined;
    compileMock.impl = () =>
      new Promise<CompileOutcome>((resolve) => {
        release = resolve;
      });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      await vi.waitFor(() => {
        expect(host.querySelector(".app-title")?.textContent).toContain("Eliss");
      });
      expect(host.querySelector(".editor-pane")).not.toBeNull();
      expect(host.querySelector(".preview-pane")).not.toBeNull();
      expect(host.querySelector(".status")?.textContent).toContain("コンパイラを読み込み中");
      expect(host.querySelector(".preview-empty")?.textContent).toContain("コンパイラを読み込み中");
      release?.(SUCCESS);
      await vi.waitFor(() => {
        expect(host.querySelector(".status")?.textContent).toContain("コンパイル成功");
      });
    } finally {
      dispose();
      host.remove();
    }
  });
});
