import { describe, expect, test } from "vitest";
import { MAIN_FILE, TEX_MAIN_FILE } from "../src/files";
import {
  PROJECTS_DB_NAME,
  PROJECTS_DB_VERSION,
  PROJECTS_STORE_NAME,
  TEMPLATES_STORE_NAME,
  getTemplate,
  openProjectsDb,
  type ProjectRecord,
} from "../src/projects";
import {
  MAX_TEMPLATE_FILES,
  MAX_TEMPLATE_SINGLE_FILE_BYTES,
  MAX_TEMPLATE_TOTAL_BYTES,
  TEMPLATE_FORMAT_VERSION,
  buildTemplateFromFiles,
  createMemoryTemplateStore,
  deleteUserTemplate,
  duplicateTemplate,
  exportTemplateJson,
  listUserTemplates,
  parseTemplateJson,
  renameUserTemplate,
  saveUserTemplate,
  stripReviewFiles,
  validateTemplateImport,
} from "../src/templates";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * IndexedDB version 1 の既存プロジェクトデータが version 2 移行後も 1 件も消えないことを
 * 検証するための最小 in-memory IDBFactory。
 */
function createFakeIdbFactory(initialV1Projects: ProjectRecord[]) {
  const stores = new Map<string, Map<string, unknown>>();
  stores.set(
    PROJECTS_STORE_NAME,
    new Map(initialV1Projects.map((record) => [record.id, structuredClone(record)])),
  );
  let currentVersion = 1;

  const makeObjectStore = (name: string) => ({
    name,
    getAll: () => {
      const req: { result?: unknown[]; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        req.result = [...(stores.get(name)?.values() ?? [])].map((v) => structuredClone(v));
        req.onsuccess?.();
      });
      return req;
    },
    get: (id: string) => {
      const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        const found = stores.get(name)?.get(id);
        req.result = found ? structuredClone(found) : undefined;
        req.onsuccess?.();
      });
      return req;
    },
    put: (value: { id: string }) => {
      const req: { result?: string; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        stores.get(name)?.set(value.id, structuredClone(value));
        req.result = value.id;
        req.onsuccess?.();
      });
      return req;
    },
    delete: (id: string) => {
      const req: { result?: undefined; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        stores.get(name)?.delete(id);
        req.onsuccess?.();
      });
      return req;
    },
  });

  const makeDb = () => ({
    name: PROJECTS_DB_NAME,
    get version() {
      return currentVersion;
    },
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return makeObjectStore(name);
    },
    transaction: (storeName: string) => ({
      objectStore: () => makeObjectStore(storeName),
    }),
    close: () => undefined,
  });

  const factory = {
    open: (_name: string, version?: number) => {
      const req: {
        result?: ReturnType<typeof makeDb>;
        error?: Error;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
      } = {};
      queueMicrotask(() => {
        const db = makeDb();
        req.result = db;
        const targetVersion = version ?? currentVersion;
        if (targetVersion > currentVersion) {
          currentVersion = targetVersion;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  } as unknown as IDBFactory;

  return { factory, stores, getVersion: () => currentVersion };
}

describe("IndexedDB v1 -> v2 移行", () => {
  test("version 1 の保存済みプロジェクトが version 2 移行後も 1 件も消えず templates ストアが追加される", async () => {
    const existing: ProjectRecord[] = [
      {
        id: "proj-v1-a",
        title: "既存の論文 A",
        engine: "typst",
        createdAt: 1000,
        updatedAt: 1000,
        lastOpenedAt: 1000,
        project: { files: { [MAIN_FILE]: "= 既存 A" }, active: MAIN_FILE, entry: MAIN_FILE },
      },
      {
        id: "proj-v1-b",
        title: "既存の論文 B",
        engine: "tex",
        createdAt: 2000,
        updatedAt: 2000,
        lastOpenedAt: 2000,
        project: {
          files: { [TEX_MAIN_FILE]: "\\documentclass{article}" },
          active: TEX_MAIN_FILE,
          entry: TEX_MAIN_FILE,
        },
      },
    ];

    const fake = createFakeIdbFactory(existing);
    const db = await openProjectsDb(fake.factory);

    expect(fake.getVersion()).toBe(PROJECTS_DB_VERSION);
    expect(PROJECTS_DB_VERSION).toBe(2);
    expect(db.objectStoreNames.contains(PROJECTS_STORE_NAME)).toBe(true);
    expect(db.objectStoreNames.contains(TEMPLATES_STORE_NAME)).toBe(true);

    const migratedProjects = [
      ...(fake.stores.get(PROJECTS_STORE_NAME)?.values() ?? []),
    ] as ProjectRecord[];
    expect(migratedProjects.map((p) => p.id)).toEqual(["proj-v1-a", "proj-v1-b"]);
    expect(migratedProjects[0]?.project.files[MAIN_FILE]).toBe("= 既存 A");
    expect(migratedProjects[1]?.project.files[TEX_MAIN_FILE]).toBe("\\documentclass{article}");
  });
});

describe("テンプレート操作と .review/ 除外", () => {
  test("stripReviewFiles は .review/ 配下だけを除外し画像や他ファイルを保つ", () => {
    const cleaned = stripReviewFiles({
      [MAIN_FILE]: "= 本文",
      "figures/a.png": TINY_PNG,
      ".review/threads/t1.json": '{"id":"t1"}',
      ".review/authors.json": "[]",
    });
    expect(Object.keys(cleaned).sort()).toEqual(["figures/a.png", MAIN_FILE]);
    expect(cleaned["figures/a.png"]).toBe(TINY_PNG);
  });

  test("マイテンプレートの保存・上書き・名前変更・複製・削除と組み込み保護", async () => {
    const store = createMemoryTemplateStore();
    const saved = await saveUserTemplate(
      "研究室の卒論",
      {
        [MAIN_FILE]: "= v1",
        ".review/threads/t1.json": '{"id":"t1"}',
      },
      { store, now: 100 },
    );
    expect(saved.id.startsWith("user:")).toBe(true);
    expect(saved.builtIn).toBe(false);
    expect(Object.hasOwn(saved.files, ".review/threads/t1.json")).toBe(false);

    const overwritten = await saveUserTemplate(
      "研究室の卒論",
      { [MAIN_FILE]: "= v2" },
      { overwriteId: saved.id, store, now: 200 },
    );
    expect(overwritten.id).toBe(saved.id);
    expect(overwritten.files[MAIN_FILE]).toBe("= v2");
    expect(overwritten.createdAt).toBe(100);

    const renamed = await renameUserTemplate(saved.id, "卒論テンプレ改", { store, now: 300 });
    expect(renamed?.name).toBe("卒論テンプレ改");

    const builtIn = getTemplate("scis-paper");
    expect(await renameUserTemplate(builtIn.id, "改名不可", { store })).toBeUndefined();
    expect(await deleteUserTemplate(builtIn.id, { store })).toBe(false);

    const duplicated = await duplicateTemplate(builtIn, "SCIS のコピー", { store, now: 400 });
    expect(duplicated.builtIn).toBe(false);
    expect(duplicated.id.startsWith("user:")).toBe(true);

    expect(await listUserTemplates(store)).toHaveLength(2);
    expect(await deleteUserTemplate(saved.id, { store })).toBe(true);
    expect(await listUserTemplates(store)).toHaveLength(1);
  });

  test("JSON 書き出しは .eliss-template.json 形式で .review/ を含めない", () => {
    const tpl = buildTemplateFromFiles(
      "研究室の卒論",
      {
        [MAIN_FILE]: "= 本文",
        "figures/a.png": TINY_PNG,
        ".review/threads/t1.json": "{}",
      },
      { now: 100 },
    );
    const { filename, content } = exportTemplateJson(tpl, "ja");
    expect(filename).toBe("研究室の卒論.eliss-template.json");

    const parsed = parseTemplateJson(content);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.name).toBe("研究室の卒論");
    expect(parsed.value.engine).toBe("typst");
    expect(parsed.value.mainFile).toBe(MAIN_FILE);
    expect(Object.keys(parsed.value.files).sort()).toEqual(["figures/a.png", MAIN_FILE]);
  });
});

describe("テンプレート JSON 読み込みの信頼境界検証", () => {
  const basePayload = () => ({
    formatVersion: TEMPLATE_FORMAT_VERSION,
    name: "検証用テンプレート",
    engine: "typst",
    mainFile: MAIN_FILE,
    files: {
      [MAIN_FILE]: "= Hello",
      "figures/a.png": TINY_PNG,
    },
  });

  test("正常なペイロードを受理する", () => {
    const res = validateTemplateImport(basePayload());
    expect(res.ok).toBe(true);
  });

  test("不正な JSON 文字列を拒否する", () => {
    const res = parseTemplateJson("{broken");
    expect(res).toEqual({ ok: false, code: "invalid-json" });
  });

  test("未対応の formatVersion を拒否する", () => {
    const payload = { ...basePayload(), formatVersion: 99 };
    const res = validateTemplateImport(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("unsupported-version");
  });

  test.each([
    "../evil.typ",
    "figures/../../evil.typ",
    "/etc/passwd",
    "a\\b.typ",
    "a//b.typ",
    ".git/config",
    "sub/.git/HEAD",
    "C:/windows/system32/x.typ",
  ])("危険なパス %s を拒否する", (badPath) => {
    const payload = basePayload();
    payload.files = { ...payload.files, [badPath]: "bad" };
    const res = validateTemplateImport(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("invalid-path");
  });

  test("ファイル数上限超過を拒否する", () => {
    const files: Record<string, string> = { [MAIN_FILE]: "= ok" };
    for (let i = 0; i < MAX_TEMPLATE_FILES; i += 1) {
      files[`ch${i}.typ`] = "a";
    }
    const res = validateTemplateImport({ ...basePayload(), files });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("too-many-files");
  });

  test("1 ファイルサイズ上限超過を拒否する", () => {
    const payload = basePayload();
    payload.files = {
      [MAIN_FILE]: "a".repeat(MAX_TEMPLATE_SINGLE_FILE_BYTES + 1),
    };
    const res = validateTemplateImport(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("file-too-large");
  });

  test("合計サイズ上限超過を拒否する", () => {
    const chunk = "a".repeat(4 * 1024 * 1024);
    const payload = basePayload();
    payload.files = {
      [MAIN_FILE]: chunk,
      "part2.typ": chunk,
      "part3.typ": "a".repeat(MAX_TEMPLATE_TOTAL_BYTES - 7 * 1024 * 1024),
    };
    const res = validateTemplateImport(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("total-too-large");
  });

  test.each([
    "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
    "data:image/jpeg;base64,AAAA",
    "not-a-data-url",
  ])("不正な画像 data URL (%s) を拒否する", (badUrl) => {
    const payload = basePayload();
    payload.files = { ...payload.files, "figures/a.png": badUrl };
    const res = validateTemplateImport(payload);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("invalid-image");
  });

  test("engine と mainFile の不整合・mainFile 欠損を拒否する", () => {
    const mismatch = validateTemplateImport({ ...basePayload(), engine: "tex" });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe("invalid-main-file");

    const missing = validateTemplateImport({ ...basePayload(), mainFile: "absent.typ" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe("invalid-main-file");
  });
});
