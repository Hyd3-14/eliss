import { describe, expect, it, vi } from "vitest";

// 本番で起きた回帰の検出が目的。
// typst.ts 0.7 のコンパイラに存在しない evictCache を呼んでいたため、
// コンパイル実行時の例外が compileToPdf の外へ漏れ、Solid 側の async memo が
// [REACTIVITY_HALTED] で止まってステータス表示まで消えた。
// ここではコンパイラをモックし、「実行が例外を投げても、例外ではなく
// 診断として返ること」を確認する。実コンパイルの成否は test:smoke が担う。
const mockCompile = vi.hoisted(() => vi.fn());
const mockAddSource = vi.hoisted(() => vi.fn());

vi.mock("@myriaddreamin/typst.ts/compiler", () => ({
  CompileFormatEnum: { pdf: 0 },
  createTypstCompiler: () => ({
    init: async () => {},
    resetShadow: () => {},
    addSource: mockAddSource,
    compile: mockCompile,
  }),
}));

vi.mock("@myriaddreamin/typst.ts/options.init", () => ({
  loadFonts: () => ({}),
}));

import { compileToPdf } from "../src/typst";

describe("compileToPdf の例外処理", () => {
  it("コンパイル実行が例外を投げても、診断として返り throw しない", async () => {
    mockCompile.mockRejectedValueOnce(new Error("evictCache is not a function"));
    const outcome = await compileToPdf({ "main.typ": "= test" });
    expect(outcome.hasError).toBe(true);
    expect(outcome.pdf).toBeUndefined();
    expect(outcome.diagnostics).toHaveLength(1);
    expect(outcome.diagnostics[0].severity).toBe("error");
    expect(outcome.diagnostics[0].message).toContain("コンパイルの実行に失敗しました");
    expect(outcome.diagnostics[0].message).toContain("evictCache is not a function");
  });

  it("コンパイルが成功すれば PDF と診断をそのまま返す", async () => {
    const pdf = new Uint8Array([37, 80, 68, 70]);
    mockCompile.mockResolvedValueOnce({ result: pdf, diagnostics: [] });
    const outcome = await compileToPdf({ "main.typ": "= test" });
    expect(outcome.hasError).toBe(false);
    expect(outcome.pdf).toBe(pdf);
    expect(outcome.diagnostics).toEqual([]);
  });

  it("全ファイルを原稿ルート直下の絶対パスで登録し、診断のパスはキーの形で返す", async () => {
    mockAddSource.mockClear();
    mockCompile.mockResolvedValueOnce({
      result: undefined,
      diagnostics: [{ severity: "error", path: "/chapters/a.typ", range: "0:0-0:1", message: "m" }],
    });
    const outcome = await compileToPdf({
      "main.typ": '#include "chapters/a.typ"',
      "chapters/a.typ": "= A",
    });
    expect(mockAddSource.mock.calls).toEqual([
      ["/main.typ", '#include "chapters/a.typ"'],
      ["/chapters/a.typ", "= A"],
    ]);
    expect(mockCompile).toHaveBeenLastCalledWith(
      expect.objectContaining({ mainFilePath: "/main.typ" }),
    );
    expect(outcome.diagnostics[0].path).toBe("chapters/a.typ");
  });
});
