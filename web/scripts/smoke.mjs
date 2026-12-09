// ブラウザ内コンパイル（typst.ts の Web コンパイラ）と等価な経路として、
// typst.ts の Node 向けコンパイラでサンプル原稿を PDF 化できることを確かめる。
// 実行: pnpm test:smoke
import { readFileSync } from "node:fs";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";

const samplePath = new URL("../src/sample.typ", import.meta.url);
const source = readFileSync(samplePath, "utf8");
if (!source.includes("はじめに")) {
  throw new Error("サンプル原稿に日本語が含まれていません");
}

const compiler = NodeCompiler.create();
const pdf = compiler.pdf({ mainFileContent: source });

if (!Buffer.isBuffer(pdf) || pdf.length === 0) {
  throw new Error("PDF が生成されませんでした");
}
const header = pdf.subarray(0, 5).toString("latin1");
if (header !== "%PDF-") {
  throw new Error(`PDF ヘッダが不正です: ${header}`);
}
// 埋め込みフォントで日本語が組版されると、素のテキストだけの PDF より十分大きくなる
if (pdf.length < 10_000) {
  throw new Error(
    `PDF が小さすぎます（${pdf.length} bytes）。フォントが効いていない可能性があります`,
  );
}
const pageCount = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
console.log(`smoke ok: PDF ${pdf.length} bytes, ページらしきオブジェクト ${pageCount} 件`);

// 壊れた原稿では例外になり、コンパイルできないことが分かることも確かめる
let brokenThrew = false;
try {
  compiler.pdf({ mainFileContent: '#set page(paper: "a4"\n未完の原稿' });
} catch {
  brokenThrew = true;
}
if (!brokenThrew) {
  throw new Error("壊れた原稿で例外になりませんでした");
}
console.log("smoke ok: 壊れた原稿では例外になることを確認");
