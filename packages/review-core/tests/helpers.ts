import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach } from "vitest";
import { main } from "../src/cli.ts";

export const PAPER = `= 論文

== 序論

対象の文章はここにある。
次の行は別の内容である。

== 結論

まとめの文章。
`;

export const SRC = fileURLToPath(new URL("../src/", import.meta.url));

// 利用者の git 設定（user.email など）に結果を左右させない
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "eliss-review-"));
  dirs.push(dir);
  return dir;
}

/** main.typ に PAPER を置いたプロジェクト */
export function project(text: string = PAPER): string {
  const dir = tempDir();
  writeFileSync(join(dir, "main.typ"), text, "utf8");
  return dir;
}

export function write(dir: string, path: string, content: string | Buffer): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/** CLI をプロセス内で実行する */
export function cli(
  dir: string,
  ...argv: string[]
): { code: number; stdout: string; stderr: string } {
  let stdout = "";
  let stderr = "";
  const code = main(["--project", dir, ...argv], {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  return { code, stdout, stderr };
}

/** --json の出力を読む。終了コードが 0 でなければ失敗にする */
export function json<T = any>(dir: string, ...argv: string[]): T {
  const result = cli(dir, "--json", ...argv);
  if (result.code !== 0) throw new Error(`exit ${result.code}: ${result.stderr}`);
  return JSON.parse(result.stdout) as T;
}

export function git(dir: string, ...args: string[]): void {
  execFileSync(
    "git",
    [
      "-C",
      dir,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { stdio: "ignore" },
  );
}

/** Node の型除去でエントリポイントを子プロセスとして動かす */
export function run(entry: "cli.ts" | "mcp.ts", args: string[], input = "") {
  return spawnSync(process.execPath, [join(SRC, entry), ...args], {
    input,
    encoding: "utf8",
    timeout: 30_000,
  });
}
