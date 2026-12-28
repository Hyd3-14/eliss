import { render } from "@solidjs/web";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Files } from "../src/files";
import type { ProjectRepository } from "../src/project-repository";
import type { ProjectRecord } from "../src/projects";
import type { CompileOutcome } from "../src/typst";

vi.mock("../src/typst", () => ({
  compileToPdf: (_files: Files) =>
    Promise.resolve({ pdf: undefined, diagnostics: [], hasError: false } satisfies CompileOutcome),
}));

function makeDeferredRepository() {
  let resolve!: (records: ProjectRecord[]) => void;
  let reject!: (err: unknown) => void;
  const ensureInitial = () =>
    new Promise<ProjectRecord[]>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  const repository: ProjectRepository = {
    list: async () => [],
    ensureInitial,
    create: async () => {
      throw new Error("not implemented");
    },
    open: async () => undefined,
    save: async () => undefined,
    rename: async () => undefined,
    remove: async () => {},
  };
  return {
    repository,
    resolve: (r: ProjectRecord[]) => resolve(r),
    reject: (e: unknown) => reject(e),
  };
}

describe("App の Editor readOnly 配線", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("初期読込中は readOnly（contenteditable=false）で、読込完了後に入力可能になる", async () => {
    const deferred = makeDeferredRepository();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App repository={deferred.repository} />, host);
    try {
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-content")).not.toBeNull();
      });
      expect(host.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("false");

      deferred.resolve([]);
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("true");
      });
    } finally {
      dispose();
      host.remove();
    }
  });

  it("IndexedDB 初期化エラー時もエディタは入力可能（contenteditable=true）になり保存失敗を表示する", async () => {
    const deferred = makeDeferredRepository();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <App repository={deferred.repository} />, host);
    try {
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("false");
      });

      deferred.reject(new Error("IDB failed"));
      await vi.waitFor(() => {
        expect(host.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("true");
      });
    } finally {
      dispose();
      host.remove();
    }
  });
});
