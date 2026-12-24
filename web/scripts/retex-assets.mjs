// retex.wasm と wasi.js を公式アーカイブから src/vendor/retex/ へ置く Vite プラグイン。
// 版とチェックサムの正は tools/retex-node/README.md。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "2.11.0";
const ARCHIVE_URL = `https://gitlab.com/api/v4/projects/87761629/packages/generic/retex/${VERSION}/retex-wasm-${VERSION}.tar.gz`;
const ARCHIVE_SHA256 = "3b167981ea48a72546b249c2dc342da3a379ef7103208089fb0b842c4e7a8d7f";
const FILES = {
  "retex.wasm": "5905a868d90411526d381ef1c1975b53083bc1198942bd7010e9062bbf915255",
  "wasi.js": "0bcdabfa2a67975da6884373df8f6044413345e4681f690967b4b4ecb22aeaf4",
};
const DEST = fileURLToPath(new URL("../src/vendor/retex/", import.meta.url));

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function placed() {
  return Object.entries(FILES).every(([name, hash]) => {
    const path = join(DEST, name);
    return existsSync(path) && sha256(readFileSync(path)) === hash;
  });
}

async function ensureRetexAssets() {
  if (placed()) return;
  const response = await fetch(ARCHIVE_URL);
  if (!response.ok) {
    throw new Error(`retex の取得に失敗しました（HTTP ${response.status}）: ${ARCHIVE_URL}`);
  }
  const archive = Buffer.from(await response.arrayBuffer());
  if (sha256(archive) !== ARCHIVE_SHA256) {
    throw new Error(`retex のアーカイブの SHA-256 が固定値と一致しません: ${ARCHIVE_URL}`);
  }
  const work = mkdtempSync(join(tmpdir(), "eliss-retex-"));
  try {
    const archivePath = join(work, "retex.tar.gz");
    writeFileSync(archivePath, archive);
    mkdirSync(DEST, { recursive: true });
    const names = Object.keys(FILES).map((name) => `retex-wasm-${VERSION}/${name}`);
    execFileSync("tar", ["-xzf", archivePath, "-C", DEST, "--strip-components=1", ...names]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (!placed()) throw new Error("展開した retex のファイルが固定した SHA-256 と一致しません");
}

/** build・dev・cf build のどの入口でも、モジュール解決より先に配置を済ませる */
export function retexAssets() {
  return { name: "eliss:retex-assets", config: ensureRetexAssets };
}
