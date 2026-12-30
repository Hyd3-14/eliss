import { afterEach, describe, expect, it, vi } from "vitest";
import { createTexCompiler, outcomeFromRecords, type TexProgress } from "../src/tex";
import { loadCache, packCache, sameCache, saveCache, unpackCache } from "../src/tex-cache";
import {
  createFetchBuffer,
  fetchViaSab,
  fetchViaXhr,
  replyChunk,
  REPOSITORY,
} from "../src/tex-fetch";
import type { WorkerReply } from "../src/tex-worker";

const PDF = new TextEncoder().encode("%PDF-1.7");
const OK = { type: "finished", status: "ok", output: "main.pdf", version: 2 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("レコードから結果を組み立てる", () => {
  it("正常に終わったら PDF と空の診断を返す", () => {
    expect(outcomeFromRecords([{ type: "progress", pass: 1 }, OK], PDF)).toEqual({
      pdf: PDF,
      diagnostics: [],
      hasError: false,
    });
  });

  it("エラーを位置と補足付きの診断にし、知らないフィールドを捨てる", () => {
    const outcome = outcomeFromRecords(
      [
        {
          type: "diagnostic",
          severity: "error",
          message: "undefined command \\foo",
          file: "./chapters/a.tex",
          line: 3,
          column: 1,
          end_column: 18,
          notes: ["note"],
          help: ["check the spelling"],
          fixes: [{ replacement: "bar" }],
          future_field: { nested: true },
        },
        { ...OK, status: "errors" },
      ],
      PDF,
    );
    expect(outcome).toStrictEqual({
      pdf: PDF,
      diagnostics: [
        {
          severity: "error",
          path: "chapters/a.tex",
          line: 3,
          column: 1,
          endColumn: 18,
          message: "undefined command \\foo\nnote\ncheck the spelling",
        },
      ],
      hasError: true,
    });
  });

  it("位置の無い警告は、位置なしの診断にしてエラー扱いにしない", () => {
    const outcome = outcomeFromRecords(
      [{ type: "diagnostic", severity: "warning", message: "w", file: null, line: null }, OK],
      PDF,
    );
    expect(outcome.hasError).toBe(false);
    expect(outcome.diagnostics).toEqual([{ severity: "warning", path: "", message: "w" }]);
  });

  it("PDF も診断も無いまま終わったら、理由を診断で返す", () => {
    const outcome = outcomeFromRecords([], undefined);
    expect(outcome.hasError).toBe(true);
    expect(outcome.diagnostics).toHaveLength(1);
  });
});

function fakeWorker(replies: WorkerReply[]) {
  const worker = {
    onmessage: null as ((event: { data: WorkerReply }) => void) | null,
    onerror: null as ((event: { message: string }) => void) | null,
    postMessage: vi.fn(() => {
      for (const data of replies) worker.onmessage?.({ data });
    }),
    terminate: vi.fn(),
  };
  return worker;
}

describe("compileTex", () => {
  it("取得中と組版中の進捗を通知してから結果を返す", async () => {
    const worker = fakeWorker([
      { kind: "download", file: "archive/jlreq.tar.xz" },
      { kind: "record", record: { type: "progress", pass: 1, pages: 0, file: "main.tex" } },
      { kind: "record", record: OK },
      { kind: "result", pdf: PDF },
    ]);
    const progress: TexProgress[] = [];
    const compile = createTexCompiler(() => worker as unknown as Worker);
    const outcome = await compile({ "main.tex": "" }, { onProgress: (p) => progress.push(p) });
    // 開始の通知が先に1回届き、経過秒数をすぐ数え始められる
    expect(progress).toEqual([
      expect.objectContaining({ steps: [], packages: [] }),
      expect.objectContaining({ stage: "download", file: "archive/jlreq.tar.xz" }),
      expect.objectContaining({ stage: "compile", pass: 1, pages: 0, file: "main.tex" }),
    ]);
    expect(outcome).toEqual({ pdf: PDF, diagnostics: [], hasError: false });
  });

  it("Worker が落ちたら診断で返し、次のコンパイルは新しい Worker で行う", async () => {
    const broken = fakeWorker([]);
    broken.postMessage.mockImplementation(() => broken.onerror?.({ message: "boom" }));
    const healthy = fakeWorker([
      { kind: "record", record: OK },
      { kind: "result", pdf: PDF },
    ]);
    const workers = [broken, healthy];
    const compile = createTexCompiler(() => workers.shift() as unknown as Worker);
    const [first, second] = await Promise.all([compile({}), compile({})]);
    expect(first.hasError).toBe(true);
    expect(first.diagnostics[0].message).toContain("boom");
    expect(broken.terminate).toHaveBeenCalled();
    expect(second.hasError).toBe(false);
  });
});

const ENTRIES = [
  { path: "/cache/a.fmt", data: new Uint8Array([1, 2, 3]), mtime: 1_700_000_000_123_456_789n },
  { path: "/cache/空.idx", data: new Uint8Array(), mtime: 0n },
];

function fakeOpfs() {
  let stored: Blob | undefined;
  const handle = {
    getFile: async () => stored,
    createWritable: async () => ({
      write: async (blob: Blob) => {
        stored = blob;
      },
      close: async () => {},
    }),
  };
  const getFileHandle = async (_name: string, options?: { create?: boolean }) => {
    if (!stored && !options?.create) throw new DOMException("無い", "NotFoundError");
    return handle;
  };
  return { storage: { getDirectory: async () => ({ getFileHandle }) } };
}

describe("RETEX_CACHE の保存", () => {
  it("OPFS に保存した中身と更新時刻をそのまま読み戻す", async () => {
    vi.stubGlobal("navigator", fakeOpfs());
    expect(await loadCache("/tlnet/a")).toEqual([]);
    await saveCache(ENTRIES, "/tlnet/a");
    expect(await loadCache("/tlnet/a")).toEqual(ENTRIES);
  });

  it("別のスナップショットのキャッシュは使わない", async () => {
    const buffer = await packCache(ENTRIES, "/tlnet/a").arrayBuffer();
    expect(unpackCache(buffer, "/tlnet/b")).toEqual([]);
  });

  it("OPFS が使えなくても例外にせず、空で始める", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("navigator", {});
    await expect(saveCache(ENTRIES, "/tlnet/a")).resolves.toBeUndefined();
    expect(await loadCache("/tlnet/a")).toEqual([]);
  });

  it("更新時刻だけの違いも変更とみなす", () => {
    expect(sameCache(ENTRIES, [...ENTRIES])).toBe(true);
    expect(sameCache(ENTRIES, [ENTRIES[0], { ...ENTRIES[1], mtime: 1n }])).toBe(false);
    expect(sameCache(ENTRIES, ENTRIES.slice(1))).toBe(false);
  });
});

describe("ミラーからの同期取得", () => {
  const viaSab = (status: number, bytes: Uint8Array) => {
    const buffer = createFetchBuffer();
    return fetchViaSab(buffer, `${REPOSITORY}/x`, ({ offset }) =>
      replyChunk(buffer, { status, bytes }, offset),
    );
  };
  const viaXhr = (status: number, bytes: Uint8Array) => {
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        status = status;
        response = bytes.slice().buffer;
        open() {}
        send() {}
      },
    );
    return fetchViaXhr(`${REPOSITORY}/x`);
  };

  it.each([
    ["SharedArrayBuffer", viaSab],
    ["同期 XHR", viaXhr],
  ])("%s: 200 は中身、404 は無いファイル、他は失敗として扱う", (_name, get) => {
    const large = new Uint8Array(2 * 1024 * 1024 + 5).map((_, i) => i % 251);
    // 要素ごとの比較は遅いので Buffer で比べる
    expect(Buffer.compare(get(200, large)!, large)).toBe(0);
    expect(get(200, new Uint8Array())).toHaveLength(0);
    expect(get(404, new Uint8Array())).toBeNull();
    expect(() => get(500, new Uint8Array())).toThrow("HTTP 500");
  });
});

describe("サブディレクトリの entry", () => {
  const files = {
    "thesis/main.tex": "",
    "thesis/chapters/abstract.tex": "",
    "shared/x.tex": "",
  };
  const diagnostic = (file: string) => ({ type: "diagnostic", message: "m", file });

  it("entry のディレクトリからの相対パスを Files のキーへ戻し、外の名前は残す", async () => {
    const worker = fakeWorker([
      ...["main.tex", "./chapters/abstract.tex", "../shared/x.tex", "article.cls"].map((file) => ({
        kind: "record" as const,
        record: diagnostic(file),
      })),
      { kind: "record", record: diagnostic("../../outside.tex") },
      { kind: "result", pdf: PDF },
    ]);
    const compile = createTexCompiler(() => worker as unknown as Worker);
    const outcome = await compile(files, { entry: "thesis/main.tex" });
    expect(outcome.diagnostics.map((d) => d.path)).toEqual([
      "thesis/main.tex",
      "thesis/chapters/abstract.tex",
      "shared/x.tex",
      "article.cls",
      "../../outside.tex",
    ]);
  });
});
