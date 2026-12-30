import { dirOf, normalizePath, resolvePath, type Files } from "./files";
import { createFetchBuffer, fetchMirror, replyChunk, type MirrorFile } from "./tex-fetch";
import type { CompileRequest, WorkerReply } from "./tex-worker";
import type { CompileOutcome, Diagnostic } from "./typst";

/**
 * ブラウザ内の Web Worker で .tex をコンパイルする層。
 * 実行は tex-worker.ts が持ち、ここは呼び出し口とレコードの解釈を持つ。
 */

export interface TexProgress {
  /** パッケージの取得中（download）か、組版中（compile）か */
  stage: "download" | "compile";
  /** 取得中または読み込み中のファイル */
  file?: string;
  /** 何回目の組版か */
  pass?: number;
  /** この回で組み終えたページ数 */
  pages?: number;
  /** format の作成中など、retex からの補足 */
  note?: string;
}

type RetexRecord = Record<string, unknown>;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

/** コンパイルした原稿の場所。診断のパスを Files のキーへ戻すのに使う */
export interface SourceLocation {
  entry: string;
  files: Files;
}

/**
 * retex は entry のディレクトリからの相対パスを返す。
 * プロジェクトにあるファイルだけを戻し、パッケージ内のファイル名はそのまま残す
 */
function projectPath(file: string, location?: SourceLocation): string {
  const resolved = location && resolvePath(dirOf(location.entry), file);
  if (resolved !== undefined && Object.hasOwn(location!.files, resolved)) return resolved;
  return normalizePath(file);
}

/** retex の diagnostic レコードを読み替える。知らないフィールドは捨てる */
export function diagnosticFromRecord(record: RetexRecord, location?: SourceLocation): Diagnostic {
  return {
    severity: text(record.severity) ?? "error",
    path: projectPath(text(record.file) ?? "", location),
    line: count(record.line),
    column: count(record.column),
    endColumn: count(record.end_column),
    message: [text(record.message) ?? "", ...texts(record.notes), ...texts(record.help)].join("\n"),
  };
}

export function progressFromRecord(record: RetexRecord): TexProgress {
  return {
    stage: "compile",
    file: text(record.file),
    pass: count(record.pass),
    pages: count(record.pages),
    note: text(record.note),
  };
}

function errorDiagnostic(message: string): Diagnostic {
  return { severity: "error", path: "", message };
}

/** 結果が無いのに診断も無い、という無言の失敗は返さない */
export function outcomeFromRecords(
  records: readonly RetexRecord[],
  pdf?: Uint8Array,
  error?: string,
  location?: SourceLocation,
): CompileOutcome {
  const diagnostics = records
    .filter((r) => r.type === "diagnostic")
    .map((r) => diagnosticFromRecord(r, location));
  if (error !== undefined) {
    diagnostics.push(errorDiagnostic(`コンパイルの実行に失敗しました: ${error}`));
  }
  const failed = () => diagnostics.some((d) => d.severity === "error");
  if (pdf === undefined && !failed()) {
    diagnostics.push(errorDiagnostic("PDF が生成されませんでした"));
  }
  const finished = records.find((r) => r.type === "finished");
  return { pdf, diagnostics, hasError: failed() || finished?.status !== "ok" };
}

export interface TexCompileOptions {
  /** 最初に読む原稿（既定: main.tex） */
  entry?: string;
  onProgress?: (progress: TexProgress) => void;
}

export type CompileTex = (files: Files, options?: TexCompileOptions) => Promise<CompileOutcome>;

function run(
  worker: Worker,
  files: Files,
  { entry = "main.tex", onProgress }: TexCompileOptions,
): Promise<CompileOutcome> {
  return new Promise((resolve, reject) => {
    const fetchBuffer = globalThis.crossOriginIsolated ? createFetchBuffer() : undefined;
    const records: RetexRecord[] = [];
    let current: { path: string; file: Promise<MirrorFile> } | undefined;

    worker.onmessage = async ({ data }: MessageEvent<WorkerReply>) => {
      switch (data.kind) {
        case "record":
          records.push(data.record);
          if (data.record.type === "progress") onProgress?.(progressFromRecord(data.record));
          break;
        case "download":
          onProgress?.({ stage: "download", file: data.file });
          break;
        case "fetch":
          // 2チャンク目以降の要求では、取得済みの内容を使い回す
          if (current?.path !== data.path || data.offset === 0) {
            current = { path: data.path, file: fetchMirror(data.path) };
          }
          replyChunk(fetchBuffer!, await current.file, data.offset);
          break;
        case "result":
          resolve(outcomeFromRecords(records, data.pdf, data.error, { entry, files }));
      }
    };
    worker.onerror = (event) => reject(new Error(event.message || "Worker が停止しました"));
    worker.postMessage({ files, entry, fetchBuffer } satisfies CompileRequest);
  });
}

export function createTexCompiler(createWorker: () => Worker): CompileTex {
  let worker: Worker | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  return (files, options = {}) => {
    const result = queue.then(async () => {
      try {
        worker ??= createWorker();
        return await run(worker, files, options);
      } catch (error) {
        // 落ちた Worker を使い回すと以後も失敗するため、次回は作り直す
        worker?.terminate();
        worker = undefined;
        return outcomeFromRecords([], undefined, String(error));
      }
    });
    queue = result;
    return result;
  };
}

/** 失敗しても throw せず、診断として返す。同時に呼ばれた分は順番に実行する */
export const compileTex = createTexCompiler(
  () => new Worker(new URL("./tex-worker.ts", import.meta.url), { type: "module" }),
);
