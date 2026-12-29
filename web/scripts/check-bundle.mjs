// ビルド成果物を走査し、以下を検証する。
// 1. バンドラが解決できなかった import を実行時エラーのスタブに置き換えた痕跡がないこと
// 2. Cloudflare Workers Static Assets の単一ファイル 25 MiB 上限に対して
//    安全マージン付きの既定上限（23 MiB）を超えるアセットがないこと
// 実行: pnpm build の後に pnpm test:bundle
//
// 背景: @myriaddreamin/typst-ts-web-compiler（typst.ts の optional な peer）が
// 未インストールだったとき、ビルドは成功したのに動的 import がスタブ化され、
// 本番で初期化時に "Could not resolve ... Is it installed?" と失敗した。
// ビルドの終了コードでは検出できないため、成果物の文字列で検査する。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const outputDir = new URL("../.cloudflare/output/v1", import.meta.url).pathname;
const defaultAssetsDir = join(outputDir, "workers", "default", "assets");

const STUB_MARKERS = ["Could not resolve", "Is it installed"];
/** Workers Static Assets の単一ファイル上限は 25 MiB。超過前の検知用ガードとして 23 MiB を設定する */
export const DEFAULT_MAX_ASSET_BYTES = 23 * 1024 * 1024;
const MIB = 1024 * 1024;

export function formatMiB(bytes) {
  return `${(bytes / MIB).toFixed(2)} MiB`;
}

function collectFiles(dir, predicate = () => true) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      files.push(...collectFiles(path, predicate));
    } else if (predicate(entry)) {
      files.push(path);
    }
  }
  return files;
}

function collectJsFiles(dir) {
  return collectFiles(dir, (entry) => /\.(?:js|mjs)$/.test(entry));
}

export function checkAssetSizes(dir, maxBytes = DEFAULT_MAX_ASSET_BYTES) {
  const files = collectFiles(dir).map((path) => ({
    path,
    name: relative(dir, path),
    bytes: statSync(path).size,
  }));
  files.sort((a, b) => b.bytes - a.bytes);
  const violations = files.filter((file) => file.bytes > maxBytes);
  return {
    files,
    largest: files[0],
    maxBytes,
    violations,
    ok: violations.length === 0,
  };
}

function main() {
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

  const assetsDir = existsSync(defaultAssetsDir) ? defaultAssetsDir : outputDir;
  const maxBytes = process.env.MAX_ASSET_BYTES
    ? Number(process.env.MAX_ASSET_BYTES)
    : DEFAULT_MAX_ASSET_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error(`MAX_ASSET_BYTES が不正です: ${process.env.MAX_ASSET_BYTES}`);
  }
  const sizeReport = checkAssetSizes(assetsDir, maxBytes);
  const summaryTargets = sizeReport.files.slice(0, 3);
  for (const item of summaryTargets) {
    const margin = maxBytes - item.bytes;
    const status =
      margin >= 0
        ? `残り ${formatMiB(margin)} (${margin.toLocaleString("en-US")} bytes)`
        : `超過 ${formatMiB(-margin)} (${(-margin).toLocaleString("en-US")} bytes)`;
    console.log(
      `asset size: ${item.name} = ${item.bytes.toLocaleString("en-US")} bytes (${formatMiB(item.bytes)}) / 上限 ${formatMiB(maxBytes)}（${status}）`,
    );
  }
  if (!sizeReport.ok) {
    const detail = sizeReport.violations
      .map(
        (v) =>
          `${v.name}: ${v.bytes.toLocaleString("en-US")} bytes (${formatMiB(v.bytes)}) > ${maxBytes.toLocaleString("en-US")} bytes (${formatMiB(maxBytes)})`,
      )
      .join(", ");
    throw new Error(`単一アセットの上限を超えています: ${detail}`);
  }

  console.log(
    `bundle ok: JS ${files.length} 件に未解決 import のスタブなし / アセット ${sizeReport.files.length} 件が上限 ${formatMiB(maxBytes)} 以内`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
