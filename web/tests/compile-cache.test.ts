import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import {
  COMPILE_CACHE_PROJECT_INDEX,
  COMPILE_CACHE_STORE_NAME,
  compileCacheKey,
  computeCompileHash,
  createIndexedDbCompileCacheStore,
  createMemoryCompileCacheStore,
  normalizeCompileCacheRecord,
  type CompileCacheRecord,
  type CompileCacheStore,
} from "../src/compile-cache";
import { useCompiler } from "../src/hooks/use-compiler";
import { useProjectStore } from "../src/hooks/use-project-store";
import type { ProjectRepository } from "../src/project-repository";
import type { ProjectRecord } from "../src/projects";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { CompileOutcome } from "../src/typst";

const PDF_V1 = new Uint8Array([37, 80, 68, 70, 45, 49]); // %PDF-1
const PDF_V2 = new Uint8Array([37, 80, 68, 70, 45, 50]); // %PDF-2

function createFakeIdbFactory(): { factory: IDBFactory; rawStore: Map<string, unknown> } {
  const rawStore = new Map<string, unknown>();

  const makeReq = <T>(executor: () => T) => {
    const req: Partial<IDBRequest<T>> = {};
    queueMicrotask(() => {
      try {
        (req as { result: T }).result = executor();
        req.onsuccess?.(new Event("success"));
      } catch (error) {
        (req as { error: DOMException }).error = error as DOMException;
        req.onerror?.(new Event("error"));
      }
    });
    return req as IDBRequest<T>;
  };

  const factory = {
    open() {
      const openReq: Partial<IDBOpenDBRequest> = {};
      const objectStoreNames = {
        contains: (name: string) => name === COMPILE_CACHE_STORE_NAME,
      } as DOMStringList;

      const db = {
        objectStoreNames,
        createObjectStore() {
          return { createIndex() {} } as unknown as IDBObjectStore;
        },
        transaction(_name: string, _mode?: IDBTransactionMode) {
          const tx: Partial<IDBTransaction> = {};
          const finishTx = () => queueMicrotask(() => tx.oncomplete?.(new Event("complete")));
          const store = {
            get: (key: string) => makeReq(() => rawStore.get(key)),
            put: (value: CompileCacheRecord) =>
              makeReq(() => {
                rawStore.set(value.key, value);
                finishTx();
                return value.key;
              }),
            index: (indexName: string) => {
              if (indexName !== COMPILE_CACHE_PROJECT_INDEX) {
                throw new Error(`unexpected index: ${indexName}`);
              }
              return {
                openCursor: (range?: IDBKeyRange) => {
                  const targetProjectId = (range as unknown as { lower?: string })?.lower;
                  const keys = [...rawStore.entries()]
                    .filter(([, v]) => (v as CompileCacheRecord)?.projectId === targetProjectId)
                    .map(([k]) => k);
                  let i = 0;
                  const cursorReq: Partial<IDBRequest<IDBCursorWithValue | null>> = {};
                  const emit = () => {
                    queueMicrotask(() => {
                      if (i >= keys.length) {
                        (cursorReq as { result: null }).result = null;
                        cursorReq.onsuccess?.(new Event("success"));
                        finishTx();
                        return;
                      }
                      const key = keys[i]!;
                      (cursorReq as { result: IDBCursorWithValue }).result = {
                        delete() {
                          rawStore.delete(key);
                        },
                        continue() {
                          i += 1;
                          emit();
                        },
                      } as unknown as IDBCursorWithValue;
                      cursorReq.onsuccess?.(new Event("success"));
                    });
                  };
                  emit();
                  return cursorReq as IDBRequest<IDBCursorWithValue | null>;
                },
              };
            },
          };
          tx.objectStore = () => store as unknown as IDBObjectStore;
          return tx as IDBTransaction;
        },
      } as unknown as IDBDatabase;

      queueMicrotask(() => {
        (openReq as { result: IDBDatabase }).result = db;
        openReq.onupgradeneeded?.(new Event("upgradeneeded") as IDBVersionChangeEvent);
        openReq.onsuccess?.(new Event("success"));
      });
      return openReq as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return { factory, rawStore };
}

describe("computeCompileHash", () => {
  it("キー順の違いを吸収し、同一入力には同じハッシュを返す", async () => {
    const a = await computeCompileHash(
      { "main.typ": "= Hello", "chapters/a.typ": "A" },
      "main.typ",
      "typst",
    );
    const b = await computeCompileHash(
      { "chapters/a.typ": "A", "main.typ": "= Hello" },
      "main.typ",
      "typst",
    );
    expect(a).toBeTruthy();
    expect(a).toBe(b);
  });

  it(".review/ 配下の追加・編集はハッシュに影響しない", async () => {
    const base = await computeCompileHash({ "main.typ": "= Hello" }, "main.typ", "typst");
    const withReview = await computeCompileHash(
      {
        "main.typ": "= Hello",
        ".review/threads/thr-1.json": '{"id":"thr-1","body":"comment"}',
      },
      "main.typ",
      "typst",
    );
    expect(withReview).toBe(base);
  });

  it("原稿内容・画像・エントリ・エンジンのいずれかが変わるとハッシュが変わる", async () => {
    const base = await computeCompileHash(
      { "main.typ": "= Hello", "fig.png": "data:image/png;base64,AAA" },
      "main.typ",
      "typst",
    );
    const edited = await computeCompileHash(
      { "main.typ": "= Hello!", "fig.png": "data:image/png;base64,AAA" },
      "main.typ",
      "typst",
    );
    const imageChanged = await computeCompileHash(
      { "main.typ": "= Hello", "fig.png": "data:image/png;base64,BBB" },
      "main.typ",
      "typst",
    );
    const otherEntry = await computeCompileHash(
      { "main.typ": "= Hello", "fig.png": "data:image/png;base64,AAA" },
      "other.typ",
      "typst",
    );
    expect(edited).not.toBe(base);
    expect(imageChanged).not.toBe(base);
    expect(otherEntry).not.toBe(base);
  });

  it("Web Crypto が使えない環境でも例外を投げず undefined を返す", async () => {
    const original = globalThis.crypto;
    vi.stubGlobal("crypto", undefined);
    try {
      const hash = await computeCompileHash({ "main.typ": "= Hello" }, "main.typ", "typst");
      expect(hash).toBeUndefined();
    } finally {
      vi.stubGlobal("crypto", original);
    }
  });
});

describe("normalizeCompileCacheRecord / IndexedDB ストア", () => {
  it("破損データや空 PDF のレコードを弾く", () => {
    expect(normalizeCompileCacheRecord(null)).toBeUndefined();
    expect(normalizeCompileCacheRecord({ key: "k", pdf: new Uint8Array(0) })).toBeUndefined();
    expect(
      normalizeCompileCacheRecord({
        key: "p1::main.typ",
        projectId: "p1",
        entry: "main.typ",
        engine: "typst",
        hash: "abc",
        pdf: PDF_V1,
        diagnostics: [{ severity: 123 }],
        hasError: false,
        updatedAt: 1,
      }),
    ).toBeUndefined();
  });

  it("IndexedDB ストアで保存・取得・プロジェクト単位削除ができる", async () => {
    const { factory, rawStore } = createFakeIdbFactory();
    const originalKeyRange = globalThis.IDBKeyRange;
    vi.stubGlobal("IDBKeyRange", { only: (value: string) => ({ lower: value }) });
    try {
      const store = createIndexedDbCompileCacheStore(factory);
      const rec1: CompileCacheRecord = {
        key: compileCacheKey("proj-1", "main.typ"),
        projectId: "proj-1",
        entry: "main.typ",
        engine: "typst",
        hash: "hash-1",
        pdf: PDF_V1,
        diagnostics: [{ severity: "warning", path: "main.typ", message: "warn" }],
        hasError: false,
        updatedAt: 100,
      };
      const rec2: CompileCacheRecord = {
        key: compileCacheKey("proj-2", "main.tex"),
        projectId: "proj-2",
        entry: "main.tex",
        engine: "tex",
        hash: "hash-2",
        pdf: PDF_V2,
        diagnostics: [],
        hasError: false,
        updatedAt: 200,
      };

      await store.put(rec1);
      await store.put(rec2);

      const loaded = await store.get(rec1.key);
      expect(loaded?.hash).toBe("hash-1");
      expect(loaded?.pdf).toEqual(PDF_V1);
      expect(loaded?.diagnostics).toEqual(rec1.diagnostics);

      // 破損レコードが入っていても undefined を返す
      rawStore.set("broken", { key: "broken", pdf: "not-bytes" });
      expect(await store.get("broken")).toBeUndefined();

      await store.deleteByProject("proj-1");
      expect(await store.get(rec1.key)).toBeUndefined();
      expect((await store.get(rec2.key))?.hash).toBe("hash-2");
    } finally {
      vi.stubGlobal("IDBKeyRange", originalKeyRange);
    }
  });

  it("IndexedDB open に失敗しても例外を投げず undefined へフォールバックする", async () => {
    const failingFactory = {
      open() {
        const req: Partial<IDBOpenDBRequest> = {};
        queueMicrotask(() => {
          (req as { error: Error }).error = new Error("storage blocked");
          req.onerror?.(new Event("error"));
        });
        return req as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const store = createIndexedDbCompileCacheStore(failingFactory);
    await expect(store.get("proj-1::main.typ")).resolves.toBeUndefined();
    await expect(
      store.put({
        key: "proj-1::main.typ",
        projectId: "proj-1",
        entry: "main.typ",
        engine: "typst",
        hash: "h",
        pdf: PDF_V1,
        diagnostics: [],
        hasError: false,
        updatedAt: 1,
      }),
    ).resolves.toBeUndefined();
    await expect(store.deleteByProject("proj-1")).resolves.toBeUndefined();
  });
});

describe("useCompiler のキャッシュ統合", () => {
  it("リロード相当の再生成で未変更ファイルならコンパイラを起動せず PDF と診断を復元する", async () => {
    const cache = createMemoryCompileCacheStore();
    const compileTypst = vi.fn(async (): Promise<CompileOutcome> => ({
      pdf: PDF_V1,
      diagnostics: [{ severity: "warning", path: "main.typ", line: 2, message: "minor warning" }],
      hasError: false,
    }));

    const files = { "main.typ": "= Cached Title" };

    // 1回目: キャッシュミス → コンパイル実行してキャッシュ保存
    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const compiler = useCompiler(
            { files, entry: "main.typ", projectId: "proj-a" },
            { cache, compileTypst },
          );
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V1);
          });
          expect(compileTypst).toHaveBeenCalledTimes(1);
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });

    // 2回目（リロード + .review/ コメント追加）: キャッシュヒット → コンパイラは呼ばれない
    const filesWithReview = {
      ...files,
      ".review/threads/thr-1.json": '{"id":"thr-1","body":"looks good"}',
    };
    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const compiler = useCompiler(
            { files: filesWithReview, entry: "main.typ", projectId: "proj-a" },
            { cache, compileTypst },
          );
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V1);
          });
          expect(compileTypst).toHaveBeenCalledTimes(1);
          expect(compiler.diagnostics()).toEqual([
            { severity: "warning", path: "main.typ", line: 2, message: "minor warning" },
          ]);

          // 手動コンパイル（force: true）は未変更でも再コンパイルする
          compileTypst.mockResolvedValueOnce({ pdf: PDF_V2, diagnostics: [], hasError: false });
          compiler.triggerCompile({
            files: filesWithReview,
            entry: "main.typ",
            projectId: "proj-a",
            force: true,
          });
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V2);
          });
          expect(compileTypst).toHaveBeenCalledTimes(2);

          // 原稿変更時はキャッシュ不一致で再コンパイルされる
          compileTypst.mockResolvedValueOnce({ pdf: PDF_V1, diagnostics: [], hasError: false });
          compiler.triggerCompile({
            files: { "main.typ": "= Edited Title" },
            entry: "main.typ",
            projectId: "proj-a",
          });
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V1);
          });
          expect(compileTypst).toHaveBeenCalledTimes(3);

          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });
  });

  it("キャッシュ読み込みが例外を投げても通常コンパイルへフォールバックする", async () => {
    const brokenCache: CompileCacheStore = {
      async get() {
        throw new Error("corrupt store");
      },
      async put() {
        throw new Error("quota exceeded");
      },
      async deleteByProject() {},
    };
    const compileTypst = vi.fn(async (): Promise<CompileOutcome> => ({
      pdf: PDF_V1,
      diagnostics: [],
      hasError: false,
    }));

    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const compiler = useCompiler(
            { files: { "main.typ": "= Fallback" }, entry: "main.typ", projectId: "proj-err" },
            { cache: brokenCache, compileTypst },
          );
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V1);
          });
          expect(compileTypst).toHaveBeenCalledTimes(1);
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });
  });

  it("エラー終了したコンパイル結果はキャッシュせず、次回リロードで再コンパイルする", async () => {
    const cache = createMemoryCompileCacheStore();
    const compileTypst = vi
      .fn<() => Promise<CompileOutcome>>()
      .mockResolvedValueOnce({
        pdf: undefined,
        diagnostics: [{ severity: "error", path: "main.typ", message: "transient failure" }],
        hasError: true,
      })
      .mockResolvedValueOnce({
        pdf: PDF_V1,
        diagnostics: [],
        hasError: false,
      });

    const files = { "main.typ": "= Retry" };

    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const compiler = useCompiler(
            { files, entry: "main.typ", projectId: "proj-retry" },
            { cache, compileTypst },
          );
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.compileState()).toBe("error");
          });
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const compiler = useCompiler(
            { files, entry: "main.typ", projectId: "proj-retry" },
            { cache, compileTypst },
          );
          await vi.waitFor(() => {
            expect(compiler.compiling()).toBe(false);
            expect(compiler.pdf()?.bytes).toEqual(PDF_V1);
          });
          expect(compileTypst).toHaveBeenCalledTimes(2);
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });
  });

  it("プロジェクト削除時に該当プロジェクトのキャッシュを削除し、手動コンパイルは force: true を渡す", async () => {
    const deleteByProject = vi.fn(async () => {});
    const compileCache: CompileCacheStore = {
      async get() {
        return undefined;
      },
      async put() {},
      deleteByProject,
    };
    const triggerCompile = vi.fn();
    const record: ProjectRecord = {
      id: "proj-del",
      title: "Test",
      engine: "typst",
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
      project: { files: { "main.typ": "= A" }, active: "main.typ", entry: "main.typ" },
    };
    const repository: ProjectRepository = {
      list: async () => [],
      ensureInitial: async () => [record],
      create: async () => record,
      open: async () => record,
      save: async () => record,
      rename: async () => record,
      remove: vi.fn(async () => {}),
    };

    await new Promise<void>((resolve, reject) => {
      createRoot(async (dispose) => {
        try {
          const store = useProjectStore({
            initial: { files: { "main.typ": "= A" }, active: "main.typ", entry: "main.typ" },
            repository,
            compileCache,
            compiler: {
              triggerCompile,
              requested: () => ({
                files: { "main.typ": "= A" },
                entry: "main.typ",
                projectId: "proj-del",
              }),
            },
            settings: () => DEFAULT_SETTINGS,
            locale: () => "ja",
            setTab: () => {},
          });

          await vi.waitFor(() => {
            expect(store.storeReady()).toBe(true);
          });

          store.runManualCompile();
          expect(triggerCompile).toHaveBeenCalledWith(
            expect.objectContaining({
              entry: "main.typ",
              projectId: "proj-del",
              force: true,
            }),
          );

          await store.handleDeleteProject("proj-del");
          expect(repository.remove).toHaveBeenCalledWith("proj-del");
          expect(deleteByProject).toHaveBeenCalledWith("proj-del");

          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      });
    });
  });
});
