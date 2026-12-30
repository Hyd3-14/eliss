/**
 * retex に渡す引数・出力・ファイル操作の境界検証（tex-worker.ts から使う）。
 * wasi.js は公式アーカイブの固定ファイルで直せないため、import 関数を包んで守る。
 */

import type { File, FileSystem, Wasi } from "./vendor/retex/wasi.js";

const PROJECT_DIR = "/work";
const CACHE_DIR = "/cache";

/** 前のプロジェクトの生成物を、次のプロジェクトから読めないようにする */
export function resetProject(host: FileSystem): void {
  host.remove(PROJECT_DIR);
  host.remove("/home");
  host.mkdirs("/home");
}

/** `./` を付け、先頭が `-` の名前を retex のフラグにしない */
export function entryArgument(entry: string): string {
  const name = entry.slice(entry.lastIndexOf("/") + 1);
  if (!name || name.includes("\\") || name.includes("..")) {
    throw new Error(`コンパイルできないファイル名です: ${entry}`);
  }
  return `./${name}`;
}

/** retex が名乗った出力を読む。作業フォルダ直下の PDF 以外は受け取らない */
export function readPdf(host: FileSystem, cwd: string, output: string): Uint8Array | undefined {
  const name = output.startsWith("./") ? output.slice(2) : output;
  if (name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error(`出力のファイル名が不正です: ${output}`);
  }
  const bytes = host.read(`${cwd}/${name}`);
  if (bytes && String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") {
    throw new Error(`出力が PDF ではありません: ${output}`);
  }
  return bytes;
}

export interface CacheSnapshot {
  path: string;
  file: File;
  size: number;
}

// retex がパッケージを足すたびに書き直す索引。これ以外の既存ファイル（本体・format）は守る
const REWRITABLE =
  /^\/cache\/(kpse\/[^/]+\.idx|texlive\/\d+\/(installed\.tsv|texmf-(dist|var)\/ls-R|texmf-var\/fonts\/map\/pdftex\/updmap\/pdftex\.map))$/;

/** コンパイル前にある /cache のファイル。この後に作られるものは自由に書ける */
export function snapshotCache(host: FileSystem): CacheSnapshot[] {
  return Array.from(host.files(CACHE_DIR))
    .filter(([path]) => !REWRITABLE.test(path))
    .map(([path, file]) => ({ path, file, size: file.size }));
}

export function isCacheIntact(host: FileSystem, snapshot: readonly CacheSnapshot[]): boolean {
  return snapshot.every(({ path, file, size }) => host.lookup(path) === file && file.size === size);
}

const EACCES = 2; // WASI の errno
const O_CREAT = 1;
const O_TRUNC = 8;
const RIGHT_FD_WRITE = 64n;

type Imports = Record<string, (...args: never[]) => number | undefined>;

/** snapshot のファイルへの書き込み・削除・改名を EACCES で拒否する */
export function protectFiles(
  imports: WebAssembly.Imports,
  wasi: Wasi,
  host: FileSystem,
  snapshot: readonly CacheSnapshot[],
  onDenied: () => void,
): WebAssembly.Imports {
  const kept = new Set<unknown>(snapshot.map(({ file }) => file));
  const original = imports.wasi_snapshot_preview1 as unknown as Imports;
  const at = (fd: number, ptr: number, len: number) => {
    const rel = wasi.string(ptr, len);
    return rel.startsWith("/") ? rel : `${wasi.fds.get(fd)?.path}/${rel}`;
  };
  const isKept = (path: string) => kept.has(host.lookup(path));
  // フォルダごと動かせば中のファイルも失われる
  const holdsKept = (path: string) =>
    isKept(path) || Array.from(host.files(path)).some(([, file]) => kept.has(file));
  const guard = (name: string, denied: (...args: any[]) => boolean) => {
    const call = original[name] as (...args: any[]) => number | undefined;
    return (...args: any[]) => {
      if (!denied(...args)) return call(...args);
      onDenied();
      return EACCES;
    };
  };
  return {
    ...imports,
    wasi_snapshot_preview1: {
      ...original,
      path_open: guard(
        "path_open",
        (fd, _, ptr, len, oflags: number, rights: bigint) =>
          ((oflags & (O_CREAT | O_TRUNC)) !== 0 || (rights & RIGHT_FD_WRITE) !== 0n) &&
          isKept(at(fd, ptr, len)),
      ),
      fd_write: guard("fd_write", (fd) => kept.has(wasi.fds.get(fd)?.node)),
      fd_filestat_set_size: guard("fd_filestat_set_size", (fd) => kept.has(wasi.fds.get(fd)?.node)),
      path_unlink_file: guard("path_unlink_file", (fd, ptr, len) => isKept(at(fd, ptr, len))),
      path_rename: guard(
        "path_rename",
        (fd, ptr, len, fd2, ptr2, len2) =>
          holdsKept(at(fd, ptr, len)) || holdsKept(at(fd2, ptr2, len2)),
      ),
    },
  };
}
