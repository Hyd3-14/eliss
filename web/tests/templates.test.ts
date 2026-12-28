import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { describe, expect, it } from "vitest";
import {
  createProjectFromTemplate,
  createStorageFallbackStore,
  getTemplate,
  type TemplateId,
} from "../src/projects";
import { MAIN_FILE } from "../src/files";

// ブラウザ内コンパイルと同じ typst.ts の Node 向けコンパイラで、テンプレートがエラーなく PDF になることを確かめる
const compiler = NodeCompiler.create();
const compile = (id: TemplateId) => {
  const pdf = compiler.pdf({ mainFileContent: getTemplate(id).files[MAIN_FILE]! });
  return { pdf, text: pdf.toString("latin1") };
};

describe("CSS・SCIS テンプレート", () => {
  it.each(["css-paper", "scis-paper"] as const)("%s は A4 の PDF にコンパイルできる", (id) => {
    const { pdf, text } = compile(id);
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).toContain("/MediaBox [0 0 595.2756 841.8898]");
    expect(pdf.length).toBeLessThan(1_500_000);
  });

  it("SCIS テンプレートの PDF にはしおりも注釈も入らない", () => {
    const { text } = compile("scis-paper");
    expect(text).not.toMatch(/\/Outlines/);
    expect(text).not.toMatch(/\/Annots/);
  });

  it("プロジェクト作成の一覧から Typst の main.typ として開ける", async () => {
    const store = createStorageFallbackStore(localStorage);
    for (const id of ["css-paper", "scis-paper"] as const) {
      const record = await createProjectFromTemplate(getTemplate(id), { store });
      expect(record.engine).toBe("typst");
      expect(record.project.active).toBe(MAIN_FILE);
      expect(record.project.files[MAIN_FILE]).toContain("#show:");
    }
  });
});
