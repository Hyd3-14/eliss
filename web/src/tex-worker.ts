import { TLNET_PATH_PREFIX } from "../worker/constants.ts";
import { dirOf, fileBytes, type Files } from "./files";
import { imageKey, matchingImage, runWithImage, type PreambleImage } from "./preamble-image";
import { loadCache, sameCache, saveCache, type CacheEntry } from "./tex-cache";
import {
  fetchViaSab,
  fetchViaXhr,
  isSafeMirrorPath,
  REPOSITORY,
  type FetchRequest,
} from "./tex-fetch";
import {
  entryArgument,
  isCacheIntact,
  protectFiles,
  readPdf,
  resetProject,
  snapshotCache,
} from "./tex-guard";
import { FileSystem, Wasi } from "./vendor/retex/wasi.js";

/**
 * retex を1回ずつ回す専用 Worker。呼び出し側は tex.ts。
 * tex.ts を import すると Worker の参照が循環してビルドできないため、
 * レコードは変換せずに送り、解釈は tex.ts に任せる。
 */

export interface CompileRequest {
  files: Files;
  entry: string;
  projectId?: string;
  /** cross-origin isolated なページでだけ渡る。無ければ同期 XHR で取得する */
  fetchBuffer?: SharedArrayBuffer;
}

export type WorkerReply =
  | { kind: "record"; record: Record<string, unknown> }
  | { kind: "download"; file: string }
  /** wasm とキャッシュを読み込んでから実行する（初回と、読み込みに失敗した後） */
  | { kind: "engine" }
  /** プリアンブルイメージのコピー。数百 MiB を写すため数秒かかることがある */
  | { kind: "image"; phase: "save" | "saved" | "restore" }
  /** 再開を諦めて最初から実行し直す */
  | { kind: "restart" }
  | ({ kind: "fetch" } & FetchRequest)
  | { kind: "result"; pdf?: Uint8Array; error?: string };

const PROJECT_DIR = "/work";
const CACHE_DIR = "/cache";
/** 再開した実行が次の再開のために残すファイル。消すのはホストの役目（ABI.md） */
const RESUME_STATE = "/.retex-resume";

let modulePromise: Promise<WebAssembly.Module> | undefined;
let cache: CacheEntry[] = [];
/** 再開には前回の補助ファイルと更新時刻が要るため、実行をまたいで持ち続ける */
let fs: FileSystem | undefined;
let project: Files = {};
let lastProjectId: string | undefined;
let image: PreambleImage | undefined;

/** 実行中に画面へ出すレコード。残り（診断と結果）は、やり直しに備えて実行後に送る */
const LIVE_RECORDS = new Set<unknown>(["progress", "package-download", "pass", "draft"]);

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

interface RunResult {
  /** 終了コード。例外で止まったときは無い */
  code?: number;
  output?: string;
  error?: string;
  records: Record<string, unknown>[];
}

/** 前回から変わった原稿だけを置き直す。更新時刻が変わるとプリアンブルイメージが使えなくなる */
function syncProject(target: FileSystem, files: Files): void {
  target.mkdirs(PROJECT_DIR);
  for (const path of Object.keys(project)) {
    if (!Object.hasOwn(files, path)) target.remove(`${PROJECT_DIR}/${path}`);
  }
  for (const [path, source] of Object.entries(files)) {
    if (project[path] !== source) target.add(`${PROJECT_DIR}/${path}`, fileBytes(path, source));
  }
  project = files;
}

async function compile({
  files,
  entry,
  projectId,
  fetchBuffer,
}: CompileRequest): Promise<WorkerReply> {
  if (!fs || !modulePromise) reply({ kind: "engine" });
  const module = await getModule();
  if (!fs) {
    cache = await loadCache(REPOSITORY);
    fs = new FileSystem();
    for (const dir of ["/home", CACHE_DIR]) fs.mkdirs(dir);
    for (const { path, data, mtime } of cache) fs.add(path, data, undefined, undefined, mtime);
  }
  const host = fs;
  if (projectId !== lastProjectId) {
    resetProject(host);
    project = {};
    image = undefined;
    lastProjectId = projectId;
  }
  const kept = snapshotCache(host);
  syncProject(host, files);

  let fetchError: string | undefined;
  host.missing = (path) => {
    if (!isSafeMirrorPath(path, REPOSITORY)) return false;
    reply({ kind: "download", file: path.slice(REPOSITORY.length + 1) });
    try {
      const bytes = fetchBuffer
        ? fetchViaSab(fetchBuffer, path, (request) => reply({ kind: "fetch", ...request }))
        : fetchViaXhr(path);
      if (bytes === null) return false;
      host.add(path, bytes);
      return true;
    } catch (cause) {
      fetchError = (cause as Error).message;
      throw cause;
    }
  };

  // retex は相対パスを実行ディレクトリから解決するので、latexmk -cd と同じく entry の場所で回す
  const dir = dirOf(entry);
  const cwd = dir ? `${PROJECT_DIR}/${dir}` : PROJECT_DIR;
  const args = ["retex", "--color=never", "--message-format=json", entryArgument(entry)];
  const env = {
    HOME: "/home",
    PWD: cwd,
    RETEX_CACHE: CACHE_DIR,
    RETEX_REPOSITORY: REPOSITORY,
    PATH: "/usr/bin:/bin",
  };
  const key = imageKey(args, env, Object.keys(files));

  let resumed = false;
  let denied = false;
  const run = async (from?: PreambleImage): Promise<RunResult> => {
    const result: RunResult = { records: [] };
    denied = false;
    fetchError = undefined;
    if (from) {
      resumed = true;
      reply({ kind: "image", phase: "restore" });
    } else {
      // 終了コード 76 の再開は続きなので、最初からの実行に落ちたときだけ知らせる
      if (resumed) reply({ kind: "restart" });
      image = undefined;
      host.remove(RESUME_STATE);
    }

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
        if (record.type === "finished") result.output = String(record.output);
        if (LIVE_RECORDS.has(record.type)) reply({ kind: "record", record });
        else result.records.push(record);
      }
    };
    let stderr = "";
    const stderrDecoder = new TextDecoder();

    const wasi = new Wasi({
      fs: host,
      args,
      env,
      stdout,
      stderr: (bytes) => {
        stderr += stderrDecoder.decode(bytes, { stream: true });
      },
    });
    const snapshot = () => {
      reply({ kind: "image", phase: "save" });
      try {
        const memory = new Uint8Array(wasi.memory!.buffer).slice();
        image = { module, key, memory, nextFd: wasi.nextFd };
      } catch (cause) {
        // イメージは高速化だけのものなので、メモリが足りなくてもコンパイルは続ける
        console.warn("プリアンブルイメージを保存できませんでした", cause);
      }
      reply({ kind: "image", phase: "saved" });
    };
    try {
      const guarded = protectFiles(wasi.imports(), wasi, host, kept, () => (denied = true));
      const imports = { ...guarded, retex: { snapshot } };
      const instance = await WebAssembly.instantiate(module, imports);
      result.code = from ? wasi.resume(instance, from.memory, from.nextFd) : wasi.start(instance);
      if (result.output === undefined) {
        result.error = `retex が終了コード ${result.code} で終わりました\n${stderr}`;
      }
    } catch (cause) {
      result.error = cause instanceof Error ? cause.message : String(cause);
    }
    result.error = fetchError ?? result.error;
    return result;
  };

  const { code, output, error, records } = await runWithImage(
    matchingImage(image, module, key),
    run,
  );
  // やり直しになった実行の診断は、最後の実行と重なるので送らない
  for (const record of records) reply({ kind: "record", record });
  let pdf: Uint8Array | undefined;
  let outputError: string | undefined;
  try {
    if (output !== undefined) pdf = readPdf(host, cwd, output);
  } catch (cause) {
    outputError = (cause as Error).message;
  }

  host.remove(RESUME_STATE);
  host.remove(TLNET_PATH_PREFIX);
  if (code !== 0 && code !== 1) {
    // 異常終了で壊れたかもしれない補助ファイルを、次の実行へ持ち越さない
    host.remove(PROJECT_DIR);
    project = {};
  }

  // ガードを抜けて既存のキャッシュが変わっていたら保存せず、次回は保存済みから読み直す
  if (!isCacheIntact(host, kept)) {
    fs = undefined;
    project = {};
    image = undefined;
    return { kind: "result", pdf, error: outputError ?? error };
  }

  // 中断した実行の書きかけは、保護すると直せず失敗し続けるので、空にして取り直す
  if (denied && code !== 0) {
    fs = undefined;
    project = {};
    image = undefined;
    cache = [];
    await saveCache(cache, REPOSITORY);
    return { kind: "result", pdf, error: outputError ?? error };
  }

  // 途中で失敗しても、入ったパッケージは次の実行で続きから使える（ABI.md）
  const saved = cache;
  cache = Array.from(host.files(CACHE_DIR), ([path, file]) => ({
    path,
    data: file.bytes().subarray(0, file.size),
    mtime: file.mtime,
  }));
  if (!sameCache(saved, cache)) await saveCache(cache, REPOSITORY);

  return { kind: "result", pdf, error: outputError ?? error };
}

self.onmessage = async (event: MessageEvent<CompileRequest>) => {
  try {
    reply(await compile(event.data));
  } catch (error) {
    reply({ kind: "result", error: error instanceof Error ? error.message : String(error) });
  }
};
