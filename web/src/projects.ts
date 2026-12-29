/**
 * ローカル複数プロジェクトの管理と永続化（IndexedDB + localStorage/メモリ フォールバック）。
 *
 * 既存の単一プロジェクト保存（`eliss-web:project` / `eliss-web:main.typ`）は消さずに、
 * 初回読み込み時にプロジェクト一覧へ非破壊で移行する。
 */

import {
  type Engine,
  type Files,
  type Project,
  LEGACY_STORAGE_KEY,
  MAIN_FILE,
  STORAGE_KEY,
  TEX_MAIN_FILE,
  engineOf,
  loadProject,
} from "./files";
import sampleTexSource from "./sample.tex?raw";
import sampleTypSource from "./sample.typ?raw";
import cssTypSource from "./templates/css.typ?raw";
import scisTypSource from "./templates/scis.typ?raw";

export const PROJECTS_DB_NAME = "eliss-web:projects";
export const PROJECTS_DB_VERSION = 2;
export const PROJECTS_STORE_NAME = "projects";
export const TEMPLATES_STORE_NAME = "templates";
export const PROJECTS_FALLBACK_KEY = "eliss-web:projects:fallback";
export const ACTIVE_PROJECT_ID_KEY = "eliss-web:active-project-id";

export type BuiltInTemplateId = "typst-paper" | "tex-paper" | "css-paper" | "scis-paper";
export type TemplateId = string;

export interface ProjectTemplate {
  id: string;
  builtIn: boolean;
  name: string | { ja: string; en: string };
  engine: Engine;
  mainFile: string;
  defaultTitle?: { ja: string; en: string };
  files: Files;
  createdAt?: number;
  updatedAt?: number;
}

export interface ProjectRemote {
  owner: string;
  repo: string;
  branch: string;
  /** モノレポ内の対象サブディレクトリ（先頭・末尾スラッシュなし）。未設定はリポジトリルート */
  rootPath?: string;
  baseCommit: string;
  baseShas: Record<string, string>;
  /** GitHub tree に存在するが未読み込みのパス（対象外拡張子・5MB 超・非 UTF-8） */
  unloadedPaths?: string[];
  /** files() 内は LF に統一しつつ、SHA 計算・commit 送信時に CRLF へ戻す純 CRLF パス */
  crlfPaths?: string[];
  /** 改行混在ファイルの「取り込み時 LF 正規化後 SHA」。未編集の間は baseShas を維持する */
  mixedEolShas?: Record<string, string>;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x200b && code <= 0x200d) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;

/**
 * モノレポのサブディレクトリ指定を検証・正規化する。
 * 空文字は undefined（ルート扱い）。先頭/末尾スラッシュ・絶対パス・`..`・`.`・`.git`・
 * バックスラッシュ・連続スラッシュ・制御文字（C0/C1/ゼロ幅）を拒否する。
 */
export function normalizeRemoteRootPath(value: string): string | undefined {
  if (hasControlChar(value)) {
    throw new Error("Invalid rootPath: control characters are not allowed");
  }
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (trimmed.includes("\\")) {
    throw new Error("Invalid rootPath: backslashes are not allowed");
  }
  if (trimmed.startsWith("/") || WINDOWS_DRIVE_RE.test(trimmed)) {
    throw new Error("Invalid rootPath: absolute paths are not allowed");
  }
  if (trimmed.endsWith("/")) {
    throw new Error("Invalid rootPath: trailing slash is not allowed");
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === ".." || seg.toLowerCase() === ".git") {
      throw new Error(`Invalid rootPath segment: "${seg}"`);
    }
  }
  return segments.join("/");
}

export interface ProjectRecord {
  id: string;
  title: string;
  engine: Engine;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  project: Project;
  remote?: ProjectRemote;
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: "typst-paper",
    builtIn: true,
    name: { ja: "Typst 論文", en: "Typst paper" },
    engine: "typst",
    mainFile: MAIN_FILE,
    defaultTitle: { ja: "新しい Typst 論文", en: "New Typst paper" },
    files: { [MAIN_FILE]: sampleTypSource },
  },
  {
    id: "tex-paper",
    builtIn: true,
    name: { ja: "LaTeX 論文", en: "LaTeX paper" },
    engine: "tex",
    mainFile: TEX_MAIN_FILE,
    defaultTitle: { ja: "新しい LaTeX 論文", en: "New LaTeX paper" },
    files: { [TEX_MAIN_FILE]: sampleTexSource },
  },
  {
    id: "css-paper",
    builtIn: true,
    name: { ja: "CSS 論文", en: "CSS paper" },
    engine: "typst",
    mainFile: MAIN_FILE,
    defaultTitle: { ja: "新しい CSS 論文", en: "New CSS paper" },
    files: { [MAIN_FILE]: cssTypSource },
  },
  {
    id: "scis-paper",
    builtIn: true,
    name: { ja: "SCIS 論文", en: "SCIS paper" },
    engine: "typst",
    mainFile: MAIN_FILE,
    defaultTitle: { ja: "新しい SCIS 論文", en: "New SCIS paper" },
    files: { [MAIN_FILE]: scisTypSource },
  },
];

export function getTemplate(id: TemplateId): ProjectTemplate {
  return PROJECT_TEMPLATES.find((tpl) => tpl.id === id) ?? PROJECT_TEMPLATES[0]!;
}

/** 最近開いた順（降順）に並べる。同時刻なら updatedAt 降順、id 昇順 */
export function sortProjectsByLastOpened(records: readonly ProjectRecord[]): ProjectRecord[] {
  return [...records].sort((a, b) => {
    if (a.lastOpenedAt !== b.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

/** 原稿のタイトル指定があれば抽出し、無ければ fallback を返す */
export function inferProjectTitle(project: Project, fallback: string): string {
  const mainTyp = project.files[MAIN_FILE] ?? "";
  const typMatch = /#set\s+document\s*\([^)]*\btitle\s*:\s*"([^"]+)"/.exec(mainTyp);
  if (typMatch?.[1]?.trim()) return typMatch[1].trim();
  const mainTex = project.files[TEX_MAIN_FILE] ?? "";
  const texMatch = /\\title\{([^}]+)\}/.exec(mainTex);
  if (texMatch?.[1]?.trim()) return texMatch[1].trim();
  return fallback;
}

function createProjectId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `proj-${crypto.randomUUID()}`;
  }
  return `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function projectEngineOf(project: Project): Engine {
  const entry = project.entry ?? project.active;
  const detected = engineOf(entry);
  if (detected) return detected;
  if (Object.hasOwn(project.files, MAIN_FILE)) return "typst";
  if (Object.hasOwn(project.files, TEX_MAIN_FILE)) return "tex";
  return "typst";
}

function cloneProject(project: Project): Project {
  return {
    files: { ...project.files },
    active: project.active,
    ...(project.entry ? { entry: project.entry } : {}),
  };
}

export function cloneRemote(remote: ProjectRemote | undefined): ProjectRemote | undefined {
  if (!remote) return undefined;
  return {
    owner: remote.owner,
    repo: remote.repo,
    branch: remote.branch,
    ...(remote.rootPath ? { rootPath: remote.rootPath } : {}),
    baseCommit: remote.baseCommit,
    baseShas: { ...remote.baseShas },
    ...(remote.unloadedPaths ? { unloadedPaths: [...remote.unloadedPaths] } : {}),
    ...(remote.crlfPaths ? { crlfPaths: [...remote.crlfPaths] } : {}),
    ...(remote.mixedEolShas ? { mixedEolShas: { ...remote.mixedEolShas } } : {}),
  };
}

function cloneRecord(record: ProjectRecord): ProjectRecord {
  const remote = cloneRemote(record.remote);
  return {
    ...record,
    project: cloneProject(record.project),
    ...(remote ? { remote } : {}),
  };
}

function isProjectRemote(value: unknown): value is ProjectRemote {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const rem = value as Partial<ProjectRemote>;
  if (
    typeof rem.owner !== "string" ||
    typeof rem.repo !== "string" ||
    typeof rem.branch !== "string" ||
    typeof rem.baseCommit !== "string" ||
    typeof rem.baseShas !== "object" ||
    rem.baseShas === null ||
    Array.isArray(rem.baseShas)
  ) {
    return false;
  }
  if (rem.rootPath !== undefined) {
    if (typeof rem.rootPath !== "string") return false;
    try {
      const normalized = normalizeRemoteRootPath(rem.rootPath);
      if (normalized !== rem.rootPath) return false;
    } catch {
      return false;
    }
  }
  if (
    rem.unloadedPaths !== undefined &&
    (!Array.isArray(rem.unloadedPaths) ||
      !rem.unloadedPaths.every((path) => typeof path === "string"))
  ) {
    return false;
  }
  if (
    rem.crlfPaths !== undefined &&
    (!Array.isArray(rem.crlfPaths) || !rem.crlfPaths.every((path) => typeof path === "string"))
  ) {
    return false;
  }
  if (
    rem.mixedEolShas !== undefined &&
    (typeof rem.mixedEolShas !== "object" ||
      rem.mixedEolShas === null ||
      Array.isArray(rem.mixedEolShas) ||
      !Object.values(rem.mixedEolShas).every((sha) => typeof sha === "string"))
  ) {
    return false;
  }
  return Object.values(rem.baseShas).every((sha) => typeof sha === "string");
}

function isProjectRecord(value: unknown): value is ProjectRecord {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Partial<ProjectRecord>;
  return (
    typeof rec.id === "string" &&
    typeof rec.title === "string" &&
    (rec.engine === "typst" || rec.engine === "tex") &&
    typeof rec.createdAt === "number" &&
    typeof rec.updatedAt === "number" &&
    typeof rec.lastOpenedAt === "number" &&
    typeof rec.project === "object" &&
    rec.project !== null &&
    typeof rec.project.files === "object" &&
    rec.project.files !== null &&
    typeof rec.project.active === "string" &&
    (rec.remote === undefined || isProjectRemote(rec.remote))
  );
}

/**
 * 既存の localStorage（単一プロジェクト）から初回移行用の ProjectRecord を作る。
 * localStorage 側の元データは消さない。
 */
export function buildMigratedProject(
  storage: Storage,
  defaultMain: string,
  defaultTitle: string,
  now: number,
  seedFiles?: (project: Project, isFresh: boolean) => Files,
): ProjectRecord {
  const isFresh =
    storage.getItem(STORAGE_KEY) === null && storage.getItem(LEGACY_STORAGE_KEY) === null;
  const loaded = loadProject(storage, defaultMain);
  const files = seedFiles ? seedFiles(loaded, isFresh) : loaded.files;
  const project: Project = {
    files: { ...files },
    active: Object.hasOwn(files, loaded.active) ? loaded.active : MAIN_FILE,
    ...(loaded.entry && Object.hasOwn(files, loaded.entry) ? { entry: loaded.entry } : {}),
  };
  return {
    id: createProjectId(),
    title: inferProjectTitle(project, defaultTitle),
    engine: projectEngineOf(project),
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    project,
  };
}

export interface ProjectStore {
  getAll(): Promise<ProjectRecord[]>;
  get(id: string): Promise<ProjectRecord | undefined>;
  put(record: ProjectRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

function createMemoryStore(initial: readonly ProjectRecord[] = []): ProjectStore {
  const map = new Map<string, ProjectRecord>();
  for (const rec of initial) map.set(rec.id, rec);
  return {
    async getAll() {
      return [...map.values()];
    },
    async get(id) {
      return map.get(id);
    },
    async put(record) {
      map.set(record.id, cloneRecord(record));
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

export function createStorageFallbackStore(storage: Storage): ProjectStore {
  const readAll = (): ProjectRecord[] => {
    try {
      const raw = storage.getItem(PROJECTS_FALLBACK_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isProjectRecord) : [];
    } catch {
      return [];
    }
  };
  const writeAll = (records: readonly ProjectRecord[]) => {
    storage.setItem(PROJECTS_FALLBACK_KEY, JSON.stringify(records));
  };
  return {
    async getAll() {
      return readAll();
    },
    async get(id) {
      return readAll().find((rec) => rec.id === id);
    },
    async put(record) {
      const all = readAll().filter((rec) => rec.id !== record.id);
      all.push(cloneRecord(record));
      writeAll(all);
    },
    async delete(id) {
      writeAll(readAll().filter((rec) => rec.id !== id));
    },
  };
}

export function openProjectsDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(PROJECTS_DB_NAME, PROJECTS_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE_NAME)) {
        db.createObjectStore(PROJECTS_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(TEMPLATES_STORE_NAME)) {
        db.createObjectStore(TEMPLATES_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

function createIndexedDbStore(factory: IDBFactory): ProjectStore {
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
      const tx = db.transaction(PROJECTS_STORE_NAME, mode);
      const req = op(tx.objectStore(PROJECTS_STORE_NAME));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    });
  };
  return {
    async getAll() {
      const rows = await run<unknown[]>("readonly", (store) => store.getAll());
      return Array.isArray(rows) ? rows.filter(isProjectRecord) : [];
    },
    async get(id) {
      const row = await run<unknown>("readonly", (store) => store.get(id));
      return isProjectRecord(row) ? row : undefined;
    },
    async put(record) {
      await run("readwrite", (store) => store.put(cloneRecord(record)));
    },
    async delete(id) {
      await run("readwrite", (store) => store.delete(id));
    },
  };
}

let cachedDefaultStore: ProjectStore | undefined;

export function getDefaultProjectStore(): ProjectStore {
  if (cachedDefaultStore) return cachedDefaultStore;
  if (typeof indexedDB !== "undefined") {
    cachedDefaultStore = createIndexedDbStore(indexedDB);
  } else if (typeof localStorage !== "undefined") {
    cachedDefaultStore = createStorageFallbackStore(localStorage);
  } else {
    cachedDefaultStore = createMemoryStore();
  }
  return cachedDefaultStore;
}

export async function listProjects(
  store: ProjectStore = getDefaultProjectStore(),
): Promise<ProjectRecord[]> {
  const records = await store.getAll();
  return sortProjectsByLastOpened(records);
}

export async function createProjectFromTemplate(
  template: ProjectTemplate,
  options: {
    title?: string;
    locale?: "ja" | "en";
    store?: ProjectStore;
    now?: number;
  } = {},
): Promise<ProjectRecord> {
  const store = options.store ?? getDefaultProjectStore();
  const locale = options.locale ?? "ja";
  const now = options.now ?? Date.now();
  const trimmed = options.title?.trim();
  const fallbackTitle =
    template.defaultTitle?.[locale] ??
    (typeof template.name === "string" ? template.name : template.name[locale]);
  const title = trimmed || fallbackTitle;
  const record: ProjectRecord = {
    id: createProjectId(),
    title,
    engine: template.engine,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    project: {
      files: { ...template.files },
      active: template.mainFile,
      entry: template.mainFile,
    },
  };
  await store.put(record);
  return record;
}

export async function openProject(
  id: string,
  options: { store?: ProjectStore; now?: number } = {},
): Promise<ProjectRecord | undefined> {
  const store = options.store ?? getDefaultProjectStore();
  const existing = await store.get(id);
  if (!existing) return undefined;
  const now = options.now ?? Date.now();
  const updated: ProjectRecord = {
    ...existing,
    lastOpenedAt: now,
    project: cloneProject(existing.project),
  };
  await store.put(updated);
  return updated;
}

export async function createProjectFromData(
  project: Project,
  options: {
    title: string;
    remote?: ProjectRemote;
    store?: ProjectStore;
    now?: number;
  },
): Promise<ProjectRecord> {
  const store = options.store ?? getDefaultProjectStore();
  const now = options.now ?? Date.now();
  const clonedProject = cloneProject(project);
  const remote = cloneRemote(options.remote);
  const record: ProjectRecord = {
    id: createProjectId(),
    title: options.title.trim() || inferProjectTitle(clonedProject, "Untitled"),
    engine: projectEngineOf(clonedProject),
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    project: clonedProject,
    ...(remote ? { remote } : {}),
  };
  await store.put(record);
  return record;
}

export async function saveProjectRecord(
  id: string,
  project: Project,
  options: { store?: ProjectStore; now?: number; remote?: ProjectRemote } = {},
): Promise<ProjectRecord | undefined> {
  const store = options.store ?? getDefaultProjectStore();
  const existing = await store.get(id);
  if (!existing) return undefined;
  const now = options.now ?? Date.now();
  const nextRemote = cloneRemote(options.remote ?? existing.remote);
  const updated: ProjectRecord = {
    ...existing,
    engine: projectEngineOf(project),
    updatedAt: now,
    project: cloneProject(project),
    ...(nextRemote ? { remote: nextRemote } : {}),
  };
  await store.put(updated);
  return updated;
}

export async function updateProjectRemote(
  id: string,
  remote: ProjectRemote,
  options: { store?: ProjectStore; now?: number } = {},
): Promise<ProjectRecord | undefined> {
  const store = options.store ?? getDefaultProjectStore();
  const existing = await store.get(id);
  if (!existing) return undefined;
  const now = options.now ?? Date.now();
  const updated: ProjectRecord = {
    ...existing,
    updatedAt: now,
    project: cloneProject(existing.project),
    remote: cloneRemote(remote),
  };
  await store.put(updated);
  return updated;
}

export async function renameProject(
  id: string,
  title: string,
  options: { store?: ProjectStore; now?: number } = {},
): Promise<ProjectRecord | undefined> {
  const trimmed = title.trim();
  if (!trimmed) return undefined;
  const store = options.store ?? getDefaultProjectStore();
  const existing = await store.get(id);
  if (!existing) return undefined;
  const now = options.now ?? Date.now();
  const updated: ProjectRecord = {
    ...existing,
    title: trimmed,
    updatedAt: now,
    project: cloneProject(existing.project),
  };
  await store.put(updated);
  return updated;
}

export async function deleteProject(
  id: string,
  options: { store?: ProjectStore } = {},
): Promise<void> {
  const store = options.store ?? getDefaultProjectStore();
  await store.delete(id);
}

/**
 * ストアが空なら既存の localStorage から移行して1件目を保存する。
 * 既にあれば最近開いた順に並べて返す。
 */
export async function ensureInitialProjects(
  storage: Storage,
  defaultMain: string,
  defaultTitle: string,
  options: {
    store?: ProjectStore;
    now?: number;
    seedFiles?: (project: Project, isFresh: boolean) => Files;
  } = {},
): Promise<ProjectRecord[]> {
  const store = options.store ?? getDefaultProjectStore();
  const existing = await listProjects(store);
  if (existing.length > 0) return existing;
  const migrated = buildMigratedProject(
    storage,
    defaultMain,
    defaultTitle,
    options.now ?? Date.now(),
    options.seedFiles,
  );
  await store.put(migrated);
  return [migrated];
}

export function readActiveProjectId(storage: Storage): string | undefined {
  try {
    return storage.getItem(ACTIVE_PROJECT_ID_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeActiveProjectId(storage: Storage, id: string | undefined): void {
  try {
    if (id) storage.setItem(ACTIVE_PROJECT_ID_KEY, id);
    else storage.removeItem(ACTIVE_PROJECT_ID_KEY);
  } catch {
    // 保存できなくても動作は止めない
  }
}
