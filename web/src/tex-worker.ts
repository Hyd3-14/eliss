import { TLNET_PATH_PREFIX, TLNET_SNAPSHOT_DATE } from "../worker/constants.ts";
import type { Files } from "./files";
import { loadCache, sameCache, saveCache, type CacheEntry } from "./tex-cache";
import { fetchViaSab, fetchViaXhr, type FetchRequest } from "./tex-fetch";
import { FileSystem, Wasi } from "./vendor/retex/wasi.js";

/**
 * retex を1回ずつ回す専用 Worker。呼び出し側は tex.ts。
 * tex.ts を import すると Worker の参照が循環してビルドできないため、
 * レコードは変換せずに送り、解釈は tex.ts に任せる。
 */

export interface CompileRequest {
  files: Files;
  entry: string;
  /** cross-origin isolated なページでだけ渡る。無ければ同期 XHR で取得する */
  fetchBuffer?: SharedArrayBuffer;
}

export type WorkerReply =
  | { kind: "record"; record: Record<string, unknown> }
  | { kind: "download"; file: string }
  | ({ kind: "fetch" } & FetchRequest)
  | { kind: "result"; pdf?: Uint8Array; error?: string };

const REPOSITORY = `${TLNET_PATH_PREFIX}${TLNET_SNAPSHOT_DATE}`;
const PROJECT_DIR = "/work";
const CACHE_DIR = "/cache";

let modulePromise: Promise<WebAssembly.Module> | undefined;
let cache: CacheEntry[] | undefined;

function reply(message: WorkerReply): void {
  self.postMessage(message);
}

async function loadModule(): Promise<WebAssembly.Module> {
  const response = await fetch(new URL("./vendor/retex/retex.wasm", import.meta.url));
  if (!response.ok) throw new Error(`retex.wasm を取得できません（HTTP ${response.status}）`);
  return WebAssembly.compile(await response.arrayBuffer());
}

function getModule(): Promise<WebAssembly.Module> {
  modulePromise ??= loadModule().catch((error: unknown) => {
    // 失敗を保持すると以後の編集でも直らないため、次回はやり直せるようにする
    modulePromise = undefined;
    throw error;
  });
  return modulePromise;
}

async function compile({ files, entry, fetchBuffer }: CompileRequest): Promise<WorkerReply> {
  const module = await getModule();
  const saved = (cache ??= await loadCache(REPOSITORY));

  const fs = new FileSystem();
  for (const dir of ["/home", CACHE_DIR, PROJECT_DIR]) fs.mkdirs(dir);
  for (const { path, data, mtime } of saved) fs.add(path, data, undefined, undefined, mtime);
  const encoder = new TextEncoder();
  for (const [path, source] of Object.entries(files)) {
    fs.add(`${PROJECT_DIR}/${path}`, encoder.encode(source));
  }

  let error: string | undefined;
  fs.missing = (path) => {
    if (!path.startsWith(`${REPOSITORY}/`)) return false;
    reply({ kind: "download", file: path.slice(REPOSITORY.length + 1) });
    try {
      const bytes = fetchBuffer
        ? fetchViaSab(fetchBuffer, path, (request) => reply({ kind: "fetch", ...request }))
        : fetchViaXhr(path);
      if (bytes === null) return false;
      fs.add(path, bytes);
      return true;
    } catch (cause) {
      error = (cause as Error).message;
      throw cause;
    }
  };

  let output: string | undefined;
  let pending = "";
  const stdoutDecoder = new TextDecoder();
  const stdout = (bytes: Uint8Array) => {
    const lines = (pending + stdoutDecoder.decode(bytes, { stream: true })).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      // TeX の \write18 などが混ざっても、レコード以外の行は読み飛ばす
      if (!line.startsWith("{")) continue;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (record.type === "finished") output = String(record.output);
      reply({ kind: "record", record });
    }
  };
  let stderr = "";
  const stderrDecoder = new TextDecoder();

  const wasi = new Wasi({
    fs,
    args: ["retex", "--color=never", "--message-format=json", entry],
    env: {
      HOME: "/home",
      PWD: PROJECT_DIR,
      RETEX_CACHE: CACHE_DIR,
      RETEX_REPOSITORY: REPOSITORY,
      PATH: "/usr/bin:/bin",
    },
    stdout,
    stderr: (bytes) => {
      stderr += stderrDecoder.decode(bytes, { stream: true });
    },
  });
  try {
    // retex.snapshot を空にしてプリアンブルイメージを無効にする（ADR 0003）
    const imports = { ...wasi.imports(), retex: { snapshot: () => {} } };
    const code = wasi.start(await WebAssembly.instantiate(module, imports));
    if (output === undefined) error ??= `retex が終了コード ${code} で終わりました\n${stderr}`;
  } catch (cause) {
    error ??= cause instanceof Error ? cause.message : String(cause);
  }

  // 途中で失敗しても、入ったパッケージは次の実行で続きから使える（ABI.md）
  cache = Array.from(fs.files(CACHE_DIR), ([path, file]) => ({
    path,
    data: file.bytes().subarray(0, file.size),
    mtime: file.mtime,
  }));
  if (!sameCache(saved, cache)) await saveCache(cache, REPOSITORY);

  const pdf = output === undefined ? undefined : fs.read(`${PROJECT_DIR}/${output}`);
  return { kind: "result", pdf, error };
}

self.onmessage = async (event: MessageEvent<CompileRequest>) => {
  try {
    reply(await compile(event.data));
  } catch (error) {
    reply({ kind: "result", error: error instanceof Error ? error.message : String(error) });
  }
};
