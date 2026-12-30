import { dirOf, normalizePath, resolvePath, type Files } from "./files";
import { createFetchBuffer, fetchMirror, replyChunk, type MirrorFile } from "./tex-fetch";
import { count, initialProgress, reduceProgress, text, type TexProgress } from "./tex-progress";
import type { CompileRequest, WorkerReply } from "./tex-worker";
import type { CompileOutcome, Diagnostic } from "./typst";

export type { TexProgress };

/**
 * ブラウザ内の Web Worker で .tex をコンパイルする層。
 * 実行は tex-worker.ts が持ち、ここは呼び出し口とレコードの解釈を持つ。
 */

type RetexRecord = Record<string, unknown>;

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
  /** 変わると Worker が前のプロジェクトの作業領域を消す */
  projectId?: string;
  onProgress?: (progress: TexProgress) => void;
}

export type CompileTex = (files: Files, options?: TexCompileOptions) => Promise<CompileOutcome>;

function run(
  worker: Worker,
  files: Files,
  { entry = "main.tex", projectId, onProgress }: TexCompileOptions,
): Promise<CompileOutcome> {
  return new Promise((resolve, reject) => {
    const fetchBuffer = globalThis.crossOriginIsolated ? createFetchBuffer() : undefined;
    const records: RetexRecord[] = [];
    let current: { path: string; file: Promise<MirrorFile> } | undefined;

    let progress = initialProgress(Date.now());
    onProgress?.(progress);

    worker.onmessage = async ({ data }: MessageEvent<WorkerReply>) => {
      const next = reduceProgress(progress, data);
      if (next !== progress) onProgress?.((progress = next));
      switch (data.kind) {
        case "record":
          records.push(data.record);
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
    worker.postMessage({ files, entry, projectId, fetchBuffer } satisfies CompileRequest);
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
