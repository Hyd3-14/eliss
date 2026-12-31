import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { STORAGE_KEY, type Project } from "../src/files";
import type { ProjectRepository } from "../src/project-repository";
import type { ProjectRecord } from "../src/projects";

const mocks = vi.hoisted(() => ({ typst: vi.fn(), tex: vi.fn() }));
vi.mock("../src/typst", () => ({ compileToPdf: mocks.typst }));
vi.mock("../src/tex", () => ({ compileTex: mocks.tex }));

let host: HTMLDivElement;
let dispose: () => void;

function mount(entry?: string) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      files: { "main.typ": "= Main", "chapters/one.typ": "= One", "notes/a.tex": "a" },
      active: "main.typ",
      entry,
    }),
  );
  dispose = render(() => <App />, host);
}

const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
const button = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const openFolder = async (folder: string) => {
  const toggle = host.querySelector<HTMLButtonElement>(`.folder-name[data-path="${folder}"]`);
  if (toggle?.getAttribute("aria-expanded") === "false") {
    toggle.click();
    await vi.waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
  }
};
const select = () => host.querySelector<HTMLSelectElement>(".entry-select")!;
const badge = () => host.querySelector(".engine-badge")?.textContent;
const marked = () =>
  host
    .querySelector(".entry-mark")
    ?.parentElement?.querySelector(".file-name")
    ?.getAttribute("aria-label");
const lastTypstEntry = () => mocks.typst.mock.lastCall?.[1];

describe("コンパイル対象の切替（#98）", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.typst.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    mocks.tex.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    vi.stubGlobal("confirm", () => true);
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    dispose();
    host.remove();
    vi.unstubAllGlobals();
  });

  it("ツリーから対象を選ぶと、開いているファイルを変えずにそのファイルをコンパイルする", async () => {
    mount();
    await vi.waitFor(() => expect(lastTypstEntry()).toBe("main.typ"));
    expect(marked()).toBe("main.typ");

    await openFolder("chapters");
    button("chapters/one.typ をコンパイル対象にする").click();
    await vi.waitFor(() => expect(lastTypstEntry()).toBe("chapters/one.typ"));
    expect(marked()).toBe("chapters/one.typ");
    expect(select().value).toBe("chapters/one.typ");
    expect(saved()).toMatchObject({ active: "main.typ", entry: "chapters/one.typ" });
  });

  it("セレクタで .tex を選ぶとエンジンが LaTeX に切り替わる", async () => {
    mount();
    await vi.waitFor(() => expect(badge()).toBe("Typst"));
    select().value = "notes/a.tex";
    select().dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(mocks.tex.mock.lastCall?.[1].entry).toBe("notes/a.tex"));
    expect(badge()).toBe("LaTeX (retex)");
  });

  it("対象の名前を変えると追従し、削除すると main.typ に戻る", async () => {
    mount("chapters/one.typ");
    await vi.waitFor(() => expect(lastTypstEntry()).toBe("chapters/one.typ"));

    await openFolder("chapters");
    button("chapters/one.typ の名前を変更").click();
    await vi.waitFor(() => {
      const field = host.querySelector<HTMLInputElement>(".file-rename input")!;
      field.value = "chapters/two.typ";
      field.form!.requestSubmit();
    });
    await vi.waitFor(() => expect(lastTypstEntry()).toBe("chapters/two.typ"));

    button("chapters/two.typ を削除").click();
    await vi.waitFor(() => expect(lastTypstEntry()).toBe("main.typ"));
    expect(marked()).toBe("main.typ");
  });

  it.each([
    ["main.typ", "main.tex"],
    ["main.typ", "notes/a.tex"],
    ["main.tex", "chapters/one.typ"],
  ])("対象が %s のとき %s を開いても、対象と PDF は切り替わらない", async (entry, opened) => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        files: { "main.typ": "m", "main.tex": "t", "chapters/one.typ": "o", "notes/a.tex": "a" },
        active: entry,
        entry,
      }),
    );
    dispose = render(() => <App />, host);
    const [used, unused] = entry.endsWith(".tex")
      ? [mocks.tex, mocks.typst]
      : [mocks.typst, mocks.tex];
    await vi.waitFor(() => expect(used).toHaveBeenCalled());

    if (opened.includes("/")) await openFolder(opened.split("/")[0]);
    button(opened).click();
    // 保存と再コンパイルの debounce（400ms）を過ぎるまで待つ
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(saved()).toMatchObject({ active: opened, entry });
    expect(select().value).toBe(entry);
    expect(unused).not.toHaveBeenCalled();
  });

  it("対象はプロジェクトごとに保たれ、指定が無いプロジェクトは main.typ になる", async () => {
    const record = (id: string, project: Project): ProjectRecord => ({
      id,
      title: id,
      engine: "typst",
      createdAt: 1,
      updatedAt: 1,
      lastOpenedAt: 1,
      project,
    });
    const files = { "main.typ": "m", "main.tex": "t", "chapters/one.typ": "o" };
    const records = [
      record("alpha", { files, active: "chapters/one.typ", entry: "main.tex" }),
      // entry を持たない古い保存。開いていた章ではなく main.typ を対象にする
      record("beta", { files, active: "chapters/one.typ" }),
    ];
    const find = (id: string) => records.find((item) => item.id === id);
    const repository: ProjectRepository = {
      list: async () => records,
      ensureInitial: async () => records,
      create: async () => records[0]!,
      open: async (id) => find(id),
      save: async (id, project) => Object.assign(find(id)!, { project }),
      rename: async (id) => find(id),
      remove: async () => undefined,
    };
    window.history.replaceState({}, "", "/?view=projects");
    dispose = render(() => <App repository={repository} />, host);
    const open = async (id: string) => {
      const row = await vi.waitFor(() => {
        const found = host.querySelector<HTMLElement>(
          `[data-project-id="${id}"] .projects-row-open`,
        );
        expect(found).not.toBeNull();
        return found!;
      });
      row.click();
    };
    const back = () => host.querySelector<HTMLButtonElement>(".header-projects-link")!.click();

    for (const [id, entry] of [
      ["alpha", "main.tex"],
      ["beta", "main.typ"],
      ["alpha", "main.tex"],
    ] as const) {
      await open(id);
      await vi.waitFor(() => {
        expect(select()?.value).toBe(entry);
        const compiled = entry.endsWith(".tex")
          ? mocks.tex.mock.lastCall?.[1].entry
          : lastTypstEntry();
        expect(compiled).toBe(entry);
      });
      back();
    }
    window.history.replaceState({}, "", "/");
  });

  it("エラーは件数で示す", async () => {
    const error = { severity: "error", path: "main.typ", message: "x" };
    mocks.typst.mockResolvedValue({ diagnostics: [error, error], hasError: true });
    mount();
    await vi.waitFor(() =>
      expect(host.querySelector('[role="status"]')?.textContent).toBe("エラー 2件"),
    );
  });
});
