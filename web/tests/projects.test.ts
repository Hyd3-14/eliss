import { describe, expect, test } from "vitest";
import { MAIN_FILE, STORAGE_KEY, TEX_MAIN_FILE } from "../src/files";
import {
  createProjectFromTemplate,
  createStorageFallbackStore,
  deleteProject,
  ensureInitialProjects,
  getTemplate,
  listProjects,
  openProject,
  renameProject,
} from "../src/projects";

function createFakeStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, value);
    },
  };
}

describe("projects store", () => {
  test("最近開いた順に並ぶ", async () => {
    const store = createStorageFallbackStore(createFakeStorage());
    const first = await createProjectFromTemplate(getTemplate("typst-paper"), {
      title: "Project A",
      store,
      now: 1000,
    });
    const second = await createProjectFromTemplate(getTemplate("tex-paper"), {
      title: "Project B",
      store,
      now: 2000,
    });

    const initialList = await listProjects(store);
    expect(initialList.map((p) => p.id)).toEqual([second.id, first.id]);

    await openProject(first.id, { store, now: 3000 });
    const reordered = await listProjects(store);
    expect(reordered.map((p) => p.id)).toEqual([first.id, second.id]);
    expect(reordered[0]?.lastOpenedAt).toBe(3000);
  });

  test("テンプレから作る", async () => {
    const store = createStorageFallbackStore(createFakeStorage());
    const typstProject = await createProjectFromTemplate(getTemplate("typst-paper"), {
      title: "Typst 卒業論文",
      store,
      now: 100,
    });
    const texProject = await createProjectFromTemplate(getTemplate("tex-paper"), {
      locale: "en",
      store,
      now: 200,
    });

    expect(typstProject.engine).toBe("typst");
    expect(typstProject.title).toBe("Typst 卒業論文");
    expect(typstProject.project.active).toBe(MAIN_FILE);
    expect(Object.hasOwn(typstProject.project.files, MAIN_FILE)).toBe(true);

    expect(texProject.engine).toBe("tex");
    expect(texProject.title).toBe("New LaTeX paper");
    expect(texProject.project.active).toBe(TEX_MAIN_FILE);
    expect(texProject.project.entry).toBe(TEX_MAIN_FILE);
    expect(Object.hasOwn(texProject.project.files, TEX_MAIN_FILE)).toBe(true);
  });

  test("既存の localStorage から非破壊で移行する", async () => {
    const legacyContent = '#set document(title: "既存論文")\n= 本文';
    const rawProject = JSON.stringify({
      files: { [MAIN_FILE]: legacyContent },
      active: MAIN_FILE,
    });
    const storage = createFakeStorage({ [STORAGE_KEY]: rawProject });
    const store = createStorageFallbackStore(storage);

    const list = await ensureInitialProjects(storage, "= 既定", "サンプル", {
      store,
      now: 500,
    });

    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe("既存論文");
    expect(list[0]?.project.files[MAIN_FILE]).toBe(legacyContent);
    expect(storage.getItem(STORAGE_KEY)).toBe(rawProject);
  });

  test("名前変更と削除ができる", async () => {
    const store = createStorageFallbackStore(createFakeStorage());
    const created = await createProjectFromTemplate(getTemplate("typst-paper"), {
      title: "Before",
      store,
      now: 100,
    });

    const renamed = await renameProject(created.id, "After", { store, now: 200 });
    expect(renamed?.title).toBe("After");

    await deleteProject(created.id, { store });
    expect(await listProjects(store)).toHaveLength(0);
  });
});
