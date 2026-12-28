import { render } from "@solidjs/web";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Files } from "../src/files";
import { SAMPLE_EXACT } from "../src/review";
import { THEME_STORAGE_KEY } from "../src/theme";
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

/**
 * OS 設定（prefers-color-scheme）のスタブを差し替える。
 * happy-dom の標準 matchMedia は常にライト扱いのため、
 * ダーク設定の初期値を確認するテストではこちらで上書きする。
 * 戻り値は元へ戻す関数。
 */
function stubPrefersDark(dark: boolean): () => void {
  const original = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: dark && query.includes("dark"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    }),
  });
  return () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: original,
    });
  };
}

describe("App のマウント", () => {
  beforeEach(() => {
    compileMock.impl = null;
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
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
      expect(title?.textContent).toContain("Eliss");
      expect(host.querySelector(".editor-pane")).not.toBeNull();
      expect(host.querySelector(".preview-pane")).not.toBeNull();
      // ヘッダー4塊化により PDF保存・テーマ切替はオーバーフローメニュー内に配置される
      host.querySelector<HTMLButtonElement>(".overflow-open")?.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".overflow-download")?.textContent).toContain("PDFを保存");
      });
      for (const [selector, icon] of [
        [".theme-toggle", "sun"],
        [".overflow-download", "download"],
        [".file-add button", "file-plus"],
        [".review-add button", "message-square-plus"],
      ]) {
        expect(host.querySelector(`${selector} [data-icon="${icon}"]`)).not.toBeNull();
      }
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
        expect(host.querySelector(".review-panel")?.textContent).toContain(SAMPLE_EXACT);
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

  // #50: 未選択のときは OS 設定が初期値になる
  // #93: 切り替えボタンは現在のテーマを表示する
  it("未選択時は OS 設定（ダーク）が初期値になり、切り替えボタンに「ダーク」と表示される", async () => {
    const restore = stubPrefersDark(true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("dark");
      });
      host.querySelector<HTMLButtonElement>(".overflow-open")?.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".theme-toggle")?.textContent).toContain("ダーク");
      });
      expect(host.querySelector(".theme-toggle")?.getAttribute("aria-label")).toBe(
        "テーマ: ダーク（紺色に切り替え）",
      );
      // 未選択のままでは保存しない（OS 設定の追随を妨げない）
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    } finally {
      dispose();
      host.remove();
      restore();
    }
  });

  // #50: 切り替えが data-theme と localStorage へ反映され、再マウント後も保持される。
  // 保存済みの選択は OS 設定より優先されることも合わせて確かめる
  it("テーマを切り替えると保存され、再マウント後も OS 設定より優先して保持される", async () => {
    let restore = stubPrefersDark(false);
    const hosts: HTMLDivElement[] = [];
    let dispose: (() => void) | undefined;
    const mount = () => {
      const host = document.createElement("div");
      document.body.appendChild(host);
      hosts.push(host);
      dispose = render(() => <App />, host);
      return host;
    };
    try {
      // OS はライト → 初期値はライト
      const first = mount();
      first.querySelector<HTMLButtonElement>(".overflow-open")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(first.querySelector(".theme-toggle")?.textContent).toContain("ライト");
      });

      // 切り替え → ダークになり、localStorage へ保存される
      first.querySelector<HTMLButtonElement>(".theme-toggle")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
        expect(first.querySelector(".theme-toggle")?.textContent).toContain("ダーク");
      });
      dispose?.();

      // 再マウント → OS がライトでも、保存済みのダークが保持される
      const second = mount();
      second.querySelector<HTMLButtonElement>(".overflow-open")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(second.querySelector(".theme-toggle")?.textContent).toContain("ダーク");
      });

      // もう1回切り替え → 紺になり、保存される（#55）
      second.querySelector<HTMLButtonElement>(".theme-toggle")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("navy");
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("navy");
        expect(second.querySelector(".theme-toggle")?.textContent).toContain("紺色");
      });

      // ライトへ戻して保存し、OS をダークに差し替えてもライトが優先される
      second.querySelector<HTMLButtonElement>(".theme-toggle")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
      });
      dispose?.();
      restore();
      restore = stubPrefersDark(true);

      const third = mount();
      third.querySelector<HTMLButtonElement>(".overflow-open")?.click();
      await vi.waitFor(() => {
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(third.querySelector(".theme-toggle")?.textContent).toContain("ライト");
      });
    } finally {
      dispose?.();
      for (const host of hosts) host.remove();
      restore();
    }
  });
});
