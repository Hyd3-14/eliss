/**
 * カスタムテンプレート（マイテンプレート）のデータ操作、JSON 書き出し／読み込み、
 * 信頼境界検証、および永続化（IndexedDB `templates` ストア + localStorage/メモリ フォールバック）。
 */

import {
  binaryTypeOf,
  IMAGE_TYPES,
  PDF_TYPE,
  MAIN_FILE,
  TEX_MAIN_FILE,
  engineOf,
  type Engine,
  type Files,
} from "./files";
import type { Locale } from "./i18n";
import { TEMPLATES_STORE_NAME, openProjectsDb, type ProjectTemplate } from "./projects";

export const TEMPLATES_FALLBACK_KEY = "eliss-web:templates:fallback";
export const TEMPLATE_FORMAT_VERSION = 1;
export const TEMPLATE_FILE_EXTENSION = ".eliss-template.json";
export const MAX_TEMPLATE_FILES = 200;
export const MAX_TEMPLATE_SINGLE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_TEMPLATE_TOTAL_BYTES = 10 * 1024 * 1024;
export const MAX_TEMPLATE_NAME_LENGTH = 120;

const ALLOWED_BINARY_MIMES = new Set([...Object.values(IMAGE_TYPES), PDF_TYPE]);
const encoder = new TextEncoder();

export interface ExportedTemplate {
  formatVersion: typeof TEMPLATE_FORMAT_VERSION;
  name: string;
  engine: Engine;
  mainFile: string;
  files: Files;
}

export type TemplateImportErrorCode =
  | "invalid-json"
  | "invalid-format"
  | "unsupported-version"
  | "invalid-name"
  | "invalid-engine"
  | "invalid-files"
  | "invalid-path"
  | "too-many-files"
  | "file-too-large"
  | "total-too-large"
  | "invalid-image"
  | "invalid-main-file";

export type TemplateImportResult =
  | {
      ok: true;
      value: {
        name: string;
        engine: Engine;
        mainFile: string;
        files: Files;
      };
    }
  | {
      ok: false;
      code: TemplateImportErrorCode;
      detail?: string;
    };

export interface TemplateStore {
  getAll(): Promise<ProjectTemplate[]>;
  get(id: string): Promise<ProjectTemplate | undefined>;
  put(template: ProjectTemplate): Promise<void>;
  delete(id: string): Promise<void>;
}

/** `.review/` 配下（コメントや著者情報）を除外したファイル群のコピーを返す */
export function stripReviewFiles(files: Files): Files {
  const out: Files = {};
  for (const [path, content] of Object.entries(files)) {
    if (path === ".review" || path.startsWith(".review/")) continue;
    out[path] = content;
  }
  return out;
}

export function isUserTemplateId(id: string): boolean {
  return id.startsWith("user:");
}

export function createUserTemplateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `user:${crypto.randomUUID()}`;
  }
  return `user:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function resolveTemplateName(template: ProjectTemplate, locale: Locale): string {
  return typeof template.name === "string" ? template.name : template.name[locale];
}

function cloneTemplate(template: ProjectTemplate): ProjectTemplate {
  return {
    ...template,
    name: typeof template.name === "string" ? template.name : { ...template.name },
    files: { ...template.files },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUserTemplateRecord(value: unknown): value is ProjectTemplate {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    isUserTemplateId(value.id) &&
    value.builtIn === false &&
    typeof value.name === "string" &&
    (value.engine === "typst" || value.engine === "tex") &&
    typeof value.mainFile === "string" &&
    isPlainObject(value.files) &&
    Object.values(value.files).every((v) => typeof v === "string")
  );
}

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** 外部入力のパスを検証する。問題があれば理由文字列を返す */
export function validateTemplatePath(path: string): string | undefined {
  if (path === "") return "empty path";
  if (path.startsWith("/")) return path;
  if (/^[a-zA-Z]:/.test(path)) return path;
  if (path.includes("\\")) return path;
  if (path.includes("\0")) return path;
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return path;
  if (segments.some((s) => s.toLowerCase() === ".git")) return path;
  return undefined;
}

function validateBinaryDataUrl(path: string, content: string): boolean {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]*)$/.exec(content);
  if (!match) return false;
  const mime = match[1]?.toLowerCase() ?? "";
  if (!ALLOWED_BINARY_MIMES.has(mime)) return false;
  const expectedMime = binaryTypeOf(path);
  return expectedMime === undefined || mime === expectedMime;
}

/** 外部 JSON からパースしたオブジェクトを信頼境界で検証する */
export function validateTemplateImport(raw: unknown): TemplateImportResult {
  if (!isPlainObject(raw)) {
    return { ok: false, code: "invalid-format" };
  }
  if (raw.formatVersion !== TEMPLATE_FORMAT_VERSION) {
    return {
      ok: false,
      code: "unsupported-version",
      detail: String(raw.formatVersion ?? ""),
    };
  }
  if (typeof raw.name !== "string") {
    return { ok: false, code: "invalid-name" };
  }
  const name = raw.name.trim();
  if (name === "" || name.length > MAX_TEMPLATE_NAME_LENGTH) {
    return { ok: false, code: "invalid-name" };
  }
  if (raw.engine !== "typst" && raw.engine !== "tex") {
    return { ok: false, code: "invalid-engine", detail: String(raw.engine ?? "") };
  }
  if (!isPlainObject(raw.files)) {
    return { ok: false, code: "invalid-files" };
  }

  const entries = Object.entries(raw.files);
  if (entries.length === 0) {
    return { ok: false, code: "invalid-files" };
  }

  const files: Files = {};
  let fileCount = 0;
  let totalBytes = 0;

  for (const [path, content] of entries) {
    const badPath = validateTemplatePath(path);
    if (badPath !== undefined) {
      return { ok: false, code: "invalid-path", detail: badPath };
    }
    if (typeof content !== "string") {
      return { ok: false, code: "invalid-files", detail: path };
    }
    if (path === ".review" || path.startsWith(".review/")) {
      continue;
    }
    fileCount += 1;
    if (fileCount > MAX_TEMPLATE_FILES) {
      return { ok: false, code: "too-many-files", detail: String(MAX_TEMPLATE_FILES) };
    }
    const bytes = utf8ByteLength(content);
    if (bytes > MAX_TEMPLATE_SINGLE_FILE_BYTES) {
      return { ok: false, code: "file-too-large", detail: path };
    }
    totalBytes += bytes;
    if (totalBytes > MAX_TEMPLATE_TOTAL_BYTES) {
      return { ok: false, code: "total-too-large" };
    }
    if (binaryTypeOf(path) !== undefined && !validateBinaryDataUrl(path, content)) {
      return { ok: false, code: "invalid-image", detail: path };
    }
    files[path] = content;
  }

  if (typeof raw.mainFile !== "string" || validateTemplatePath(raw.mainFile) !== undefined) {
    return { ok: false, code: "invalid-main-file", detail: String(raw.mainFile ?? "") };
  }
  if (!Object.hasOwn(files, raw.mainFile)) {
    return { ok: false, code: "invalid-main-file", detail: raw.mainFile };
  }
  if (engineOf(raw.mainFile) !== raw.engine) {
    return { ok: false, code: "invalid-main-file", detail: raw.mainFile };
  }

  return {
    ok: true,
    value: {
      name,
      engine: raw.engine,
      mainFile: raw.mainFile,
      files,
    },
  };
}

export function parseTemplateJson(jsonText: string): TemplateImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, code: "invalid-json" };
  }
  return validateTemplateImport(parsed);
}

export function sanitizeTemplateFilename(name: string): string {
  const withoutControls = [...name.trim()]
    .map((ch) => (ch.charCodeAt(0) < 0x20 ? "-" : ch))
    .join("");
  const cleaned = withoutControls
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\.+$/g, "")
    .replace(/-+/g, "-");
  return `${cleaned || "template"}${TEMPLATE_FILE_EXTENSION}`;
}

export function exportTemplateJson(
  template: ProjectTemplate,
  locale: Locale,
): { filename: string; content: string } {
  const name = resolveTemplateName(template, locale);
  const payload: ExportedTemplate = {
    formatVersion: TEMPLATE_FORMAT_VERSION,
    name,
    engine: template.engine,
    mainFile: template.mainFile,
    files: stripReviewFiles(template.files),
  };
  return {
    filename: sanitizeTemplateFilename(name),
    content: JSON.stringify(payload, null, 2),
  };
}

/** preferredEntry がコンパイルできればそれ、無ければ main.typ、main.tex の順で決める */
export function resolveMainFileFromFiles(
  files: Files,
  preferredEntry?: string,
): {
  engine: Engine;
  mainFile: string;
} {
  if (preferredEntry && Object.hasOwn(files, preferredEntry)) {
    const detected = engineOf(preferredEntry);
    if (detected) return { engine: detected, mainFile: preferredEntry };
  }
  if (Object.hasOwn(files, MAIN_FILE)) return { engine: "typst", mainFile: MAIN_FILE };
  if (Object.hasOwn(files, TEX_MAIN_FILE)) return { engine: "tex", mainFile: TEX_MAIN_FILE };
  const fallback = Object.keys(files).find((path) => engineOf(path) !== undefined);
  if (fallback) return { engine: engineOf(fallback)!, mainFile: fallback };
  return { engine: "typst", mainFile: MAIN_FILE };
}

export function buildTemplateFromFiles(
  name: string,
  sourceFiles: Files,
  options: {
    id?: string;
    entry?: string;
    now?: number;
  } = {},
): ProjectTemplate {
  const files = stripReviewFiles(sourceFiles);
  const { engine, mainFile } = resolveMainFileFromFiles(files, options.entry);
  const now = options.now ?? Date.now();
  return {
    id: options.id ?? createUserTemplateId(),
    builtIn: false,
    name: name.trim(),
    engine,
    mainFile,
    files,
    createdAt: now,
    updatedAt: now,
  };
}

export function createMemoryTemplateStore(initial: readonly ProjectTemplate[] = []): TemplateStore {
  const map = new Map<string, ProjectTemplate>();
  for (const tpl of initial) map.set(tpl.id, cloneTemplate(tpl));
  return {
    async getAll() {
      return [...map.values()].map(cloneTemplate);
    },
    async get(id) {
      const found = map.get(id);
      return found ? cloneTemplate(found) : undefined;
    },
    async put(template) {
      map.set(template.id, cloneTemplate(template));
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

export function createStorageFallbackTemplateStore(storage: Storage): TemplateStore {
  const readAll = (): ProjectTemplate[] => {
    try {
      const raw = storage.getItem(TEMPLATES_FALLBACK_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isUserTemplateRecord) : [];
    } catch {
      return [];
    }
  };
  const writeAll = (templates: readonly ProjectTemplate[]) => {
    storage.setItem(TEMPLATES_FALLBACK_KEY, JSON.stringify(templates));
  };
  return {
    async getAll() {
      return readAll();
    },
    async get(id) {
      return readAll().find((tpl) => tpl.id === id);
    },
    async put(template) {
      const all = readAll().filter((tpl) => tpl.id !== template.id);
      all.push(cloneTemplate(template));
      writeAll(all);
    },
    async delete(id) {
      writeAll(readAll().filter((tpl) => tpl.id !== id));
    },
  };
}

export function createIndexedDbTemplateStore(factory: IDBFactory): TemplateStore {
  let dbPromise: Promise<IDBDatabase> | undefined;
  const getDb = () => {
    if (!dbPromise) dbPromise = openProjectsDb(factory);
    return dbPromise;
  };
  const run = async <T>(
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TEMPLATES_STORE_NAME, mode);
      const req = op(tx.objectStore(TEMPLATES_STORE_NAME));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    });
  };
  return {
    async getAll() {
      const rows = await run<unknown[]>("readonly", (store) => store.getAll());
      return Array.isArray(rows) ? rows.filter(isUserTemplateRecord) : [];
    },
    async get(id) {
      const row = await run<unknown>("readonly", (store) => store.get(id));
      return isUserTemplateRecord(row) ? row : undefined;
    },
    async put(template) {
      await run("readwrite", (store) => store.put(cloneTemplate(template)));
    },
    async delete(id) {
      await run("readwrite", (store) => store.delete(id));
    },
  };
}

let cachedDefaultTemplateStore: TemplateStore | undefined;

export function getDefaultTemplateStore(): TemplateStore {
  if (cachedDefaultTemplateStore) return cachedDefaultTemplateStore;
  if (typeof indexedDB !== "undefined") {
    cachedDefaultTemplateStore = createIndexedDbTemplateStore(indexedDB);
  } else if (typeof localStorage !== "undefined") {
    cachedDefaultTemplateStore = createStorageFallbackTemplateStore(localStorage);
  } else {
    cachedDefaultTemplateStore = createMemoryTemplateStore();
  }
  return cachedDefaultTemplateStore;
}

export function sortUserTemplates(templates: readonly ProjectTemplate[]): ProjectTemplate[] {
  return [...templates].sort((a, b) => {
    const ta = a.updatedAt ?? a.createdAt ?? 0;
    const tb = b.updatedAt ?? b.createdAt ?? 0;
    if (ta !== tb) return tb - ta;
    return a.id.localeCompare(b.id);
  });
}

export async function listUserTemplates(
  store: TemplateStore = getDefaultTemplateStore(),
): Promise<ProjectTemplate[]> {
  return sortUserTemplates(await store.getAll());
}

export async function saveUserTemplate(
  name: string,
  files: Files,
  options: {
    entry?: string;
    overwriteId?: string;
    store?: TemplateStore;
    now?: number;
  } = {},
): Promise<ProjectTemplate> {
  const store = options.store ?? getDefaultTemplateStore();
  const now = options.now ?? Date.now();
  const existing = options.overwriteId ? await store.get(options.overwriteId) : undefined;
  const template = buildTemplateFromFiles(name, files, {
    id: existing?.id,
    entry: options.entry,
    now,
  });
  if (existing?.createdAt !== undefined) {
    template.createdAt = existing.createdAt;
  }
  await store.put(template);
  return template;
}

export async function renameUserTemplate(
  id: string,
  name: string,
  options: { store?: TemplateStore; now?: number } = {},
): Promise<ProjectTemplate | undefined> {
  if (!isUserTemplateId(id)) return undefined;
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  const store = options.store ?? getDefaultTemplateStore();
  const existing = await store.get(id);
  if (!existing) return undefined;
  const updated: ProjectTemplate = {
    ...cloneTemplate(existing),
    name: trimmed,
    updatedAt: options.now ?? Date.now(),
  };
  await store.put(updated);
  return updated;
}

export async function duplicateTemplate(
  source: ProjectTemplate,
  copyName: string,
  options: { store?: TemplateStore; now?: number } = {},
): Promise<ProjectTemplate> {
  const store = options.store ?? getDefaultTemplateStore();
  const now = options.now ?? Date.now();
  const template: ProjectTemplate = {
    id: createUserTemplateId(),
    builtIn: false,
    name: copyName.trim(),
    engine: source.engine,
    mainFile: source.mainFile,
    files: stripReviewFiles(source.files),
    createdAt: now,
    updatedAt: now,
  };
  await store.put(template);
  return template;
}

export async function deleteUserTemplate(
  id: string,
  options: { store?: TemplateStore } = {},
): Promise<boolean> {
  if (!isUserTemplateId(id)) return false;
  const store = options.store ?? getDefaultTemplateStore();
  await store.delete(id);
  return true;
}
