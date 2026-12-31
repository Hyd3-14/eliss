/**
 * リロード時の再コンパイルを避けるためのコンパイル結果キャッシュ（IndexedDB）。
 *
 * プロジェクト ID とエントリごとに、入力ファイル群のコンテンツハッシュに紐づく
 * 最新の PDF バイト列と診断情報を保存する。`.review/` 配下のレビューコメントは
 * コンパイル出力へ影響しないためハッシュ計算から除外する。
 *
 * プロジェクト本体（`eliss-web:projects`）とは別 DB に分離し、キャッシュの破損や
 * ストレージ制限が原稿保存へ波及しないようにする。
 */

import type { Engine, Entry, Files } from "./files";
import type { Diagnostic } from "./typst";

export const COMPILE_CACHE_DB_NAME = "eliss-web:compile-cache";
export const COMPILE_CACHE_DB_VERSION = 1;
export const COMPILE_CACHE_STORE_NAME = "entries";
export const COMPILE_CACHE_PROJECT_INDEX = "byProject";
export const COMPILE_CACHE_VERSION = 1;
export const DEFAULT_CACHE_PROJECT_ID = "__default__";

export interface CompileCacheRecord {
  /** `${projectId}::${entry}` */
  key: string;
  projectId: string;
  entry: string;
  engine: Engine;
  hash: string;
  pdf: Uint8Array;
  diagnostics: Diagnostic[];
  hasError: boolean;
  updatedAt: number;
}

export interface CompileCacheStore {
  /** false のときはハッシュ計算とキャッシュ参照を丸ごとスキップする（IndexedDB 非対応環境など） */
  readonly enabled?: boolean;
  get(key: string): Promise<CompileCacheRecord | undefined>;
  put(record: CompileCacheRecord): Promise<void>;
  deleteByProject(projectId: string): Promise<void>;
}

export function normalizeCacheProjectId(projectId?: string): string {
  return projectId && projectId.length > 0 ? projectId : DEFAULT_CACHE_PROJECT_ID;
}

export function compileCacheKey(projectId: string | undefined, entry: string): string {
  return `${normalizeCacheProjectId(projectId)}::${entry}`;
}

/** `.review/` 配下はレビュー用メタデータのためコンパイル入力ハッシュから除外する */
export function isCompileInputPath(path: string): boolean {
  return path !== ".review" && !path.startsWith(".review/");
}

/**
 * コンパイル対象ファイル群・エントリ・エンジン・キャッシュ世代から
 * 決定論的な SHA-256 ハッシュ（16 進 64 文字）を算出する。
 * Web Crypto が使えない環境では undefined を返し、呼び出し側で通常コンパイルへ落とす。
 */
export async function computeCompileHash(
  files: Files,
  entry: Entry,
  engine: Engine,
): Promise<string | undefined> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle ||
    typeof crypto.subtle.digest !== "function"
  ) {
    return undefined;
  }
  try {
    const parts: string[] = [`v=${COMPILE_CACHE_VERSION}`, `engine=${engine}`, `entry=${entry}`];
    const paths = Object.keys(files).filter(isCompileInputPath).sort();
    for (const path of paths) {
      const content = files[path] ?? "";
      parts.push(`${path.length}:${path}\0${content.length}:${content}`);
    }
    const bytes = new TextEncoder().encode(parts.join("\0"));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

function isDiagnostic(value: unknown): value is Diagnostic {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Partial<Diagnostic>;
  return (
    typeof d.severity === "string" &&
    typeof d.path === "string" &&
    typeof d.message === "string" &&
    (d.line === undefined || typeof d.line === "number") &&
    (d.column === undefined || typeof d.column === "number") &&
    (d.endLine === undefined || typeof d.endLine === "number") &&
    (d.endColumn === undefined || typeof d.endColumn === "number")
  );
}

function extractPdfBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) {
    return value.byteLength > 0 ? new Uint8Array(value) : undefined;
  }
  if (value instanceof ArrayBuffer) {
    return value.byteLength > 0 ? new Uint8Array(value) : undefined;
  }
  return undefined;
}

export function normalizeCompileCacheRecord(value: unknown): CompileCacheRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const rec = value as Partial<CompileCacheRecord>;
  const pdf = extractPdfBytes(rec.pdf);
  if (
    typeof rec.key !== "string" ||
    typeof rec.projectId !== "string" ||
    typeof rec.entry !== "string" ||
    (rec.engine !== "typst" && rec.engine !== "tex") ||
    typeof rec.hash !== "string" ||
    rec.hash.length === 0 ||
    !pdf ||
    !Array.isArray(rec.diagnostics) ||
    !rec.diagnostics.every(isDiagnostic) ||
    typeof rec.hasError !== "boolean" ||
    typeof rec.updatedAt !== "number"
  ) {
    return undefined;
  }
  return {
    key: rec.key,
    projectId: rec.projectId,
    entry: rec.entry,
    engine: rec.engine,
    hash: rec.hash,
    pdf,
    diagnostics: rec.diagnostics.map((d) => ({ ...d })),
    hasError: rec.hasError,
    updatedAt: rec.updatedAt,
  };
}

function cloneRecord(record: CompileCacheRecord): CompileCacheRecord {
  return {
    ...record,
    pdf: new Uint8Array(record.pdf),
    diagnostics: record.diagnostics.map((d) => ({ ...d })),
  };
}

export function createNoopCompileCacheStore(): CompileCacheStore {
  return {
    enabled: false,
    async get() {
      return undefined;
    },
    async put() {},
    async deleteByProject() {},
  };
}

export function createMemoryCompileCacheStore(): CompileCacheStore {
  const map = new Map<string, CompileCacheRecord>();
  return {
    async get(key) {
      const found = map.get(key);
      return found ? cloneRecord(found) : undefined;
    },
    async put(record) {
      map.set(record.key, cloneRecord(record));
    },
    async deleteByProject(projectId) {
      const normalized = normalizeCacheProjectId(projectId);
      for (const [key, rec] of map.entries()) {
        if (rec.projectId === normalized) map.delete(key);
      }
    },
  };
}

export function openCompileCacheDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(COMPILE_CACHE_DB_NAME, COMPILE_CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(COMPILE_CACHE_STORE_NAME)) {
        const store = db.createObjectStore(COMPILE_CACHE_STORE_NAME, { keyPath: "key" });
        store.createIndex(COMPILE_CACHE_PROJECT_INDEX, "projectId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

export function createIndexedDbCompileCacheStore(factory: IDBFactory): CompileCacheStore {
  let dbPromise: Promise<IDBDatabase> | undefined;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openCompileCacheDb(factory).catch((error) => {
        dbPromise = undefined;
        throw error;
      });
    }
    return dbPromise;
  };

  return {
    async get(key) {
      try {
        const db = await getDb();
        const raw = await new Promise<unknown>((resolve, reject) => {
          const tx = db.transaction(COMPILE_CACHE_STORE_NAME, "readonly");
          const req = tx.objectStore(COMPILE_CACHE_STORE_NAME).get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
        });
        return normalizeCompileCacheRecord(raw);
      } catch {
        return undefined;
      }
    },
    async put(record) {
      try {
        const db = await getDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(COMPILE_CACHE_STORE_NAME, "readwrite");
          const req = tx.objectStore(COMPILE_CACHE_STORE_NAME).put(cloneRecord(record));
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error ?? new Error("IndexedDB put failed"));
        });
      } catch {
        // 容量超過やアクセス不可でもコンパイル結果自体は有効なため握りつぶす
      }
    },
    async deleteByProject(projectId) {
      try {
        const db = await getDb();
        const normalized = normalizeCacheProjectId(projectId);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(COMPILE_CACHE_STORE_NAME, "readwrite");
          const store = tx.objectStore(COMPILE_CACHE_STORE_NAME);
          const index = store.index(COMPILE_CACHE_PROJECT_INDEX);
          const req = index.openCursor(IDBKeyRange.only(normalized));
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            cursor.delete();
            cursor.continue();
          };
          req.onerror = () => reject(req.error ?? new Error("IndexedDB cursor failed"));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
        });
      } catch {
        // キャッシュ削除に失敗してもプロジェクト削除の妨げにしない
      }
    },
  };
}

let cachedDefaultStore: CompileCacheStore | undefined;

export function getDefaultCompileCacheStore(): CompileCacheStore {
  if (cachedDefaultStore) return cachedDefaultStore;
  if (typeof indexedDB !== "undefined") {
    cachedDefaultStore = createIndexedDbCompileCacheStore(indexedDB);
  } else {
    cachedDefaultStore = createNoopCompileCacheStore();
  }
  return cachedDefaultStore;
}
