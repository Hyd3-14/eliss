// retex 同梱の wasi.js（ADR 0001）のうち、tex-worker.ts が使う部分だけの型。
// 実体は scripts/retex-assets.mjs がこのフォルダへ置く。

export interface File {
  size: number;
  mtime: bigint;
  bytes(): Uint8Array<ArrayBuffer>;
}

export class FileSystem {
  missing: ((path: string) => boolean) | null;
  add(path: string, data: Uint8Array, fetch?: undefined, size?: undefined, mtime?: bigint): void;
  mkdirs(path: string): void;
  /** ファイルでもフォルダでも、path にあるものを外す */
  remove(path: string): void;
  files(path: string): Iterable<[path: string, file: File]>;
  read(path: string): Uint8Array<ArrayBuffer> | undefined;
  /** File か、フォルダ。missing は呼ばない */
  lookup(path: string): unknown;
}

export class Wasi {
  constructor(options: {
    fs: FileSystem;
    args: string[];
    env: Record<string, string>;
    stdout: (bytes: Uint8Array) => void;
    stderr: (bytes: Uint8Array) => void;
  });
  imports(): WebAssembly.Imports;
  /** 実行を始めるまでは null */
  memory: WebAssembly.Memory | null;
  nextFd: number;
  fds: Map<number, { node?: unknown; path?: string }>;
  /** モジュールのメモリから文字列を読む */
  string(ptr: number, len: number): string;
  start(instance: WebAssembly.Instance): number;
  resume(instance: WebAssembly.Instance, image: Uint8Array, nextFd: number): number;
}
