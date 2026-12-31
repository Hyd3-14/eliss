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

  const folderButton = (host: HTMLElement, folder: string) =>
    host.querySelector<HTMLButtonElement>(`.folder-name[data-path="${folder}"]`);

  const openFolderMenu = (host: HTMLElement, folder: string) => {
    const folderBtn = folderButton(host, folder)!;
    folderBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  };

  it("既存ファイルと同名のフォルダ作成を拒否し、ツリーを変更しない", async () => {
    const app = mount();
    try {
      openFolderMenu(app.host, "chapters");
      await vi.waitFor(() => {
        const items = [...app.host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const newFolder = items.find((el) => el.textContent?.includes("新規フォルダ"));
        expect(newFolder).toBeDefined();
        newFolder!.click();
      });
      await vi.waitFor(() => {
        const input = app.host.querySelector<HTMLInputElement>(".file-create input")!;
        input.value = "intro.typ";
        input.form!.requestSubmit();
      });
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-create [role='alert']")?.textContent).toContain(
          "すでにあります",
        );
      });
      expect(app.saved().files).toHaveProperty(["chapters/intro.typ"]);
      expect(folderButton(app.host, "chapters/intro.typ")).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("既存ファイル配下へのネストフォルダ作成を拒否する", async () => {
    const app = mount();
    try {
      openFolderMenu(app.host, "chapters");
      await vi.waitFor(() => {
        const items = [...app.host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const newFolder = items.find((el) => el.textContent?.includes("新規フォルダ"));
        expect(newFolder).toBeDefined();
        newFolder!.click();
      });
      await vi.waitFor(() => {
        const input = app.host.querySelector<HTMLInputElement>(".file-create input")!;
        input.value = "intro.typ/sub";
        input.form!.requestSubmit();
      });
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-create [role='alert']")?.textContent).toContain(
          "すでにあります",
        );
      });
      expect(folderButton(app.host, "chapters/intro.typ/sub")).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("既存ファイルと同名へのフォルダ改名を拒否し、元のフォルダを保つ", async () => {
    const app = mount();
    try {
      openFolderMenu(app.host, "chapters");
      await vi.waitFor(() => {
        const items = [...app.host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const renameItem = items.find((el) => el.textContent?.includes("名前を変更"));
        expect(renameItem).toBeDefined();
        renameItem!.click();
      });
      await vi.waitFor(() => {
        app.field()!.value = "main.typ";
        app.field()!.form!.requestSubmit();
      });
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-rename [role='alert']")?.textContent).toContain(
          "すでにあります",
        );
      });
      app.field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await vi.waitFor(() => expect(app.field()).toBeNull());
      expect(folderButton(app.host, "chapters")).not.toBeNull();
      expect(app.saved().files).toHaveProperty(["main.typ"]);
      expect(app.saved().files).toHaveProperty(["chapters/intro.typ"]);
    } finally {
      app.unmount();
    }
  });

  it("既存の空フォルダと同名のファイル作成を拒否する", async () => {
    const app = mount();
    try {
      openFolderMenu(app.host, "chapters");
      await vi.waitFor(() => {
        const items = [...app.host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const newFolder = items.find((el) => el.textContent?.includes("新規フォルダ"));
        expect(newFolder).toBeDefined();
        newFolder!.click();
      });
      await vi.waitFor(() => {
        const input = app.host.querySelector<HTMLInputElement>(".file-create input")!;
        input.value = "drafts";
        input.form!.requestSubmit();
      });
      await vi.waitFor(() => expect(folderButton(app.host, "chapters/drafts")).not.toBeNull());

      const addInput = app.host.querySelector<HTMLInputElement>(".file-add input")!;
      addInput.value = "chapters/drafts";
      addInput.form!.requestSubmit();
      await vi.waitFor(() => {
        expect(app.host.querySelector(".file-tree > .file-error")?.textContent).toContain(
          "すでにあります",
        );
      });
      expect(app.saved().files).not.toHaveProperty(["chapters/drafts"]);
    } finally {
      app.unmount();
    }
  });

  it("既定では .review/ 配下が非表示で、設定を有効にすると表示される", async () => {
    const app = mount();
    const reviewFile = threadPath(thread.id);
    try {
      expect(folderButton(app.host, ".review")).toBeNull();
      expect(app.host.querySelector(`[data-path="${reviewFile}"]`)).toBeNull();

      app.host.querySelector<HTMLButtonElement>(".settings-open")!.click();
      await vi.waitFor(() =>
        expect(app.host.querySelector('[data-setting-internal-files="true"]')).not.toBeNull(),
      );
      app.host.querySelector<HTMLButtonElement>('[data-setting-internal-files="true"]')!.click();
      await vi.waitFor(() => {
        expect(folderButton(app.host, ".review")).not.toBeNull();
      });
      // 既定でフォルダは閉じているため、開くと配下のスレッドファイルが見える
      expect(app.host.querySelector(`[data-path="${reviewFile}"]`)).toBeNull();
      folderButton(app.host, ".review")!.click();
      await vi.waitFor(() => expect(folderButton(app.host, ".review/threads")).not.toBeNull());
      folderButton(app.host, ".review/threads")!.click();
      await vi.waitFor(() => {
        expect(app.host.querySelector(`[data-path="${reviewFile}"]`)).not.toBeNull();
      });
    } finally {
      app.unmount();
    }
  });

  it("ルートファイルが選択されている初期状態では全フォルダが閉じている", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        files: {
          "main.typ": "= Test",
          "chapters/intro.typ": "Intro body",
          "appendix/notes.typ": "Notes",
        },
        active: "main.typ",
      }),
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App />, host);
    try {
      const chaptersBtn = folderButton(host, "chapters")!;
      const appendixBtn = folderButton(host, "appendix")!;
      expect(chaptersBtn.getAttribute("aria-expanded")).toBe("false");
      expect(appendixBtn.getAttribute("aria-expanded")).toBe("false");
      expect(host.querySelector('[aria-label="chapters/intro.typ"]')).toBeNull();
      expect(host.querySelector('[aria-label="appendix/notes.typ"]')).toBeNull();

      chaptersBtn.click();
      await vi.waitFor(() => {
        expect(chaptersBtn.getAttribute("aria-expanded")).toBe("true");
        expect(host.querySelector('[aria-label="chapters/intro.typ"]')).not.toBeNull();
      });
      expect(appendixBtn.getAttribute("aria-expanded")).toBe("false");
    } finally {
      dispose();
      host.remove();
    }
  });
});
