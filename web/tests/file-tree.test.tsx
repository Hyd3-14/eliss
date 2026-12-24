import { render } from "@solidjs/web";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { STORAGE_KEY } from "../src/files";
import { createThread, serializeThread, threadPath } from "../src/review";

vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false }),
}));

const thread = createThread({
  target: "chapters/intro.typ",
  text: "Intro body",
  start: 0,
  end: 10,
  body: "確認",
});

function mount() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      files: {
        "main.typ": "= Test",
        "main.tex": "",
        "chapters/intro.typ": "Intro body",
        [threadPath(thread.id)]: serializeThread(thread),
      },
      active: "chapters/intro.typ",
    }),
  );
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <App />, host);
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  const field = () => host.querySelector<HTMLInputElement>(".file-rename input");
  const rename = (from: string, to: string) => {
    button(`${from} の名前を変更`)!.click();
    return vi.waitFor(() => {
      field()!.value = to;
      field()!.form!.requestSubmit();
    });
  };
  const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
  return {
    host,
    button,
    field,
    rename,
    saved,
    unmount: () => {
      dispose();
      host.remove();
    },
  };
}

describe("ファイルツリーの操作（#97）", () => {
  beforeEach(() => localStorage.clear());

  it("選択中のファイルの名前を変えると、内容と選択とコメントが新しいパスへ移る", async () => {
    const app = mount();
    try {
      await app.rename("chapters/intro.typ", "chapters/introduction.typ");
      await vi.waitFor(() => {
        expect(app.button("chapters/introduction.typ")?.getAttribute("aria-current")).toBe("true");
        expect(app.saved().active).toBe("chapters/introduction.typ");
      });
      expect(app.button("chapters/intro.typ")).toBeNull();
      expect(app.saved().files["chapters/introduction.typ"]).toBe("Intro body");
      expect(app.saved().files).not.toHaveProperty(["chapters/intro.typ"]);
      expect(JSON.parse(app.saved().files[threadPath(thread.id)]).target).toBe(
        "chapters/introduction.typ",
      );
      expect(app.host.querySelector(".review-panel")?.textContent).toContain("確認");
    } finally {
      app.unmount();
    }
  });

  it("既存のパスへの変更は理由を示して拒否し、Escape で取り消せる", async () => {
    const app = mount();
    try {
      await app.rename("chapters/intro.typ", "main.typ");
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-rename [role='alert']")?.textContent).toContain(
          "すでにあります",
        );
      });
      expect(app.field()!.value).toBe("main.typ");
      app.field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await vi.waitFor(() => expect(app.field()).toBeNull());
      expect(app.button("chapters/intro.typ")).not.toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("エントリの main.typ と main.tex は名前を変えられない", () => {
    const app = mount();
    try {
      expect(app.button("main.typ の名前を変更")).toBeNull();
      expect(app.button("main.tex の名前を変更")).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("フォルダ行から追加すると、フォルダ配下に作られて選択される", async () => {
    const app = mount();
    try {
      app.button("chapters にファイルを追加")!.click();
      const input = app.host.querySelector<HTMLInputElement>(".file-add input")!;
      expect(document.activeElement).toBe(input);
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-add-target")?.textContent).toContain("chapters/");
      });
      input.value = "method.typ";
      input.form!.requestSubmit();
      await vi.waitFor(() => {
        expect(app.button("chapters/method.typ")?.getAttribute("aria-current")).toBe("true");
      });
    } finally {
      app.unmount();
    }
  });
});
