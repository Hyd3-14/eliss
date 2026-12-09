// ビルド成果物を走査し、バンドラが解決できなかった import を
// 実行時エラーのスタブに置き換えた痕跡が残っていないことを確かめる。
// 実行: pnpm build の後に pnpm test:bundle
//
// 背景: @myriaddreamin/typst-ts-web-compiler（typst.ts の optional な peer）が
// 未インストールだったとき、ビルドは成功したのに動的 import がスタブ化され、
// 本番で初期化時に "Could not resolve ... Is it installed?" と失敗した。
// ビルドの終了コードでは検出できないため、成果物の文字列で検査する。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const outputDir = new URL("../.cloudflare/output/v1", import.meta.url).pathname;

const STUB_MARKERS = ["Could not resolve", "Is it installed"];

function collectJsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      files.push(...collectJsFiles(path));
    } else if (/\.(?:js|mjs)$/.test(entry)) {
      files.push(path);
    }
  }
  return files;
}

let files;
try {
  files = collectJsFiles(outputDir);
} catch {
  throw new Error(
    `ビルド成果物が見つかりません: ${outputDir}（先に pnpm build を実行してください）`,
  );
}
if (files.length === 0) {
  throw new Error(`検査対象の JS がありません: ${outputDir}`);
}

let stubCount = 0;
for (const file of files) {
  const content = readFileSync(file, "utf8");
  for (const marker of STUB_MARKERS) {
    let index = content.indexOf(marker);
    while (index !== -1) {
      stubCount++;
      const snippet = content.slice(Math.max(0, index - 40), index + 120).replace(/\s+/g, " ");
      console.error(`stub found: ${file} に "${marker}" … ${snippet}`);
      index = content.indexOf(marker, index + marker.length);
    }
  }
}
if (stubCount > 0) {
  throw new Error(
    `解決できなかった import のスタブが ${stubCount} 件あります。依存の宣言漏れ（optional な peer 等）を疑ってください`,
  );
}
console.log(`bundle ok: JS ${files.length} 件に未解決 import のスタブなし`);
