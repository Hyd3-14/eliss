import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { STORAGE_KEY } from "../src/files";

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

  it("エラーは件数で示す", async () => {
    const error = { severity: "error", path: "main.typ", message: "x" };
    mocks.typst.mockResolvedValue({ diagnostics: [error, error], hasError: true });
    mount();
    await vi.waitFor(() =>
      expect(host.querySelector('[role="status"]')?.textContent).toBe("エラー 2件"),
    );
  });
});
