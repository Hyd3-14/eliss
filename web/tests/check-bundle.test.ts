import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkAssetSizes, DEFAULT_MAX_ASSET_BYTES } from "../scripts/check-bundle.mjs";

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "eliss-check-bundle-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("checkAssetSizes", () => {
  it("既定上限が 23 MiB (24,117,248 bytes) であること", () => {
    expect(DEFAULT_MAX_ASSET_BYTES).toBe(24_117_248);
  });

  it("全ファイルが上限以内なら ok: true を返す", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "small.js"), Buffer.alloc(1024));
    writeFileSync(join(dir, "assets", "exact.wasm"), Buffer.alloc(2048));

    const result = checkAssetSizes(dir, 2048);

    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.largest?.name).toBe("assets/exact.wasm");
    expect(result.largest?.bytes).toBe(2048);
  });

  it("上限を 1 byte でも超えるファイルがあれば ok: false と違反一覧を返す", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "ok.js"), Buffer.alloc(1024));
    writeFileSync(join(dir, "assets", "too-big.wasm"), Buffer.alloc(2049));

    const result = checkAssetSizes(dir, 2048);

    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.name).toBe("assets/too-big.wasm");
    expect(result.violations[0]?.bytes).toBe(2049);
  });
});
