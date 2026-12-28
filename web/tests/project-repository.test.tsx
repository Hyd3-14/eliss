import { render } from "@solidjs/web";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/App";
import { MAIN_FILE } from "../src/files";
import { IndexedDbProjectRepository, type ProjectRepository } from "../src/project-repository";
import { createStorageFallbackStore, getTemplate, type ProjectRecord } from "../src/projects";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

function createFakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

function record(id: string, title: string, lastOpenedAt: number): ProjectRecord {
  return {
    id,
    title,
    engine: "typst",
    createdAt: 1,
    updatedAt: 1,
    lastOpenedAt,
    project: { files: { [MAIN_FILE]: `= ${title}` }, active: MAIN_FILE, entry: MAIN_FILE },
  };
}

function createMockRepository(records: ProjectRecord[]): {
  [K in keyof ProjectRepository]: ReturnType<typeof vi.fn<ProjectRepository[K]>>;
} {
  return {
    list: vi.fn(async () => records),
    ensureInitial: vi.fn(async () => records),
    create: vi.fn(async () => records[0]!),
    open: vi.fn(async (id: string) => records.find((r) => r.id === id)),
    save: vi.fn(async (id: string) => records.find((r) => r.id === id)),
    rename: vi.fn(async (id: string) => records.find((r) => r.id === id)),
    remove: vi.fn(async () => undefined),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("ProjectRepository を差し替えた App", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    window.history.replaceState({}, "", "/?view=projects");
  });

  test("一覧は repository から読み、開く操作と保存も repository を通る", async () => {
    const alpha = record("remote-alpha", "リモートの論文 A", 2000);
    const beta = record("remote-beta", "リモートの論文 B", 1000);
    const repository = createMockRepository([alpha, beta]);
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(() => <App repository={repository} />, host);
    await settle();

    const names = [...host.querySelectorAll(".projects-row-name")].map((el) => el.textContent);
    expect(names).toEqual(["リモートの論文 A", "リモートの論文 B"]);
    expect(repository.ensureInitial).toHaveBeenCalledOnce();

    host.querySelector<HTMLElement>('[data-project-id="remote-beta"] .projects-row-open')!.click();
    await settle();
    expect(repository.open).toHaveBeenCalledWith("remote-beta");
    expect(host.querySelector(".app")).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
    await settle();
    expect(repository.save).toHaveBeenCalledWith(
      "remote-beta",
      expect.objectContaining({ active: MAIN_FILE }),
    );
    dispose();
  });

  test("プロジェクトの名前変更と削除は repository へ委譲される", async () => {
    const alpha = record("remote-alpha", "リモートの論文 A", 2000);
    const repository = createMockRepository([alpha]);
    vi.stubGlobal("confirm", () => true);
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(() => <App repository={repository} />, host);
    await settle();

    const [renameButton, deleteButton] = host.querySelectorAll<HTMLElement>(
      ".projects-row-actions .icon-button",
    );
    renameButton!.click();
    await settle();
    const input = host.querySelector<HTMLInputElement>(".projects-rename-input")!;
    input.value = "新しい題";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    host
      .querySelector<HTMLFormElement>(".projects-rename-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(repository.rename).toHaveBeenCalledWith("remote-alpha", "新しい題");

    deleteButton!.click();
    await settle();
    expect(repository.remove).toHaveBeenCalledWith("remote-alpha");
    dispose();
  });
});

describe("IndexedDbProjectRepository", () => {
  const options = () => ({ store: createStorageFallbackStore(createFakeStorage()) });

  test("作成・一覧・開く・保存・名前変更・削除が ProjectRepository の契約どおり動く", async () => {
    const repository: ProjectRepository = new IndexedDbProjectRepository(options());
    const created = await repository.create(getTemplate("typst-paper"), { title: "論文" });
    expect((await repository.list()).map((r) => r.id)).toEqual([created.id]);

    const saved = await repository.save(created.id, {
      files: { [MAIN_FILE]: "= 更新" },
      active: MAIN_FILE,
    });
    expect(saved?.project.files[MAIN_FILE]).toBe("= 更新");
    expect((await repository.open(created.id))?.project.files[MAIN_FILE]).toBe("= 更新");
    expect((await repository.rename(created.id, "改題"))?.title).toBe("改題");
    expect(await repository.rename(created.id, "  ")).toBeUndefined();
    expect(await repository.open("missing")).toBeUndefined();

    await repository.remove(created.id);
    expect(await repository.list()).toEqual([]);
  });

  test("空の保存先では、単一プロジェクト時代の localStorage から 1 件目を移行する", async () => {
    const storage = createFakeStorage();
    const repository = new IndexedDbProjectRepository({
      ...options(),
      legacy: { storage, defaultMain: "= 既定", defaultTitle: "既定の題" },
    });
    const first = await repository.ensureInitial();
    expect(first).toHaveLength(1);
    expect(first[0]?.title).toBe("既定の題");
    expect((await repository.ensureInitial()).map((r) => r.id)).toEqual([first[0]?.id]);
  });

  test("移行元の指定が無ければ、ensureInitial は一覧と同じ結果を返す", async () => {
    const repository = new IndexedDbProjectRepository(options());
    expect(await repository.ensureInitial()).toEqual([]);
  });
});
