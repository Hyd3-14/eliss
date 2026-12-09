import { describe, expect, it } from "vitest";

// 本番で起きた回帰の検出が目的。
// @myriaddreamin/typst-ts-web-compiler は typst.ts の optional な peer dependency で、
// 宣言が無いと初期化時の動的 import が解決できず、ブラウザ内コンパイルが
// 「Could not resolve ... Is it installed?」で失敗した（test:smoke は Node 向け
// コンパイラの別経路のため検出できなかった）。
// ここでは WASM の実読み込みやフォント取得はせず、初期化の入口である
// 「パッケージを解決でき、typst.ts が必要とする構築子が揃っていること」だけを確認する。
describe("web コンパイラの初期化経路", () => {
  it("typst.ts が動的 import する web-compiler パッケージを解決できる", async () => {
    const mod = await import("@myriaddreamin/typst-ts-web-compiler");
    expect(typeof mod.TypstCompilerBuilder).toBe("function");
    expect(typeof mod.TypstFontResolverBuilder).toBe("function");
  });

  it("createTypstCompiler を構築できる", async () => {
    const { createTypstCompiler } = await import("@myriaddreamin/typst.ts/compiler");
    expect(createTypstCompiler()).toBeTruthy();
  });
});
