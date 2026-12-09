import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";

// Typst コンパイラは CDN 取得が要るため、テストでは即座に解決するモックへ差し替える。
// ここで確かめるのは「アプリがマウントし、外枠が描画されること」で、
// コンパイル結果そのものは test:smoke（Node 経路）が担う。
vi.mock("../src/typst", () => ({
  compileToPdf: async () => ({ pdf: undefined, diagnostics: [], hasError: false }),
}));

describe("App のマウント", () => {
  it("例外なくマウントし、ヘッダーと各ペインが描画される", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      // Solid 2.0 は async な値が settle するまでルートのマウントを遅らせるため、描画を待つ
      await vi.waitFor(() => {
        expect(host.querySelector(".app-title")?.textContent).toContain("Eliss");
      });
      const title = host.querySelector(".app-title");
      expect(title?.textContent).toContain("Typst エディタ");
      expect(host.querySelector(".status")?.textContent).toContain("コンパイル成功");
      expect(host.querySelector(".editor-pane")).not.toBeNull();
      expect(host.querySelector(".preview-pane")).not.toBeNull();
      expect(host.querySelector("a.button")?.textContent).toContain("PDFを保存");
    } finally {
      dispose();
      host.remove();
    }
  });
});
