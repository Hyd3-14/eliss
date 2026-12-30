import { createRoot, createSignal, flush } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeFileBlobSha,
  computeGitBlobSha,
  createGitHubRemote,
  type CommitChange,
} from "../src/github-remote";
import { useGitSync } from "../src/hooks/use-git-sync";
import { useProjectStore } from "../src/hooks/use-project-store";
import { IndexedDbProjectRepository } from "../src/project-repository";
import { createStorageFallbackStore, normalizeRemoteRootPath } from "../src/projects";
import { DEFAULT_SETTINGS } from "../src/settings";
import { toDataUrl } from "../src/files";

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function makeFakeGitHub() {
  let commitSeq = 1;
  let headCommit = commitSeq.toString(16).padStart(40, "0");
  let truncated = false;
  let omitFileShas = false;
  let failTreeGet = false;
  let onBeforeBlobGet: ((path: string) => Promise<void>) | undefined;
  const blobs = new Map<string, Uint8Array>();
  const files = new Map<string, string>(); // path -> sha
  const commits: Array<{ message: string; changes: CommitChange[]; commitSha: string }> = [];

  const putFile = async (path: string, content: string | Uint8Array) => {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const sha = await computeGitBlobSha(bytes);
    blobs.set(sha, bytes);
    files.set(path, sha);
    return sha;
  };

  const advanceHead = () => {
    commitSeq++;
    headCommit = commitSeq.toString(16).padStart(40, "0");
    return headCommit;
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);

    if (url.pathname === "/api/session") {
      return jsonRes({ login: "octocat", userId: 1, expiresAt: Date.now() + 3600_000 });
    }
    if (url.pathname === "/api/repos") {
      return jsonRes({
        repositories: [
          {
            id: 1,
            owner: "octocat",
            name: "paper",
            fullName: "octocat/paper",
            defaultBranch: "main",
            private: false,
            installationId: 10,
            repositorySelection: "selected",
          },
        ],
        hasAllRepositoriesSelection: false,
      });
    }
    if (url.pathname.endsWith("/tree") && method === "GET") {
      if (failTreeGet) return jsonRes({ error: "rate_limited" }, 503);
      const etag = `"${headCommit}"`;
      if (headers.get("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }
      const entries = [...files.entries()].map(([path, sha]) => ({
        path,
        sha,
        size: blobs.get(sha)?.byteLength ?? 0,
        mode: "100644",
      }));
      return jsonRes(
        {
          branch: "main",
          headCommit,
          treeSha: "f".repeat(40),
          truncated,
          files: entries,
        },
        200,
        { ETag: etag },
      );
    }
    const blobMatch = /\/blobs\/([0-9a-f]{40})$/.exec(url.pathname);
    if (blobMatch && method === "GET") {
      const sha = blobMatch[1]!;
      if (onBeforeBlobGet) {
        const entry = [...files.entries()].find(([, s]) => s === sha);
        await onBeforeBlobGet(entry?.[0] ?? sha);
      }
      const bytes = blobs.get(sha);
      if (!bytes) return jsonRes({ error: "not_found" }, 404);
      return new Response(bytes, { status: 200 });
    }
    if (url.pathname.endsWith("/commits") && method === "POST") {
      const body = JSON.parse(String(init?.body)) as {
        branch: string;
        baseCommit: string;
        message: string;
        changes: CommitChange[];
      };
      if (body.baseCommit !== headCommit) {
        return jsonRes({ error: "conflict", headCommit }, 409);
      }
      const fileShas: Record<string, string> = {};
      for (const ch of body.changes) {
        if ("delete" in ch && ch.delete) {
          files.delete(ch.path);
        } else if ("blobSha" in ch) {
          files.set(ch.path, ch.blobSha);
          fileShas[ch.path] = ch.blobSha;
        } else {
          const sha = await putFile(ch.path, ch.content);
          fileShas[ch.path] = sha;
        }
      }
      const next = advanceHead();
      commits.push({ message: body.message, changes: body.changes, commitSha: next });
      return jsonRes({
        commitSha: next,
        treeSha: "e".repeat(40),
        fileShas: omitFileShas ? {} : fileShas,
      });
    }
    return jsonRes({ error: "not_found" }, 404);
  };

  return {
    fetchImpl,
    putFile,
    advanceHead,
    blobs,
    files,
    commits,
    getHead: () => headCommit,
    setTruncated: (v: boolean) => {
      truncated = v;
    },
    setOmitFileShas: (v: boolean) => {
      omitFileShas = v;
    },
    setFailTreeGet: (v: boolean) => {
      failTreeGet = v;
    },
    setOnBeforeBlobGet: (fn: ((path: string) => Promise<void>) | undefined) => {
      onBeforeBlobGet = fn;
    },
  };
}

async function waitTicks(count = 8) {
  for (let i = 0; i < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    flush();
  }
}

function createHarness(
  repository: IndexedDbProjectRepository,
  fakeGh: ReturnType<typeof makeFakeGitHub>,
  initialFiles = { "main.typ": "sample\n" },
) {
  const [settings] = createSignal(DEFAULT_SETTINGS);
  const [locale] = createSignal<"ja" | "en">("ja");
  const navigate = vi.fn();
  const remote = createGitHubRemote({ fetch: fakeGh.fetchImpl });

  return createRoot((dispose) => {
    const store = useProjectStore({
      initial: { files: initialFiles, active: "main.typ", entry: "main.typ" },
      repository,
      compiler: {
        triggerCompile: vi.fn(),
        requested: () => ({ files: initialFiles, entry: "main.typ" }),
      },
      settings,
      locale,
      setTab: vi.fn(),
    });
    const gitSync = useGitSync({
      remote,
      repository,
      projects: store.projects,
      activeProject: store.activeProject,
      files: store.files,
      active: store.active,
      entry: store.entry,
      flushSave: store.flushSave,
      refreshProjects: store.refreshProjects,
      createProjectFromDataAndOpen: store.createProjectFromDataAndOpen,
      saveRemoteSnapshot: store.saveRemoteSnapshot,
      updateProjectRemoteOnly: store.updateProjectRemoteOnly,
      openProjectById: store.handleOpenProject,
      pullOnOpenExisting: false,
      navigate,
    });
    return { store, gitSync, navigate, dispose };
  });
}

describe("PR #186 実結合回帰テスト（useProjectStore + useGitSync + createGitHubRemote）", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("P0-1: main.typ のない LaTeX リポジトリを再訪してもサンプル原稿で上書きしない", async () => {
    const fakeGh = makeFakeGitHub();
    const texBody = "\\documentclass{article}\\begin{document}Real paper\\end{document}\n";
    await fakeGh.putFile("main.tex", texBody);
    const repoStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: repoStore });

    // 1 回目のセッションでリポを開く
    const h1 = createHarness(repository, fakeGh);
    await waitTicks();
    await h1.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    expect(h1.store.files()["main.tex"]).toBe(texBody);
    h1.dispose();

    // ?project= なしで / を再訪
    window.history.replaceState({}, "", "/");
    const h2 = createHarness(repository, fakeGh);
    await waitTicks();
    await new Promise((resolve) => setTimeout(resolve, 480));
    flush();

    expect(h2.store.files()["main.tex"]).toBe(texBody);
    expect(h2.store.files()["main.typ"]).toBeUndefined();
    const saved = await repository.open(h2.store.activeProjectId()!);
    expect(saved?.project.files["main.tex"]).toBe(texBody);
    expect(saved?.project.files["main.typ"]).toBeUndefined();
    h2.dispose();
  });

  it("P0-2: 取り込み中に打った編集が消えず、重複時は最新編集が退避先に残る", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "base\n");
    await fakeGh.putFile("other.typ", "other-v1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // 非重複取り込み中に main.typ を編集
    await fakeGh.putFile("other.typ", "other-v2\n");
    fakeGh.advanceHead();
    fakeGh.setOnBeforeBlobGet(async () => {
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "base TYPED-DURING-PULL\n" }));
      flush();
    });
    const pullRes = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pullRes.outcome).toBe("updated");
    expect(h.store.files()["main.typ"]).toBe("base TYPED-DURING-PULL\n");
    expect(h.store.files()["other.typ"]).toBe("other-v2\n");

    // 衝突ボタン押下前にさらに編集した内容が退避先に残る
    fakeGh.setOnBeforeBlobGet(undefined);
    await fakeGh.putFile("main.typ", "remote-conflict\n");
    fakeGh.advanceHead();
    const conflictRes = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(conflictRes.outcome).toBe("conflict");
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "EDIT2-BEFORE-TAKE\n" }));
    flush();

    const resolved = await h.gitSync.resolveConflictTakeRemote();
    expect(resolved).toBe(true);
    expect(h.store.files()["main.typ"]).toBe("remote-conflict\n");
    expect(h.gitSync.lastBackupTitle()).toBeTruthy();

    const all = await repository.list();
    const backup = all.find(
      (p) => p.remote === undefined && p.project.files["main.typ"] === "EDIT2-BEFORE-TAKE\n",
    );
    expect(backup).toBeDefined();
    h.dispose();
  });

  it("P0-3: Shift_JIS は読み飛ばして削除せず、BOM 付き UTF-8 は BOM を保持する", async () => {
    const fakeGh = makeFakeGitHub();
    const shiftJisBytes = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]);
    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x62, 0x63]);
    await fakeGh.putFile("main.typ", "hello\n");
    const sjisSha = await fakeGh.putFile("old.tex", shiftJisBytes);
    const bomSha = await fakeGh.putFile("bom.bib", bomBytes);
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    expect(h.store.files()["old.tex"]).toBeUndefined();
    expect(h.store.activeProject()?.remote?.unloadedPaths).toContain("old.tex");
    expect(h.store.files()["bom.bib"]).toBe("\uFEFFabc");

    // main.typ だけ編集して保存しても old.tex / bom.bib は壊れない・消えない
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "hello v2\n" }));
    flush();
    const saved = await h.gitSync.checkpointSave("edit main only");
    expect(saved).toBe(true);
    expect(fakeGh.files.get("old.tex")).toBe(sjisSha);
    expect(fakeGh.files.get("bom.bib")).toBe(bomSha);
    h.dispose();
  });

  it(".bst を取り込んで編集を commit し、旧版で未読み込みの .bst は同じ HEAD でも取り込む", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.tex", "hello\n");
    await fakeGh.putFile("lab.bst", "v1\n");
    const sjisSha = await fakeGh.putFile("sjis.bst", new Uint8Array([0x93, 0xfa, 0x96, 0x7b]));
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    expect(h.store.files()["lab.bst"]).toBe("v1\n");
    expect(h.store.activeProject()?.remote?.unloadedPaths).toEqual(["sjis.bst"]);

    // 旧版の状態（.bst は未読み込み）に戻す
    const opened = h.store.activeProject()!;
    const baseShas = { ...opened.remote!.baseShas };
    delete baseShas["lab.bst"];
    h.store.setFiles((prev) => {
      const { "lab.bst": _, ...rest } = prev;
      return rest;
    });
    flush();
    await h.store.flushSave();
    await h.store.updateProjectRemoteOnly(opened.id, {
      ...opened.remote!,
      baseShas,
      unloadedPaths: ["lab.bst", "sjis.bst"],
    });
    await waitTicks();

    const pulled = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    await waitTicks();
    expect(pulled.outcome).toBe("updated");
    expect(h.store.files()["lab.bst"]).toBe("v1\n");

    h.store.setFiles((prev) => ({ ...prev, "lab.bst": "v2\n" }));
    flush();
    expect(await h.gitSync.checkpointSave("edit bst")).toBe(true);
    expect(fakeGh.files.get("lab.bst")).toBe(await computeFileBlobSha("lab.bst", "v2\n"));
    expect(fakeGh.files.get("sjis.bst")).toBe(sjisSha);
    h.dispose();
  });

  it("P1-1: 衝突キャンセル後の再保存で 409→304 でも無反応にならず衝突ダイアログへ戻る", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    h.store.setFiles({ "main.typ": "local\n" });
    flush();
    await fakeGh.putFile("main.typ", "remote\n");
    fakeGh.advanceHead();

    expect(await h.gitSync.checkpointSave("first")).toBe(false);
    expect(h.gitSync.conflict()?.overlappingPaths).toEqual(["main.typ"]);
    h.gitSync.cancelConflict();

    // 同じ head のまま再保存（304 が返る）
    expect(await h.gitSync.checkpointSave("second")).toBe(false);
    expect(h.gitSync.conflict()?.overlappingPaths).toEqual(["main.typ"]);
    h.dispose();
  });

  it("P1-3 & P1-4: 未読み込み同名ファイルの新規上書きを防ぎ、自分で追加した対象外拡張子は取り込みで消えない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    await fakeGh.putFile("refs.yml", "author: A\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // P1-3: 未読み込みの refs.yml と同名で新規作成して保存しようとすると止める
    h.store.setFiles((prev) => ({ ...prev, "refs.yml": "overwrite attempt\n" }));
    flush();
    expect(await h.gitSync.checkpointSave("bad overwrite")).toBe(false);
    expect(h.gitSync.syncError()?.kind).toBe("unloaded_collision");

    // P1-4: 新規の custom.yml を追加・保存したあと、他ファイルの取り込みでも消えない
    h.store.setFiles((prev) => {
      const next = { ...prev };
      delete next["refs.yml"];
      next["custom.yml"] = "k: v\n";
      return next;
    });
    flush();
    expect(await h.gitSync.checkpointSave("add custom.yml")).toBe(true);

    await fakeGh.putFile("other.typ", "new\n");
    fakeGh.advanceHead();
    const pullRes = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pullRes.outcome).toBe("updated");
    expect(h.store.files()["custom.yml"]).toBe("k: v\n");
    h.dispose();
  });

  it("P1-5: localStorage 容量超過でも IndexedDB へ保存され、IDB 保存失敗時は遷移しない", async () => {
    const fakeGh = makeFakeGitHub();
    const records = new Map<string, import("../src/projects").ProjectRecord>();
    const memoryStore: import("../src/projects").ProjectStore = {
      getAll: async () => [...records.values()],
      get: async (id) => records.get(id),
      put: async (rec) => {
        records.set(rec.id, rec);
      },
      delete: async (id) => {
        records.delete(id);
      },
    };
    const repository = new IndexedDbProjectRepository({ store: memoryStore });
    await repository.createFromData(
      { files: { "main.typ": "initial\n" }, active: "main.typ", entry: "main.typ" },
      { title: "paper" },
    );
    const saveSpy = vi.spyOn(repository, "save");

    const h = createHarness(repository, fakeGh);
    await vi.waitFor(() => {
      flush();
      expect(h.store.activeProjectId()).toBeTruthy();
    });

    const origSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });

    try {
      h.store.setFiles({ "main.typ": "edited under quota\n" });
      flush();
      const ok = await h.store.flushSave();
      expect(ok).toBe(true);
      expect(saveSpy).toHaveBeenCalled();
      const saved = await repository.open(h.store.activeProjectId()!);
      expect(saved?.project.files["main.typ"]).toBe("edited under quota\n");

      // repository.save 自体が失敗したら connectGitHub は遷移しない
      saveSpy.mockRejectedValueOnce(new Error("IDB down"));
      await h.gitSync.connectGitHub("/?view=projects");
      expect(h.navigate).not.toHaveBeenCalled();
      expect(h.gitSync.syncError()?.kind).toBe("save_failed");
    } finally {
      setItemSpy.mockImplementation(origSetItem);
      setItemSpy.mockRestore();
      h.dispose();
    }
  });

  it("P1-6: fileShas 欠落かつ tree 再取得失敗でも、ローカル SHA 計算で commit が成功し巻き戻らない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    fakeGh.setOmitFileShas(true);
    fakeGh.setFailTreeGet(true);
    h.store.setFiles({ "main.typ": "v2\n" });
    flush();

    expect(await h.gitSync.checkpointSave("missing fileShas")).toBe(true);
    const updated = await repository.open(h.store.activeProjectId()!);
    expect(updated?.remote?.baseCommit).toBe(fakeGh.getHead());
    expect(updated?.remote?.baseShas["main.typ"]).toBe(
      await computeFileBlobSha("main.typ", "v2\n"),
    );
    h.dispose();
  });

  it("P2-1 & P2-2: truncated tree では削除せず、両側同一内容なら衝突にしない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    await fakeGh.putFile("keep.typ", "keep\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // P2-1: truncated tree から keep.typ が抜けていても消さない
    fakeGh.setTruncated(true);
    fakeGh.files.delete("keep.typ");
    fakeGh.advanceHead();
    const res1 = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(res1.outcome).toBe("updated");
    expect(h.store.files()["keep.typ"]).toBe("keep\n");

    // P2-2: 両側が同じ内容 "same\n" に変わっていれば衝突にしない
    fakeGh.setTruncated(false);
    await fakeGh.putFile("keep.typ", "keep\n");
    await fakeGh.putFile("main.typ", "same\n");
    fakeGh.advanceHead();
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "same\n" }));
    flush();

    const res2 = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(res2.outcome).toBe("updated");
    expect(h.gitSync.conflict()).toBeUndefined();
    h.dispose();
  });

  it("P1-2: CRLF テキストを LF として Editor に渡したとき、開くだけで onChange が発火せず編集時も LF を返す", async () => {
    const { render } = await import("@solidjs/web");
    const { Editor } = await import("../src/editor");
    const { EditorView } = await import("codemirror");

    const host = document.createElement("div");
    document.body.appendChild(host);
    const changes: string[] = [];
    const crlfSource = "line1\r\nline2\r\n";

    const dispose = render(
      () =>
        Editor({
          path: "ch.typ",
          initialValue: crlfSource,
          diagnostics: [],
          onChange: (val) => changes.push(val),
          onReady: () => {},
        }),
      host,
    );

    try {
      flush();
      // files() は LF 統一なので、Editor 側も LF のまま一致し、開くだけで onChange が呼ばれない
      expect(changes).toEqual([]);
      const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
      view.dispatch({ changes: { from: 0, insert: "prefix " } });
      expect(changes.length).toBe(1);
      expect(changes[0]).toBe("prefix line1\nline2\n");
    } finally {
      dispose();
      host.remove();
    }
  });

  it("N-2: CRLF 原稿でも files() は LF に統一され、SHA 計算・commit 送信時だけ CRLF へ戻す", async () => {
    const fakeGh = makeFakeGitHub();
    const crlfOriginal = "line1\r\nline2\r\nTARGET one\r\nTARGET two\r\n";
    const originalSha = await fakeGh.putFile("main.typ", crlfOriginal);
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // files() は LF に統一されるためコメント位置・検索位置が CodeMirror と一致する
    expect(h.store.files()["main.typ"]).toBe("line1\nline2\nTARGET one\nTARGET two\n");
    expect(h.store.activeProject()?.remote?.crlfPaths).toEqual(["main.typ"]);
    expect(h.gitSync.localDiff().changedPaths).toEqual([]);

    // 1 行編集して保存しても GitHub 上の改行コードは CRLF のまま保たれる
    h.store.setFiles({ "main.typ": "line1\nline2\nTARGET one edited\nTARGET two\n" });
    flush();
    expect(await h.gitSync.checkpointSave("edit crlf")).toBe(true);
    const lastCommit = fakeGh.commits.at(-1)!;
    const mainChange = lastCommit.changes.find((c) => c.path === "main.typ");
    expect(mainChange && "content" in mainChange ? mainChange.content : "").toBe(
      "line1\r\nline2\r\nTARGET one edited\r\nTARGET two\r\n",
    );
    expect(fakeGh.files.get("main.typ")).not.toBe(originalSha);
    h.dispose();
  });

  it("R-1: 取り込み中に別プロジェクトへ切り替えても、IndexedDB の最新内容を巻き戻さない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "a\n");
    await fakeGh.putFile("other.typ", "o1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    const repoProjectId = h.store.activeProjectId()!;
    const repoProject = h.store.activeProject()!;

    // 別プロジェクトを作成して切り替える直前に、元プロジェクトの編集を IDB へ保存
    await repository.save(repoProjectId, {
      files: { "main.typ": "a TYPED-IN-IDB\n", "other.typ": "o1\n" },
      active: "main.typ",
      entry: "main.typ",
    });
    await h.store.handleCreateProject("typst-paper", "別のローカル");
    await waitTicks();

    // 元プロジェクトに対して非重複取り込みを実行（古い写しの repoProject を渡す）
    await fakeGh.putFile("other.typ", "o2\n");
    fakeGh.advanceHead();
    const res = await h.gitSync.pullUpdatesIfNeeded(repoProject);
    expect(res.outcome).toBe("updated");

    const reloaded = await repository.open(repoProjectId);
    expect(reloaded?.project.files["main.typ"]).toBe("a TYPED-IN-IDB\n");
    expect(reloaded?.project.files["other.typ"]).toBe("o2\n");
    h.dispose();
  });

  it("R-3 & N-3: 対象外拡張子のみ push や 5MB 超化で unloadedPaths を更新し、削除後は解除する", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // 共著者が対象外拡張子 refs.yml だけを push（取得ファイル 0 件）
    await fakeGh.putFile("refs.yml", "author: B\n");
    fakeGh.advanceHead();
    const pull1 = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pull1.outcome).toBe("updated");
    expect(h.store.activeProject()?.remote?.unloadedPaths).toContain("refs.yml");

    // 同名新規追加して保存しようとすると止まる
    h.store.setFiles((prev) => ({ ...prev, "refs.yml": "mine\n" }));
    flush();
    expect(await h.gitSync.checkpointSave("collide")).toBe(false);
    expect(h.gitSync.syncError()?.kind).toBe("unloaded_collision");

    // GitHub 側で refs.yml が削除されて取り込んだら unloadedPaths から外れる（N-3）
    fakeGh.files.delete("refs.yml");
    fakeGh.advanceHead();
    const pull2 = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pull2.outcome).toBe("updated");
    expect(h.store.activeProject()?.remote?.unloadedPaths ?? []).not.toContain("refs.yml");
    h.dispose();
  });

  it.each([undefined, "thesis"])(
    "PDF を読み込まない版で開いたプロジェクトは、HEAD が同じでも再同期で PDF を取り込む（rootPath: %s）",
    async (rootPath) => {
      const fakeGh = makeFakeGitHub();
      const prefix = rootPath ? `${rootPath}/` : "";
      const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00]);
      await fakeGh.putFile(`${prefix}main.typ`, "v1\n");
      await fakeGh.putFile(`${prefix}a.pdf`, pdf);
      await fakeGh.putFile(`${prefix}huge.pdf`, new Uint8Array(5 * 1024 * 1024 + 1));
      const repository = new IndexedDbProjectRepository({
        store: createStorageFallbackStore(localStorage),
      });
      const h = createHarness(repository, fakeGh);
      await waitTicks();
      await h.gitSync.openRemoteRepo(
        {
          id: 1,
          owner: "octocat",
          name: "paper",
          fullName: "octocat/paper",
          defaultBranch: "main",
          private: false,
          installationId: 10,
          repositorySelection: "selected",
        },
        rootPath,
      );
      await waitTicks();

      // 旧版の状態（PDF は未読み込み）に戻す
      const opened = h.store.activeProject()!;
      const baseShas = { ...opened.remote!.baseShas };
      delete baseShas["a.pdf"];
      h.store.setFiles((prev) => {
        const { "a.pdf": _, ...rest } = prev;
        return rest;
      });
      flush();
      await h.store.flushSave();
      await h.store.updateProjectRemoteOnly(opened.id, {
        ...opened.remote!,
        baseShas,
        unloadedPaths: ["a.pdf", "huge.pdf"],
      });
      await waitTicks();

      const first = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
      await waitTicks();
      expect(first.outcome).toBe("updated");
      expect(h.store.files()["a.pdf"]).toBe(toDataUrl("application/pdf", pdf));
      const remote = h.store.activeProject()!.remote!;
      expect(remote.unloadedPaths).toEqual(["huge.pdf"]);
      // 取り込んだ PDF は差分にならず、次の保存で消されたり送り直されたりしない
      expect(remote.baseShas["a.pdf"]).toBe(
        await computeFileBlobSha("a.pdf", h.store.files()["a.pdf"]!),
      );
      // 5MB 超だけが残っていれば、再取得しない
      const second = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
      expect(second.outcome).toBe("up-to-date");
      h.dispose();
    },
  );

  it("N-1: ensureInitial 失敗時は保存失敗表示になり、localStorage へフォールバックしつつ flushSave は false を返す", async () => {
    const fakeGh = makeFakeGitHub();
    const brokenRepo = new IndexedDbProjectRepository({
      store: {
        getAll: async () => {
          throw new Error("IDB init failed");
        },
        get: async () => undefined,
        put: async () => {},
        delete: async () => {},
      },
    });
    const h = createHarness(brokenRepo, fakeGh, { "main.typ": "orig\n" });
    await waitTicks();

    expect(h.store.saveState()).toBe("failed");
    h.store.setFiles({ "main.typ": "orig EDIT\n" });
    flush();
    const ok = await h.store.flushSave();
    expect(ok).toBe(false);
    expect(h.store.saveState()).toBe("failed");
    expect(localStorage.getItem("eliss-web:project")).toContain("orig EDIT");
    await h.gitSync.connectGitHub("/?view=projects");
    expect(h.navigate).not.toHaveBeenCalled();
    h.dispose();
  });

  it("R-4 & R-5: 衝突取り込みで追跡済み対象外ファイルと truncated tree 未掲載ファイルが消えない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    await fakeGh.putFile("keep.typ", "keep\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // custom.yml を追加・保存（追跡対象外拡張子）
    h.store.setFiles((prev) => ({ ...prev, "custom.yml": "k: v\n" }));
    flush();
    expect(await h.gitSync.checkpointSave("add custom")).toBe(true);

    // truncated tree で keep.typ が未掲載、かつ main.typ が衝突
    fakeGh.setTruncated(true);
    fakeGh.files.delete("keep.typ");
    await fakeGh.putFile("main.typ", "remote\n");
    fakeGh.advanceHead();
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "local\n" }));
    flush();

    expect((await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!)).outcome).toBe(
      "conflict",
    );
    expect(await h.gitSync.resolveConflictTakeRemote()).toBe(true);
    expect(h.store.files()["main.typ"]).toBe("remote\n");
    expect(h.store.files()["custom.yml"]).toBe("k: v\n");
    expect(h.store.files()["keep.typ"]).toBe("keep\n");
    h.dispose();
  });

  it("R-1 連続入力 & P2-3 ファイル切り替え: deferred 遅延中の追記 5 回とファイル切り替えが適用後も失われない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "start\n");
    await fakeGh.putFile("other.typ", "o1\n");
    await fakeGh.putFile("notes.typ", "note\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    await fakeGh.putFile("other.typ", "o2\n");
    fakeGh.advanceHead();

    // SHA 計算を手動 deferred で確実に止め、追記とファイル切り替えがすべて計算中に終わるようにする
    let releaseDigest!: () => void;
    const digestGate = new Promise<void>((resolve) => {
      releaseDigest = resolve;
    });
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    let gated = true;
    const digestSpy = vi
      .spyOn(crypto.subtle, "digest")
      .mockImplementation(async (algorithm, data) => {
        if (gated) await digestGate;
        return origDigest(algorithm, data);
      });

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
      await waitTicks(2);

      // 毎回 prev に対して追記する（途中で消えたら次の入力でも復元されない）
      for (let i = 1; i <= 5; i++) {
        h.store.setFiles((prev) => ({
          ...prev,
          "main.typ": `${prev["main.typ"] ?? ""} +T${i}`,
        }));
        flush();
      }
      h.store.setActive("notes.typ");
      flush();

      gated = false;
      releaseDigest();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(h.store.files()["main.typ"]).toBe("start\n +T1 +T2 +T3 +T4 +T5");
      expect(h.store.files()["other.typ"]).toBe("o2\n");
      expect(h.store.active()).toBe("notes.typ");
    } finally {
      gated = false;
      releaseDigest();
      digestSpy.mockRestore();
      h.dispose();
    }
  });

  it("R-1 別プロジェクトから戻って入力: 計算開始後に元のプロジェクトへ戻って打った文字が消えない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "a\n");
    await fakeGh.putFile("other.typ", "o1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    const repoProjectId = h.store.activeProjectId()!;
    const repoProject = h.store.activeProject()!;

    // 別プロジェクトへ切り替え
    await h.store.handleCreateProject("typst-paper", "一時ローカル");
    await waitTicks();

    await fakeGh.putFile("other.typ", "o2\n");
    fakeGh.advanceHead();

    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    const digestSpy = vi
      .spyOn(crypto.subtle, "digest")
      .mockImplementation(async (algorithm, data) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return origDigest(algorithm, data);
      });

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(repoProject);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // 計算中に元のプロジェクトへ戻って入力する
      await h.store.handleOpenProject(repoProjectId);
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "a BACK\n" }));
      flush();

      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(h.store.files()["main.typ"]).toBe("a BACK\n");
      expect(h.store.files()["other.typ"]).toBe("o2\n");
    } finally {
      digestSpy.mockRestore();
      h.dispose();
    }
  });

  it("R-2: 起動遅延中にサンプルが編集されても、既存 LaTeX リポジトリをサンプルで上書きしない", async () => {
    const fakeGh = makeFakeGitHub();
    const texBody = "\\documentclass{article}\\begin{document}Real paper\\end{document}\n";
    await fakeGh.putFile("main.tex", texBody);
    const baseStore = createStorageFallbackStore(localStorage);
    const baseRepo = new IndexedDbProjectRepository({ store: baseStore });

    // 1 回目のセッションで main.tex リポを保存
    const h1 = createHarness(baseRepo, fakeGh);
    await waitTicks();
    await h1.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    const savedId = h1.store.activeProjectId()!;
    h1.dispose();

    // 起動時の ensureInitial を 150ms 遅延させて、その間に入力が走る状況を再現
    const delayedRepo = new IndexedDbProjectRepository({ store: baseStore });
    const origEnsure = delayedRepo.ensureInitial.bind(delayedRepo);
    vi.spyOn(delayedRepo, "ensureInitial").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return origEnsure();
    });

    window.history.replaceState({}, "", "/");
    const h2 = createHarness(delayedRepo, fakeGh);
    expect(h2.store.storeReady()).toBe(false);
    expect(h2.store.activeProjectId()).toBeUndefined();

    // 読み込み完了前にサンプルへ入力する
    h2.store.setFiles({ "main.typ": "sample TYPED-EARLY\n" });
    flush();
    await new Promise((resolve) => setTimeout(resolve, 250));
    flush();
    await new Promise((resolve) => setTimeout(resolve, 480));
    flush();

    const stored = await baseRepo.open(savedId);
    expect(stored?.project.files["main.tex"]).toBe(texBody);
    expect(stored?.project.files["main.typ"]).toBeUndefined();
    h2.dispose();
  });

  it("N-5: 改行混在ファイル（a\\nb\\r\\nc\\n）は未編集で差分0・偽衝突なし・他ファイル保存時に巻き込まない", async () => {
    const fakeGh = makeFakeGitHub();
    const mixed = "a\nb\r\nc\n";
    const mixedSha = await fakeGh.putFile("x.typ", mixed);
    await fakeGh.putFile("main.typ", "main v1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // (a) 開いただけでは差分 0、crlfPaths に入らず mixedEolShas に入る
    expect(h.store.activeProject()?.remote?.crlfPaths).toBeUndefined();
    expect(h.store.activeProject()?.remote?.mixedEolShas?.["x.typ"]).toBeTruthy();
    expect(h.gitSync.localDiff().changedPaths).toEqual([]);

    // (b) 共著者が x.typ へ追記しても偽衝突が起きない
    const mixedV2 = "a\nb\r\nc\nd\n";
    const mixedV2Sha = await fakeGh.putFile("x.typ", mixedV2);
    fakeGh.advanceHead();
    const pullRes = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pullRes.outcome).toBe("updated");
    expect(h.gitSync.conflict()).toBeUndefined();

    // (c) main.typ だけ編集して保存しても x.typ を巻き込んで commit しない
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "main v2\n" }));
    flush();
    expect(await h.gitSync.checkpointSave("edit main only")).toBe(true);
    const lastCommit = fakeGh.commits.at(-1)!;
    expect(lastCommit.changes.map((c) => c.path)).toEqual(["main.typ"]);
    expect(fakeGh.files.get("x.typ")).toBe(mixedV2Sha);
    expect(mixedV2Sha).not.toBe(mixedSha);
    h.dispose();
  });

  it("P2-1 & P2-2: CRLF ファイル改名後も crlfPaths を引き継ぎ、省略 tree 衝突時も未取得 CRLF パスを保持する", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "v1\n");
    await fakeGh.putFile("ch.typ", "l1\r\nl2\r\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // P2-1: ch.typ -> ch-new.typ へ改名すると crlfPaths も追従する
    h.store.renamePath("ch.typ", "ch-new.typ");
    await waitTicks();
    expect(h.store.activeProject()?.remote?.crlfPaths).toEqual(["ch-new.typ"]);

    // P2-2: 省略 tree で ch-new.typ が未掲載、かつ main.typ が衝突しても crlfPaths を保持する
    fakeGh.setTruncated(true);
    fakeGh.files.delete("ch.typ");
    await fakeGh.putFile("main.typ", "remote\n");
    fakeGh.advanceHead();
    h.store.setFiles((prev) => ({ ...prev, "main.typ": "local\n" }));
    flush();

    expect((await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!)).outcome).toBe(
      "conflict",
    );
    expect(await h.gitSync.resolveConflictTakeRemote()).toBe(true);
    expect(h.store.activeProject()?.remote?.crlfPaths).toEqual(["ch-new.typ"]);
    h.dispose();
  });

  it("V-1: IndexedDB 初期化失敗時は storeInitializing が false に戻り編集可能かつ localStorage へ保存される", async () => {
    const fakeGh = makeFakeGitHub();
    const brokenRepo = new IndexedDbProjectRepository({
      store: {
        getAll: async () => {
          throw new Error("IDB open error");
        },
        get: async () => undefined,
        put: async () => {},
        delete: async () => {},
      },
    });
    const h = createHarness(brokenRepo, fakeGh, { "main.typ": "orig\n" });
    expect(h.store.storeInitializing()).toBe(true);
    await waitTicks();

    expect(h.store.storeInitializing()).toBe(false);
    expect(h.store.saveState()).toBe("failed");

    const { render } = await import("@solidjs/web");
    const { Editor } = await import("../src/editor");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const disposeEditor = render(
      () =>
        Editor({
          path: "main.typ",
          initialValue: h.store.files()["main.typ"] ?? "",
          diagnostics: [],
          readOnly: h.store.storeInitializing(),
          onChange: (val) => h.store.setFiles({ "main.typ": val }),
          onReady: () => {},
        }),
      host,
    );
    try {
      flush();
      expect(host.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("true");
      h.store.setFiles({ "main.typ": "orig FALLBACK-EDIT\n" });
      flush();
      expect(await h.store.flushSave()).toBe(false);
      expect(localStorage.getItem("eliss-web:project")).toContain("FALLBACK-EDIT");
    } finally {
      disposeEditor();
      host.remove();
      h.dispose();
    }
  });

  it("V-2: 改行混在ファイルを編集・保存後に元文面へ戻すと差分1と検知され、2回目保存・共著者衝突が正常に動く", async () => {
    const fakeGh = makeFakeGitHub();
    const mixed = "a\nb\r\nc\n";
    await fakeGh.putFile("x.typ", mixed);
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();

    // 1 回目の編集・保存（commit 後に mixedEolShas から外れる）
    const normalized = "a\nb\nc\n";
    h.store.setFiles({ "x.typ": `${normalized}EDIT\n` });
    flush();
    expect(await h.gitSync.checkpointSave("first edit")).toBe(true);
    expect(h.store.activeProject()?.remote?.mixedEolShas).toBeUndefined();

    // 元文面へ戻すと差分 1 と検知される
    h.store.setFiles({ "x.typ": normalized });
    await waitTicks();
    expect(h.gitSync.localDiff().changedPaths).toEqual(["x.typ"]);

    // 共著者が更新した場合も偽「未編集」で上書きされず衝突検知される
    await fakeGh.putFile("x.typ", `${normalized}COAUTHOR\n`);
    fakeGh.advanceHead();
    const pullRes = await h.gitSync.pullUpdatesIfNeeded(h.store.activeProject()!);
    expect(pullRes.outcome).toBe("conflict");
    expect(h.gitSync.conflict()?.overlappingPaths).toEqual(["x.typ"]);
    h.gitSync.cancelConflict();

    // 2 回目の保存で元文面（LF）が commit される
    await fakeGh.putFile("x.typ", `${normalized}EDIT\n`);
    const prevCommit = fakeGh.getHead();
    const active = h.store.activeProject()!;
    await repository.updateRemote(active.id, {
      ...active.remote!,
      baseCommit: prevCommit,
    });
    await h.store.refreshProjects();
    expect(await h.gitSync.checkpointSave("revert to original")).toBe(true);
    expect(fakeGh.commits.at(-1)?.changes.map((c) => c.path)).toEqual(["x.typ"]);
    h.dispose();
  });

  it("V-3: 別原稿中に計算開始→元原稿へ戻って入力・保存→再び別原稿へ移動しても保存済み入力が消えない", async () => {
    const fakeGh = makeFakeGitHub();
    await fakeGh.putFile("main.typ", "a\n");
    await fakeGh.putFile("other.typ", "o1\n");
    const repository = new IndexedDbProjectRepository({
      store: createStorageFallbackStore(localStorage),
    });

    const h = createHarness(repository, fakeGh);
    await waitTicks();
    await h.gitSync.openRemoteRepo({
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: false,
      installationId: 10,
      repositorySelection: "selected",
    });
    await waitTicks();
    const repoProjectId = h.store.activeProjectId()!;
    const repoProject = h.store.activeProject()!;

    // 別プロジェクトへ移動
    await h.store.handleCreateProject("typst-paper", "一時ローカル");
    await waitTicks();
    const tempProjectId = h.store.activeProjectId()!;

    await fakeGh.putFile("other.typ", "o2\n");
    fakeGh.advanceHead();

    let releaseDigest!: () => void;
    const digestGate = new Promise<void>((resolve) => {
      releaseDigest = resolve;
    });
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    let gated = true;
    const digestSpy = vi
      .spyOn(crypto.subtle, "digest")
      .mockImplementation(async (algorithm, data) => {
        if (gated) await digestGate;
        return origDigest(algorithm, data);
      });

    try {
      // 計算開始時は非アクティブ
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(repoProject);
      await waitTicks(2);

      // 対象プロジェクトへ戻って入力・IDB 保存
      await h.store.handleOpenProject(repoProjectId);
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "a BACK\n" }));
      flush();
      expect(await h.store.flushSave()).toBe(true);

      // 再び別プロジェクトへ移動
      await h.store.handleOpenProject(tempProjectId);

      gated = false;
      releaseDigest();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");

      const reloaded = await repository.open(repoProjectId);
      expect(reloaded?.project.files["main.typ"]).toBe("a BACK\n");
      expect(reloaded?.project.files["other.typ"]).toBe("o2\n");
    } finally {
      gated = false;
      releaseDigest();
      digestSpy.mockRestore();
      h.dispose();
    }
  });

  it("V-4 回帰: readLatestSource() 待機中に元の原稿へ戻った場合は options.files() を採用する", async () => {
    const gh = makeFakeGitHub();
    const shaA = await gh.putFile("main.typ", "a\n");
    const shaB = await gh.putFile("b.typ", "b\n");
    const baseCommit = gh.getHead();

    gh.advanceHead();
    await gh.putFile("b.typ", "b co\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const created = await repository.createFromData?.(
      { files: { "main.typ": "a\n", "b.typ": "b\n" }, active: "main.typ", entry: "main.typ" },
      {
        title: "race-list",
        remote: {
          owner: "octocat",
          repo: "paper",
          branch: "main",
          baseCommit,
          baseShas: { "main.typ": shaA, "b.typ": shaB },
        },
      },
    );
    const repoProjectId = created!.id;
    await h.store.refreshProjects();

    let releaseList!: () => void;
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    const origList = repository.list.bind(repository);
    let listCallCount = 0;
    let gatedThird = false;
    const listSpy = vi.spyOn(repository, "list").mockImplementation(async () => {
      listCallCount++;
      // 3 回目が修正対象（apply 直前の再判定直前の readLatestSource()）
      if (listCallCount === 3) {
        gatedThird = true;
        await listGate;
      }
      return origList();
    });
    const saveSpy = vi.spyOn(repository, "saveWithRemote");

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(created!);
      await vi.waitFor(() => expect(gatedThird).toBe(true));

      // 3 回目の list() 待機中に元の原稿へ戻って最新状態になった状態を再現
      await h.store.handleOpenProject(repoProjectId);
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "a LIVE\n" }));
      flush();

      releaseList();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(saveSpy.mock.calls[0]?.[1].files["main.typ"]).toBe("a LIVE\n");
      expect(h.store.files()["main.typ"]).toBe("a LIVE\n");
      expect(h.store.files()["b.typ"]).toBe("b co\n");
    } finally {
      releaseList();
      saveSpy.mockRestore();
      listSpy.mockRestore();
      h.dispose();
    }
  });

  it("V-4 回帰 (RACE4): saveWithRemote 待機中に元の原稿へ戻っても最新リモート内容がエディタへ反映される", async () => {
    const gh = makeFakeGitHub();
    const shaA = await gh.putFile("main.typ", "a\n");
    const shaB = await gh.putFile("b.typ", "b\n");
    const baseCommit = gh.getHead();

    gh.advanceHead();
    await gh.putFile("b.typ", "b remote\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const created = await repository.createFromData?.(
      { files: { "main.typ": "a\n", "b.typ": "b\n" }, active: "main.typ", entry: "main.typ" },
      {
        title: "race-save",
        remote: {
          owner: "octocat",
          repo: "paper",
          branch: "main",
          baseCommit,
          baseShas: { "main.typ": shaA, "b.typ": shaB },
        },
      },
    );
    const repoProjectId = created!.id;
    await h.store.refreshProjects();

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const origSave = repository.saveWithRemote!.bind(repository);
    let gatedOnce = false;
    const saveSpy = vi
      .spyOn(repository, "saveWithRemote")
      .mockImplementation(async (id, project, remote) => {
        if (!gatedOnce) {
          gatedOnce = true;
          await saveGate;
        }
        return origSave(id, project, remote);
      });

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(created!);
      await vi.waitFor(() => expect(gatedOnce).toBe(true));

      // 非アクティブで saveWithRemote を始めた後に、保存完了前に対象原稿へ戻る
      await h.store.handleOpenProject(repoProjectId);
      releaseSave();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(h.store.files()["b.typ"]).toBe("b remote\n");
    } finally {
      releaseSave();
      saveSpy.mockRestore();
      h.dispose();
    }
  });

  it("ローカル下書きの昇格: 非空リポでパス衝突時はエラー停止、空リポは初回 commit して remote を付与する", async () => {
    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    let capturedBaseCommit: unknown;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
      if (url.pathname === "/api/repos/octocat/empty/tree") {
        return jsonRes({
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        });
      }
      if (url.pathname === "/api/repos/octocat/empty/commits") {
        const body = JSON.parse(String(init?.body)) as { baseCommit: unknown };
        capturedBaseCommit = body.baseCommit;
        return jsonRes({
          commitSha: "c".repeat(40),
          treeSha: "d".repeat(40),
          fileShas: {},
        });
      }
      if (url.pathname === "/api/repos/octocat/nonempty/tree") {
        return jsonRes({
          branch: "main",
          headCommit: "e".repeat(40),
          treeSha: "f".repeat(40),
          truncated: false,
          files: [{ path: "main.typ", sha: "1".repeat(40), size: 5, mode: "100644" }],
        });
      }
      return jsonRes({ error: "not_found" }, 404);
    };

    const h = createHarness(repository, { fetchImpl: fakeFetch });
    await waitTicks();
    try {
      await h.store.handleCreateProject("typst-paper", "昇格テスト下書き");
      await waitTicks();
      const initialId = h.store.activeProjectId()!;

      // 非空リポで main.typ が衝突する場合はエラー停止
      const collisionOk = await h.gitSync.promoteToGitHub(
        {
          id: 1,
          owner: "octocat",
          name: "nonempty",
          fullName: "octocat/nonempty",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Initial commit",
      );
      expect(collisionOk).toBe(false);
      expect(h.gitSync.syncError()?.kind).toBe("promote_collision");
      expect(h.gitSync.syncError()?.paths).toContain("main.typ");

      // 空リポは baseCommit: null で初回作成して remote を付与
      const ok = await h.gitSync.promoteToGitHub(
        {
          id: 2,
          owner: "octocat",
          name: "empty",
          fullName: "octocat/empty",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Initial commit",
      );
      expect(ok).toBe(true);
      expect(capturedBaseCommit).toBeNull();
      const updated = await repository.open(initialId);
      expect(updated?.remote?.owner).toBe("octocat");
      expect(updated?.remote?.repo).toBe("empty");
      expect(updated?.remote?.baseCommit).toBe("c".repeat(40));
    } finally {
      h.dispose();
    }
  });

  it("P0-A: 非空リポへ昇格した次のチェックポイント保存で未読み込みの既存ファイルを delete しない", async () => {
    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const capturedChanges: CommitChange[][] = [];

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
      if (url.pathname === "/api/repos/octocat/readme-repo/tree") {
        return jsonRes({
          branch: "main",
          headCommit: "1".repeat(40),
          treeSha: "2".repeat(40),
          truncated: false,
          files: [
            { path: "README.md", sha: "a".repeat(40), size: 10, mode: "100644" },
            { path: "LICENSE", sha: "b".repeat(40), size: 10, mode: "100644" },
          ],
        });
      }
      if (url.pathname === "/api/repos/octocat/readme-repo/commits") {
        const body = JSON.parse(String(init?.body)) as { changes: CommitChange[] };
        capturedChanges.push(body.changes);
        return jsonRes({
          commitSha: "3".repeat(40),
          treeSha: "4".repeat(40),
          fileShas: {},
        });
      }
      return jsonRes({ error: "not_found" }, 404);
    };

    const h = createHarness(repository, { fetchImpl: fakeFetch });
    await waitTicks();
    try {
      await h.store.handleCreateProject("typst-paper", "README付き昇格");
      await waitTicks();
      const ok = await h.gitSync.promoteToGitHub(
        {
          id: 10,
          owner: "octocat",
          name: "readme-repo",
          fullName: "octocat/readme-repo",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Promote draft",
      );
      expect(ok).toBe(true);
      const saved = await h.store.activeProject();
      expect(saved?.remote?.baseShas).not.toHaveProperty("README.md");
      expect(saved?.remote?.baseShas).not.toHaveProperty("LICENSE");
      expect(saved?.remote?.unloadedPaths).toEqual(["LICENSE", "README.md"]);

      // 次の編集・保存で README.md / LICENSE に delete: true が飛ばない
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "= Edited\n" }));
      flush();
      expect(await h.gitSync.checkpointSave("edit after promote")).toBe(true);
      const secondChanges = capturedChanges[1] ?? [];
      expect(secondChanges.some((ch) => "delete" in ch && ch.delete)).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("P0-B: 紐づけ済み原稿で tree が empty: true を返してもローカルファイルを消さずエラー停止する", async () => {
    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });

    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
      if (url.pathname === "/api/repos/octocat/paper/tree") {
        return jsonRes({
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        });
      }
      return jsonRes({ error: "not_found" }, 404);
    };

    const h = createHarness(repository, { fetchImpl: fakeFetch });
    await waitTicks();
    try {
      const created = await repository.createFromData?.(
        { files: { "main.typ": "= Keep me\n" }, active: "main.typ", entry: "main.typ" },
        {
          title: "linked-paper",
          remote: {
            owner: "octocat",
            repo: "paper",
            branch: "main",
            baseCommit: "1".repeat(40),
            baseShas: { "main.typ": "2".repeat(40) },
          },
        },
      );
      await h.store.refreshProjects();
      const res = await h.gitSync.pullUpdatesIfNeeded(created!);
      expect(res.outcome).toBe("error");
      expect(h.gitSync.syncError()?.errorCode).toBe("repository_empty");
      const reloaded = await repository.open(created!.id);
      expect(reloaded?.project.files["main.typ"]).toBe("= Keep me\n");
      expect(reloaded?.remote?.baseCommit).toBe("1".repeat(40));
    } finally {
      h.dispose();
    }
  });

  it("P1-C / P1-D / P1-F / P2-L: 画像空リポ昇格・同一SHA再試行・別原稿切替保護・truncated拒否", async () => {
    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    let blobPostCalled = false;
    let emptyCommitChanges: unknown[] = [];
    let retryCommitChanges: unknown[] = [];
    let switchedCommitChanges: Array<{ path: string; content?: string }> = [];
    let releaseSwitchTree!: () => void;
    const switchTreeGate = new Promise<void>((resolve) => {
      releaseSwitchTree = resolve;
    });
    let switchTreeStarted = false;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
      if (url.pathname.endsWith("/blobs") && init?.method === "POST") {
        blobPostCalled = true;
        return jsonRes({ error: "conflict" }, 409);
      }
      if (url.pathname === "/api/repos/octocat/img-empty/tree") {
        return jsonRes({
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        });
      }
      if (url.pathname === "/api/repos/octocat/img-empty/commits") {
        const body = JSON.parse(String(init?.body)) as { changes: unknown[] };
        emptyCommitChanges = body.changes;
        return jsonRes({ commitSha: "a".repeat(40), treeSha: "b".repeat(40), fileShas: {} });
      }
      if (url.pathname === "/api/repos/octocat/truncated/tree") {
        return jsonRes({
          branch: "main",
          headCommit: "1".repeat(40),
          treeSha: "2".repeat(40),
          truncated: true,
          files: [],
        });
      }
      if (url.pathname === "/api/repos/octocat/retry/tree") {
        const sameSha = await computeFileBlobSha("a.typ", "same\n");
        return jsonRes({
          branch: "main",
          headCommit: "1".repeat(40),
          treeSha: "2".repeat(40),
          truncated: false,
          files: [{ path: "a.typ", sha: sameSha, size: 5, mode: "100644" }],
        });
      }
      if (url.pathname === "/api/repos/octocat/retry/commits") {
        const body = JSON.parse(String(init?.body)) as { changes: unknown[] };
        retryCommitChanges = body.changes;
        return jsonRes({ commitSha: "c".repeat(40), treeSha: "d".repeat(40), fileShas: {} });
      }
      if (url.pathname === "/api/repos/octocat/switch/tree") {
        switchTreeStarted = true;
        await switchTreeGate;
        return jsonRes({
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        });
      }
      if (url.pathname === "/api/repos/octocat/switch/commits") {
        const body = JSON.parse(String(init?.body)) as {
          changes: Array<{ path: string; content?: string }>;
        };
        switchedCommitChanges = body.changes;
        return jsonRes({ commitSha: "e".repeat(40), treeSha: "f".repeat(40), fileShas: {} });
      }
      return jsonRes({ error: "not_found" }, 404);
    };

    const h = createHarness(repository, { fetchImpl: fakeFetch });
    await waitTicks();
    try {
      // P1-C: 画像を含む下書きの空リポ昇格
      const imgProj = await repository.createFromData?.(
        {
          files: {
            "main.typ": "= Img\n",
            "fig.png": "data:image/png;base64,iVBORw0KGgo=",
          },
          active: "main.typ",
          entry: "main.typ",
        },
        { title: "img-draft" },
      );
      await h.store.refreshProjects();
      await h.store.handleOpenProject(imgProj!.id);
      const okImg = await h.gitSync.promoteToGitHub(
        {
          id: 1,
          owner: "octocat",
          name: "img-empty",
          fullName: "octocat/img-empty",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Initial image",
      );
      expect(okImg).toBe(true);
      expect(blobPostCalled).toBe(false);
      expect(
        emptyCommitChanges.some(
          (ch) =>
            typeof ch === "object" &&
            ch !== null &&
            "encoding" in ch &&
            (ch as { encoding: string }).encoding === "base64",
        ),
      ).toBe(true);

      // P2-L: truncated tree は安全に拒否
      const truncProj = await repository.createFromData?.(
        { files: { "main.typ": "= T\n" }, active: "main.typ", entry: "main.typ" },
        { title: "trunc-draft" },
      );
      await h.store.refreshProjects();
      await h.store.handleOpenProject(truncProj!.id);
      const okTrunc = await h.gitSync.promoteToGitHub(
        {
          id: 2,
          owner: "octocat",
          name: "truncated",
          fullName: "octocat/truncated",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Initial",
      );
      expect(okTrunc).toBe(false);
      expect(h.gitSync.syncError()?.message).toBe("truncated_tree");

      // P1-D: 同一 SHA の同名ファイルは衝突扱いせず再試行できる
      const retryProj = await repository.createFromData?.(
        {
          files: { "a.typ": "same\n", "b.typ": "new\n" },
          active: "a.typ",
          entry: "a.typ",
        },
        { title: "retry-draft" },
      );
      await h.store.refreshProjects();
      await h.store.handleOpenProject(retryProj!.id);
      const okRetry = await h.gitSync.promoteToGitHub(
        {
          id: 3,
          owner: "octocat",
          name: "retry",
          fullName: "octocat/retry",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Retry promote",
      );
      expect(okRetry).toBe(true);
      expect(retryCommitChanges.map((c) => (c as { path: string }).path)).toEqual(["b.typ"]);

      // P1-F: 昇格中に別原稿へ切り替えても元の原稿が commit される
      const draftA = await repository.createFromData?.(
        { files: { "main.typ": "DRAFT_A\n" }, active: "main.typ", entry: "main.typ" },
        { title: "draft-a" },
      );
      const secretB = await repository.createFromData?.(
        { files: { "main.typ": "SECRET_B\n" }, active: "main.typ", entry: "main.typ" },
        { title: "secret-b" },
      );
      await h.store.refreshProjects();
      await h.store.handleOpenProject(draftA!.id);
      const switchPromise = h.gitSync.promoteToGitHub(
        {
          id: 4,
          owner: "octocat",
          name: "switch",
          fullName: "octocat/switch",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
        "Switch promote",
      );
      await vi.waitFor(() => expect(switchTreeStarted).toBe(true));
      await h.store.handleOpenProject(secretB!.id);
      releaseSwitchTree();
      expect(await switchPromise).toBe(true);
      expect(switchedCommitChanges[0]?.content).toBe("DRAFT_A\n");
    } finally {
      releaseSwitchTree();
      h.dispose();
    }
  });

  it("P2-G: saveWithRemote 待機中に元の原稿へ戻って入力した文字を保持する", async () => {
    const gh = makeFakeGitHub();
    const shaA = await gh.putFile("main.typ", "a\n");
    const shaB = await gh.putFile("b.typ", "b\n");
    const baseCommit = gh.getHead();

    gh.advanceHead();
    await gh.putFile("b.typ", "b remote\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const created = await repository.createFromData?.(
      { files: { "main.typ": "a\n", "b.typ": "b\n" }, active: "main.typ", entry: "main.typ" },
      {
        title: "race-g",
        remote: {
          owner: "octocat",
          repo: "paper",
          branch: "main",
          baseCommit,
          baseShas: { "main.typ": shaA, "b.typ": shaB },
        },
      },
    );
    const repoProjectId = created!.id;
    await h.store.refreshProjects();

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const origSave = repository.saveWithRemote!.bind(repository);
    let gatedOnce = false;
    const saveSpy = vi
      .spyOn(repository, "saveWithRemote")
      .mockImplementation(async (id, project, remote) => {
        if (!gatedOnce) {
          gatedOnce = true;
          await saveGate;
        }
        return origSave(id, project, remote);
      });

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(created!);
      await vi.waitFor(() => expect(gatedOnce).toBe(true));

      await h.store.handleOpenProject(repoProjectId);
      h.store.setFiles((prev) => ({ ...prev, "main.typ": "a TYPED\n" }));
      flush();

      releaseSave();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(h.store.files()["main.typ"]).toBe("a TYPED\n");
      expect(h.store.files()["b.typ"]).toBe("b remote\n");
    } finally {
      releaseSave();
      saveSpy.mockRestore();
      h.dispose();
    }
  });

  it("P2-G 副作用: saveWithRemote 待機中に GitHub 側でも変わったファイルへ入力すると、入力を残しつつ remote を旧値維持する", async () => {
    const gh = makeFakeGitHub();
    const shaA = await gh.putFile("main.typ", "a\n");
    const baseCommit = gh.getHead();

    gh.advanceHead();
    await gh.putFile("main.typ", "a\nCOAUTHOR\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const created = await repository.createFromData?.(
      { files: { "main.typ": "a\n" }, active: "main.typ", entry: "main.typ" },
      {
        title: "race-g-conflict",
        remote: {
          owner: "octocat",
          repo: "paper",
          branch: "main",
          baseCommit,
          baseShas: { "main.typ": shaA },
        },
      },
    );
    const repoProjectId = created!.id;
    await h.store.refreshProjects();

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const origSave = repository.saveWithRemote!.bind(repository);
    let gatedOnce = false;
    const saveSpy = vi
      .spyOn(repository, "saveWithRemote")
      .mockImplementation(async (id, project, remote) => {
        if (!gatedOnce) {
          gatedOnce = true;
          await saveGate;
        }
        return origSave(id, project, remote);
      });

    try {
      const pullPromise = h.gitSync.pullUpdatesIfNeeded(created!);
      await vi.waitFor(() => expect(gatedOnce).toBe(true));

      await h.store.handleOpenProject(repoProjectId);
      h.store.setFiles({ "main.typ": "a TYPED\n" });
      flush();

      releaseSave();
      const res = await pullPromise;
      expect(res.outcome).toBe("updated");
      expect(h.store.files()["main.typ"]).toBe("a TYPED\n");
      const reloaded = await repository.open(repoProjectId);
      expect(reloaded?.remote?.baseCommit).toBe(baseCommit);
      expect(reloaded?.remote?.baseShas["main.typ"]).toBe(shaA);
    } finally {
      releaseSave();
      saveSpy.mockRestore();
      h.dispose();
    }
  });

  it("P0-B: resolveConflictTakeRemote は空リポの remoteTree を拒否してローカル原稿を守る", async () => {
    const gh = makeFakeGitHub();
    const shaA = await gh.putFile("main.typ", "a\n");
    const baseCommit = gh.getHead();

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const created = await repository.createFromData?.(
      { files: { "main.typ": "local\n" }, active: "main.typ", entry: "main.typ" },
      {
        title: "resolve-empty",
        remote: {
          owner: "octocat",
          repo: "paper",
          branch: "main",
          baseCommit,
          baseShas: { "main.typ": shaA },
        },
      },
    );
    await h.store.refreshProjects();
    await h.store.handleOpenProject(created!.id);

    // 衝突発生を模擬して remoteTree を empty にして resolveConflictTakeRemote を呼ぶ
    gh.advanceHead();
    await gh.putFile("main.typ", "remote\n");
    expect((await h.gitSync.pullUpdatesIfNeeded(created!)).outcome).toBe("conflict");
    const currentConflict = h.gitSync.conflict();
    expect(currentConflict).toBeDefined();
    Object.assign(currentConflict!.remoteTree, { empty: true, headCommit: null, files: [] });

    expect(await h.gitSync.resolveConflictTakeRemote()).toBe(false);
    expect(h.gitSync.syncError()).toEqual({ kind: "not_found", errorCode: "repository_empty" });
    expect(h.store.files()["main.typ"]).toBe("local\n");
    const reloaded = await repository.open(created!.id);
    expect(reloaded?.project.files["main.typ"]).toBe("local\n");
    expect(reloaded?.remote?.baseCommit).toBe(baseCommit);
    h.dispose();
  });

  it("normalizeRemoteRootPath は有効なサブディレクトリを正規化し危険なパスを拒否する", () => {
    expect(normalizeRemoteRootPath("")).toBeUndefined();
    expect(normalizeRemoteRootPath("   ")).toBeUndefined();
    expect(normalizeRemoteRootPath("2026-bachelor-thesis")).toBe("2026-bachelor-thesis");
    expect(normalizeRemoteRootPath("papers/css-2026")).toBe("papers/css-2026");
    expect(normalizeRemoteRootPath("  papers/css-2026  ")).toBe("papers/css-2026");

    for (const invalid of [
      "/papers/css-2026",
      "papers/css-2026/",
      "../other",
      "papers/../other",
      "./papers",
      "papers/./css",
      "papers//css",
      "papers\\css",
      "C:/papers",
      ".git",
      "papers/.git",
      ".GIT/hooks",
      "papers\0css",
      "papers\ncss",
      "\nthesis",
      "papers\u0085css",
      "papers\u200bcss",
      "\ufeffthesis",
    ]) {
      expect(() => normalizeRemoteRootPath(invalid)).toThrow();
    }
  });

  it("モノレポ rootPath 指定時は対象サブディレクトリ外を一切読まず・変更せず・削除しない", async () => {
    const gh = makeFakeGitHub();
    await gh.putFile(
      "thesis/main.tex",
      "\\documentclass{article}\n\\begin{document}\nv1\n\\end{document}\n",
    );
    await gh.putFile(
      "thesis/.review/threads/t1.json",
      JSON.stringify({ id: "t1", file: "main.tex", status: "open", comments: [] }),
    );
    const thesis2Sha = await gh.putFile("thesis-2/main.typ", "= Thesis 2\nPREFIX TRAP\n");
    const otherPaperSha = await gh.putFile("other-paper/main.typ", "= Other Paper\nDO NOT TOUCH\n");
    const readmeSha = await gh.putFile("README.md", "# Monorepo\nDO NOT DELETE\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const repoSummary = {
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: true,
      installationId: 10,
      repositorySelection: "selected" as const,
    };

    // 1. rootPath: "thesis" で開く
    await h.gitSync.openRemoteRepo(repoSummary, "thesis");
    await waitTicks();
    const thesisProject = h.store.activeProject();
    expect(thesisProject?.remote?.rootPath).toBe("thesis");
    expect(Object.keys(h.store.files()).sort()).toEqual([".review/threads/t1.json", "main.tex"]);
    expect(Object.keys(thesisProject!.remote!.baseShas).sort()).toEqual([
      ".review/threads/t1.json",
      "main.tex",
    ]);
    expect(thesisProject?.remote?.unloadedPaths).toBeUndefined();

    // 同一リポの別サブディレクトリは別プロジェクトとして開ける
    await h.gitSync.openRemoteRepo(repoSummary, "other-paper");
    await waitTicks();
    const otherProject = h.store.activeProject();
    expect(otherProject?.id).not.toBe(thesisProject?.id);
    expect(otherProject?.remote?.rootPath).toBe("other-paper");
    expect(Object.keys(otherProject!.project.files)).toEqual(["main.typ"]);

    // thesis 側に戻って編集・コメント追加・チェックポイント保存
    await h.store.handleOpenProject(thesisProject!.id);
    await waitTicks();
    h.store.setFiles({
      "main.tex": "\\documentclass{article}\n\\begin{document}\nv2\n\\end{document}\n",
      ".review/threads/t1.json": JSON.stringify({
        id: "t1",
        file: "main.tex",
        status: "open",
        comments: [{ author: "alice", body: "check" }],
      }),
      ".review/threads/t2.json": JSON.stringify({
        id: "t2",
        file: "main.tex",
        status: "open",
        comments: [{ author: "bob", body: "new" }],
      }),
    });
    flush();

    expect(await h.gitSync.checkpointSave("update thesis")).toBe(true);
    await waitTicks();

    // 送信された commit の全パスが thesis/ プレフィックス付きであること
    const lastCommit = gh.commits[gh.commits.length - 1]!;
    expect(lastCommit.changes.every((c) => c.path.startsWith("thesis/"))).toBe(true);
    expect(lastCommit.changes.some((c) => "delete" in c && c.delete)).toBe(false);
    // リモートの他論文・thesis-2・README.md が一切変更・削除されていないこと
    expect(gh.files.get("thesis-2/main.typ")).toBe(thesis2Sha);
    expect(gh.files.get("other-paper/main.typ")).toBe(otherPaperSha);
    expect(gh.files.get("README.md")).toBe(readmeSha);

    // 2. 409 衝突発生 -> リモート版取り込みでも他論文・thesis-2・README.md が守られ、thesis/ 外が混入しないこと
    h.store.setFiles({
      ...h.store.files(),
      "main.tex": "\\documentclass{article}\n\\begin{document}\nlocal-edit\n\\end{document}\n",
    });
    flush();
    gh.advanceHead();
    await gh.putFile(
      "thesis/main.tex",
      "\\documentclass{article}\n\\begin{document}\nremote-edit\n\\end{document}\n",
    );

    expect(await h.gitSync.checkpointSave("conflict save")).toBe(false);
    expect(h.gitSync.syncState()).toBe("conflict");
    expect(await h.gitSync.resolveConflictTakeRemote()).toBe(true);
    await waitTicks();

    expect(h.store.files()["main.tex"]).toContain("remote-edit");
    expect(Object.keys(h.store.files()).sort()).toEqual([
      ".review/threads/t1.json",
      ".review/threads/t2.json",
      "main.tex",
    ]);
    expect(h.store.activeProject()?.remote?.rootPath).toBe("thesis");
    expect(h.store.activeProject()?.remote?.unloadedPaths).toBeUndefined();
    expect(gh.files.get("thesis-2/main.typ")).toBe(thesis2Sha);
    expect(gh.files.get("other-paper/main.typ")).toBe(otherPaperSha);
    expect(gh.files.get("README.md")).toBe(readmeSha);

    h.dispose();
  });

  it("rootPath が既存ファイルと衝突する場合や存在しないサブディレクトリを開く場合は拒否する", async () => {
    const gh = makeFakeGitHub();
    const readmeSha = await gh.putFile("README.md", "# Monorepo\n");
    const mainSha = await gh.putFile("thesis/main.tex", "v1\n");

    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, gh);
    await waitTicks();

    const repoSummary = {
      id: 1,
      owner: "octocat",
      name: "paper",
      fullName: "octocat/paper",
      defaultBranch: "main",
      private: true,
      installationId: 10,
      repositorySelection: "selected" as const,
    };

    const beforeCount = (await repository.list()).length;

    // 1. openRemoteRepo: 既存ファイル自身・親パス衝突を拒否
    await h.gitSync.openRemoteRepo(repoSummary, "README.md");
    expect(h.gitSync.reposError()?.errorCode).toBe("root_path_collision");
    await h.gitSync.openRemoteRepo(repoSummary, "thesis/main.tex");
    expect(h.gitSync.reposError()?.errorCode).toBe("root_path_collision");
    await h.gitSync.openRemoteRepo(repoSummary, "README.md/sub");
    expect(h.gitSync.reposError()?.errorCode).toBe("root_path_collision");

    // 2. openRemoteRepo: 存在しないサブディレクトリ（0件）を拒否し空プロジェクトを作らない
    await h.gitSync.openRemoteRepo(repoSummary, "thesiss");
    expect(h.gitSync.reposError()?.errorCode).toBe("root_path_not_found");
    expect((await repository.list()).length).toBe(beforeCount);

    // 3. promoteToGitHub: 既存ファイル衝突は拒否して commit を送らない
    await h.store.handleCreateProject("typst-paper", "モノレポ昇格テスト下書き");
    await waitTicks();
    expect(await h.gitSync.promoteToGitHub(repoSummary, "bad promote", "README.md")).toBe(false);
    expect(h.gitSync.syncError()?.errorCode).toBe("root_path_collision");
    expect(await h.gitSync.promoteToGitHub(repoSummary, "bad promote", "thesis/main.tex")).toBe(
      false,
    );
    expect(h.gitSync.syncError()?.errorCode).toBe("root_path_collision");
    expect(gh.commits).toHaveLength(0);

    // 4. promoteToGitHub: 空サブディレクトリへの新規昇格は許可する
    expect(await h.gitSync.promoteToGitHub(repoSummary, "new paper", "new-paper")).toBe(true);
    expect(gh.commits).toHaveLength(1);
    expect(gh.commits[0]!.changes.every((c) => c.path.startsWith("new-paper/"))).toBe(true);
    expect(gh.files.get("README.md")).toBe(readmeSha);
    expect(gh.files.get("thesis/main.tex")).toBe(mainSha);

    h.dispose();
  });

  it("openRemoteRepo は空リポジトリで repository_empty の案内エラーを設定する", async () => {
    const emptyFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
      if (url.pathname === "/api/session") {
        return jsonRes({ login: "octocat", userId: 1, expiresAt: Date.now() + 3600_000 });
      }
      if (url.pathname === "/api/repos") {
        return jsonRes({ repositories: [], hasAllRepositoriesSelection: false });
      }
      if (url.pathname.endsWith("/tree")) {
        return jsonRes({
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        });
      }
      return jsonRes({ error: "not_found" }, 404);
    };
    const baseStore = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store: baseStore });
    const h = createHarness(repository, { ...makeFakeGitHub(), fetchImpl: emptyFetch });
    await waitTicks();

    await h.gitSync.openRemoteRepo({
      id: 2,
      owner: "octocat",
      name: "empty-repo",
      fullName: "octocat/empty-repo",
      defaultBranch: "main",
      private: true,
      installationId: 10,
      repositorySelection: "selected",
    });

    expect(h.gitSync.reposError()).toEqual({ kind: "not_found", errorCode: "repository_empty" });
    expect(await repository.list()).toHaveLength(0);
    h.dispose();
  });
});
