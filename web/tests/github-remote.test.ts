import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import {
  buildMcpConfigSnippet,
  bytesToFileContent,
  computeAllBlobShas,
  computeFileBlobSha,
  computeGitBlobSha,
  createGitHubRemote,
  diffShas,
  GitHubApiError,
  isElissSupportedPath,
  MAX_REMOTE_FILE_BYTES,
  suggestCheckpointCommitMessage,
  supportedTreeShas,
  type RemoteTreeData,
} from "../src/github-remote";
import { formatGitSyncError } from "../src/git-sync-dialogs";
import { useGitSync } from "../src/hooks/use-git-sync";
import { IndexedDbProjectRepository } from "../src/project-repository";
import {
  createStorageFallbackStore,
  type ProjectRecord,
  type ProjectRemote,
} from "../src/projects";
import { toDataUrl, type Files, type Project } from "../src/files";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Git blob SHA 計算と差分算出", () => {
  it("既知の git hash-object 期待値と一致する", async () => {
    const emptySha = await computeGitBlobSha(new Uint8Array(0));
    expect(emptySha).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");

    const helloSha = await computeGitBlobSha(new TextEncoder().encode("hello world\n"));
    expect(helloSha).toBe("3b18e512dba79e4c8300dd08aeb37f8e728b8dad");

    const textSha = await computeFileBlobSha("main.typ", "hello world\n");
    expect(textSha).toBe("3b18e512dba79e4c8300dd08aeb37f8e728b8dad");

    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const imgDataUrl = toDataUrl("image/png", imgBytes);
    const imgSha = await computeFileBlobSha("fig.png", imgDataUrl);
    expect(imgSha).toBe(await computeGitBlobSha(imgBytes));
  });

  it("Eliss 対応パスと 5MB 上限でフィルタリングできる", () => {
    expect(isElissSupportedPath("main.typ")).toBe(true);
    expect(isElissSupportedPath("paper.tex")).toBe(true);
    expect(isElissSupportedPath("refs.bib")).toBe(true);
    expect(isElissSupportedPath("styles/jsai.bst")).toBe(true);
    expect(isElissSupportedPath("style.sty")).toBe(true);
    expect(isElissSupportedPath("cls.cls")).toBe(true);
    expect(isElissSupportedPath("README.md")).toBe(true);
    expect(isElissSupportedPath("meta.json")).toBe(true);
    expect(isElissSupportedPath("fig/a.png")).toBe(true);
    expect(isElissSupportedPath(".review/threads/t1.json")).toBe(true);
    expect(isElissSupportedPath(".review/authors.json")).toBe(true);
    expect(isElissSupportedPath("script.py")).toBe(false);
    expect(isElissSupportedPath("archive.zip")).toBe(false);

    const tree: RemoteTreeData = {
      branch: "main",
      headCommit: "1".repeat(40),
      treeSha: "2".repeat(40),
      truncated: false,
      files: [
        { path: "main.typ", sha: "a".repeat(40), size: 10, mode: "100644" },
        { path: "big.png", sha: "b".repeat(40), size: MAX_REMOTE_FILE_BYTES + 1, mode: "100644" },
        { path: "ignored.bin", sha: "c".repeat(40), size: 10, mode: "100644" },
        { path: ".review/threads/t1.json", sha: "d".repeat(40), size: 20, mode: "100644" },
      ],
    };
    expect(supportedTreeShas(tree)).toEqual({
      "main.typ": "a".repeat(40),
      ".review/threads/t1.json": "d".repeat(40),
    });
  });

  it("追加・変更・削除・.review/・画像の差分を正しく分類する", () => {
    const base = {
      "main.typ": "1".repeat(40),
      "old.typ": "2".repeat(40),
      "fig.png": "3".repeat(40),
      ".review/threads/t1.json": "4".repeat(40),
    };
    const current = {
      "main.typ": "9".repeat(40),
      "fig.png": "3".repeat(40),
      "new.typ": "5".repeat(40),
      ".review/threads/t1.json": "8".repeat(40),
    };
    expect(diffShas(current, base)).toEqual({
      added: ["new.typ"],
      modified: [".review/threads/t1.json", "main.typ"],
      deleted: ["old.typ"],
      changedPaths: [".review/threads/t1.json", "main.typ", "new.typ", "old.typ"],
    });
  });

  it("bytesToFileContent が画像を data URL に、テキストを UTF-8 文字列へ変換する", () => {
    const pngBytes = new Uint8Array([1, 2, 3, 4]);
    expect(bytesToFileContent("fig.png", pngBytes)).toBe(toDataUrl("image/png", pngBytes));
    expect(bytesToFileContent("main.typ", new TextEncoder().encode("こんにちは"))).toBe(
      "こんにちは",
    );
  });
});

describe("GitHubRemote API クライアント", () => {
  it("401 / 403 rate_limited / 429 / 403 forbidden / 409 を適切に分類する", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "github_unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ error: "rate_limited" }, 403, { "Retry-After": "120" }))
      .mockResolvedValueOnce(
        jsonResponse({ error: "rate_limited" }, 429, { "X-RateLimit-Reset": "1700000000" }),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "forbidden" }, 403))
      .mockResolvedValueOnce(jsonResponse({ error: "conflict", headCommit: "f".repeat(40) }, 409));

    const remote = createGitHubRemote({ fetch: mockFetch });

    await expect(remote.listRepos()).rejects.toMatchObject({
      name: "GitHubApiError",
      kind: "github_unauthorized",
      status: 401,
    });
    await expect(remote.listRepos()).rejects.toMatchObject({
      kind: "rate_limited",
      status: 403,
      retryAfter: "120",
    });
    await expect(remote.listRepos()).rejects.toMatchObject({
      kind: "rate_limited",
      status: 429,
      rateLimitReset: "1700000000",
    });
    await expect(remote.listRepos()).rejects.toMatchObject({
      kind: "forbidden",
      status: 403,
    });
    await expect(
      remote.createCommit("o", "r", {
        branch: "main",
        baseCommit: "a".repeat(40),
        message: "msg",
        changes: [{ path: "main.typ", content: "x" }],
      }),
    ).rejects.toMatchObject({
      kind: "conflict",
      status: 409,
      headCommit: "f".repeat(40),
    });
  });

  it("commitAndSyncShas が fileShas 欠落時に tree 再取得に頼らずローカル SHA 計算で補完する", async () => {
    const newCommit = "c".repeat(40);
    const treeSha = "t".repeat(40);
    const mainSha = await computeFileBlobSha("main.typ", "= Title");
    const reviewSha = await computeFileBlobSha(".review/threads/t1.json", "{}");

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        commitSha: newCommit,
        treeSha,
        fileShas: { "main.typ": mainSha }, // .review/threads/t1.json が欠落
      }),
    );

    const remote = createGitHubRemote({ fetch: mockFetch });
    const result = await remote.commitAndSyncShas({
      owner: "octocat",
      repo: "paper",
      branch: "main",
      baseCommit: "a".repeat(40),
      baseShas: {},
      message: "save",
      changes: [
        { path: "main.typ", content: "= Title" },
        { path: ".review/threads/t1.json", content: "{}" },
      ],
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      commitSha: newCommit,
      baseShas: {
        "main.typ": mainSha,
        ".review/threads/t1.json": reviewSha,
      },
    });
  });

  it("getTree が If-None-Match を送り 304 を notModified として返す", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"abc"' } }));

    const remote = createGitHubRemote({ fetch: mockFetch });
    const res = await remote.getTree("octocat", "paper", "main", '"abc"');
    expect(res).toEqual({ notModified: true, etag: '"abc"' });
    const init = mockFetch.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)["If-None-Match"]).toBe('"abc"');
  });
});

describe("useGitSync の取り込み・409 非重複自動リトライ・409 重複退避", () => {
  async function setupSyncHarness(initialFiles: Files, remoteInfo: ProjectRemote) {
    localStorage.clear();
    const store = createStorageFallbackStore(localStorage);
    const repository = new IndexedDbProjectRepository({ store });
    const record = await repository.createFromData(
      { files: initialFiles, active: "main.typ", entry: "main.typ" },
      { title: "paper", remote: remoteInfo },
    );

    const [projects, setProjects] = createSignal<ProjectRecord[]>([record]);
    const [files, setFiles] = createSignal<Files>({ ...initialFiles });
    const [active, setActive] = createSignal("main.typ");
    const [entry, setEntry] = createSignal("main.typ");

    const refreshProjects = async () => {
      setProjects(await repository.list());
    };
    const saveRemoteSnapshot = async (id: string, project: Project, nextRemote: ProjectRemote) => {
      const updated = await repository.saveWithRemote(id, project, nextRemote);
      if (updated) {
        setFiles({ ...updated.project.files });
        setActive(updated.project.active);
        setEntry(updated.project.entry ?? updated.project.active);
      }
      await refreshProjects();
      return updated;
    };
    const updateProjectRemoteOnly = async (id: string, nextRemote: ProjectRemote) => {
      const updated = await repository.updateRemote(id, nextRemote);
      await refreshProjects();
      return updated;
    };

    const flushSave = vi.fn(async () => {});
    const navigate = vi.fn();

    const makeSync = (remote: ReturnType<typeof createGitHubRemote>) =>
      createRoot((dispose) => {
        const sync = useGitSync({
          remote,
          repository,
          projects,
          activeProject: () => projects().find((p) => p.id === record.id),
          files,
          active,
          entry,
          flushSave,
          refreshProjects,
          createProjectFromDataAndOpen: async () => undefined,
          saveRemoteSnapshot,
          updateProjectRemoteOnly,
          openProjectById: async () => {},
          navigate,
        });
        return { sync, dispose };
      });

    return { repository, record, projects, files, setFiles, flushSave, navigate, makeSync };
  }

  it("409 で変更パスが非重複なら GitHub 側だけ取り込んで自動で再保存する", async () => {
    const baseFiles = { "main.typ": "v1\n", "notes.md": "old\n" };
    const baseShas = await computeAllBlobShas(baseFiles);
    const baseCommit = "1".repeat(40);
    const remoteHead = "2".repeat(40);
    const savedCommit = "3".repeat(40);
    const newNotesContent = "from github\n";
    const newNotesSha = await computeFileBlobSha("notes.md", newNotesContent);
    const editedMainContent = "from local\n";
    const editedMainSha = await computeFileBlobSha("main.typ", editedMainContent);

    const h = await setupSyncHarness(baseFiles, {
      owner: "octocat",
      repo: "paper",
      branch: "main",
      baseCommit,
      baseShas,
    });
    h.setFiles({ ...baseFiles, "main.typ": editedMainContent });
    flush();

    const remote = {
      getSession: vi.fn(async () => ({
        login: "octocat",
        userId: 1,
        expiresAt: Date.now() + 99999,
      })),
      logout: vi.fn(async () => {}),
      listRepos: vi.fn(async () => ({ repositories: [], hasAllRepositoriesSelection: false })),
      getTree: vi.fn(async () => ({
        notModified: false as const,
        etag: `"${remoteHead}"`,
        data: {
          branch: "main",
          headCommit: remoteHead,
          treeSha: "a".repeat(40),
          truncated: false,
          files: [
            { path: "main.typ", sha: baseShas["main.typ"]!, size: 3, mode: "100644" },
            { path: "notes.md", sha: newNotesSha, size: 12, mode: "100644" },
          ],
        },
      })),
      getBlob: vi.fn(async () => new TextEncoder().encode(newNotesContent)),
      createBlob: vi.fn(async () => "b".repeat(40)),
      createCommit: vi.fn(),
      fetchFilesForTree: vi.fn(async () => ({
        files: { "notes.md": newNotesContent },
        shas: { "notes.md": newNotesSha },
        skippedPaths: [],
        unloadedPaths: [],
        crlfPaths: [],
        mixedEolShas: {},
      })),
      buildCommitChanges: vi.fn(async () => [{ path: "main.typ", content: editedMainContent }]),
      commitAndSyncShas: vi
        .fn()
        .mockRejectedValueOnce(
          new GitHubApiError({ kind: "conflict", status: 409, headCommit: remoteHead }),
        )
        .mockResolvedValueOnce({
          commitSha: savedCommit,
          baseShas: { "main.typ": editedMainSha, "notes.md": newNotesSha },
        }),
    };

    const { sync, dispose } = h.makeSync(remote as ReturnType<typeof createGitHubRemote>);
    try {
      const ok = await sync.checkpointSave("auto retry commit");
      expect(ok).toBe(true);
      expect(remote.commitAndSyncShas).toHaveBeenCalledTimes(2);
      expect(h.files()["main.typ"]).toBe(editedMainContent);
      expect(h.files()["notes.md"]).toBe(newNotesContent);
      const updated = await h.repository.open(h.record.id);
      expect(updated?.remote?.baseCommit).toBe(savedCommit);
    } finally {
      dispose();
    }
  });

  it("409 でパス重複すると衝突状態になり、取り込み選択で自分の変更を新ローカルプロジェクトへ退避する", async () => {
    const baseFiles = { "main.typ": "v1\n" };
    const baseShas = await computeAllBlobShas(baseFiles);
    const baseCommit = "1".repeat(40);
    const remoteHead = "2".repeat(40);
    const remoteMain = "from github\n";
    const remoteMainSha = await computeFileBlobSha("main.typ", remoteMain);
    const localMain = "from local\n";

    const h = await setupSyncHarness(baseFiles, {
      owner: "octocat",
      repo: "paper",
      branch: "main",
      baseCommit,
      baseShas,
    });
    h.setFiles({ "main.typ": localMain });
    flush();

    const remote = {
      getSession: vi.fn(async () => null),
      logout: vi.fn(async () => {}),
      listRepos: vi.fn(async () => ({ repositories: [], hasAllRepositoriesSelection: false })),
      getTree: vi.fn(async () => ({
        notModified: false as const,
        data: {
          branch: "main",
          headCommit: remoteHead,
          treeSha: "a".repeat(40),
          truncated: false,
          files: [{ path: "main.typ", sha: remoteMainSha, size: 12, mode: "100644" }],
        },
      })),
      getBlob: vi.fn(async () => new TextEncoder().encode(remoteMain)),
      createBlob: vi.fn(async () => "b".repeat(40)),
      createCommit: vi.fn(),
      fetchFilesForTree: vi.fn(async () => ({
        files: { "main.typ": remoteMain },
        shas: { "main.typ": remoteMainSha },
        skippedPaths: [],
        unloadedPaths: [],
        crlfPaths: [],
        mixedEolShas: {},
      })),
      buildCommitChanges: vi.fn(async () => [{ path: "main.typ", content: localMain }]),
      commitAndSyncShas: vi.fn(async () => {
        throw new GitHubApiError({ kind: "conflict", status: 409, headCommit: remoteHead });
      }),
    };

    const { sync, dispose } = h.makeSync(remote as ReturnType<typeof createGitHubRemote>);
    try {
      const ok = await sync.checkpointSave("conflict commit");
      expect(ok).toBe(false);
      expect(sync.conflict()?.overlappingPaths).toEqual(["main.typ"]);

      const resolved = await sync.resolveConflictTakeRemote();
      expect(resolved).toBe(true);
      expect(sync.conflict()).toBeUndefined();
      expect(h.files()["main.typ"]).toBe(remoteMain);

      const all = await h.repository.list();
      expect(all).toHaveLength(2);
      const backup = all.find((item) => item.id !== h.record.id);
      expect(backup?.remote).toBeUndefined();
      expect(backup?.project.files["main.typ"]).toBe(localMain);
    } finally {
      dispose();
    }
  });

  it("openRemoteRepo が空リポジトリで repository_empty エラーコードを設定し専用案内を返す", async () => {
    const baseFiles = { "main.typ": "v1\n" };
    const baseShas = await computeAllBlobShas(baseFiles);
    const h = await setupSyncHarness(baseFiles, {
      owner: "octocat",
      repo: "other-paper",
      branch: "main",
      baseCommit: "1".repeat(40),
      baseShas,
    });
    const remote: Partial<ReturnType<typeof createGitHubRemote>> = {
      getTree: vi.fn(async () => ({
        notModified: false as const,
        data: {
          branch: "main",
          headCommit: null,
          treeSha: null,
          truncated: false,
          empty: true,
          files: [],
        },
      })),
    };

    const { sync, dispose } = h.makeSync(remote as ReturnType<typeof createGitHubRemote>);
    try {
      await sync.openRemoteRepo({
        id: 1,
        owner: "octocat",
        name: "empty-paper",
        fullName: "octocat/empty-paper",
        defaultBranch: "main",
        private: true,
        installationId: 10,
        repositorySelection: "selected",
      });
      expect(sync.reposError()).toEqual({ kind: "not_found", errorCode: "repository_empty" });
      expect(formatGitSyncError(sync.reposError()!)).toBe(
        "このリポジトリはまだ空です。ローカル原稿を開き、右上メニューの「GitHub に保存」から初回コミットを作成してください。",
      );
      expect(formatGitSyncError({ kind: "not_found" })).toBe(
        "対象のリポジトリまたはファイルが見つかりません。",
      );
    } finally {
      dispose();
    }
  });
});

describe("buildMcpConfigSnippet", () => {
  it("packages/review-core/src/mcp.ts と --project を含む有効な JSON を生成する", () => {
    const parsed = JSON.parse(buildMcpConfigSnippet("octocat/thesis-paper")) as {
      mcpServers: { "eliss-review": { command: string; args: string[] } };
    };
    expect(parsed.mcpServers["eliss-review"].command).toBe("node");
    expect(parsed.mcpServers["eliss-review"].args).toEqual([
      "/path/to/eliss/packages/review-core/src/mcp.ts",
      "--project",
      "/path/to/thesis-paper",
    ]);
  });
});

describe("suggestCheckpointCommitMessage", () => {
  const diffOf = (changedPaths: string[]) => ({
    added: [],
    modified: changedPaths,
    deleted: [],
    changedPaths,
  });

  it("初回昇格（promoteMode）で日英の既定メッセージを返す", () => {
    expect(
      suggestCheckpointCommitMessage(diffOf([]), {}, { promoteMode: true, locale: "ja" }),
    ).toBe("feat: 初回原稿とレビューを保存");
    expect(
      suggestCheckpointCommitMessage(diffOf([]), {}, { promoteMode: true, locale: "en" }),
    ).toBe("feat: initial manuscript checkpoint");
  });

  it("変更が空の場合は空文字を返す", () => {
    expect(suggestCheckpointCommitMessage(diffOf([]), {}, { locale: "ja" })).toBe("");
    expect(suggestCheckpointCommitMessage(diffOf([]), {}, { locale: "en" })).toBe("");
  });

  it(".review/ スレッドのみ変更の場合に件数入りメッセージを返す", () => {
    const diff = diffOf([".review/threads/t1.json", ".review/threads/t2.json"]);
    expect(suggestCheckpointCommitMessage(diff, {}, { locale: "ja" })).toBe(
      "review: コメント 2 件を更新",
    );
    expect(suggestCheckpointCommitMessage(diff, {}, { locale: "en" })).toBe(
      "review: update 2 review threads",
    );
    const single = diffOf([".review/threads/t1.json"]);
    expect(suggestCheckpointCommitMessage(single, {}, { locale: "en" })).toBe(
      "review: update 1 review thread",
    );
  });

  it("単一原稿ファイルのみ変更の場合に見出しを拾って反映する", () => {
    const files = {
      "main.tex": "\\section{Introduction}\nBody text.\n",
      "chapter1.typ": "= はじめに\n本文です。\n",
    };
    expect(suggestCheckpointCommitMessage(diffOf(["main.tex"]), files, { locale: "ja" })).toBe(
      "edit: main.tex（Introduction）を更新",
    );
    expect(suggestCheckpointCommitMessage(diffOf(["main.tex"]), files, { locale: "en" })).toBe(
      "edit: update main.tex (Introduction)",
    );
    expect(suggestCheckpointCommitMessage(diffOf(["chapter1.typ"]), files, { locale: "ja" })).toBe(
      "edit: chapter1.typ（はじめに）を更新",
    );
    expect(suggestCheckpointCommitMessage(diffOf(["notes.md"]), files, { locale: "ja" })).toBe(
      "edit: notes.md を更新",
    );
    expect(suggestCheckpointCommitMessage(diffOf(["main.tex"]), {}, { locale: "en" })).toBe(
      "edit: update main.tex",
    );
  });

  it("原稿＋.review/ の複合変更を要約する", () => {
    const diff = diffOf(["main.tex", ".review/threads/t1.json"]);
    expect(suggestCheckpointCommitMessage(diff, {}, { locale: "ja" })).toBe(
      "checkpoint: main.tex とコメント 1 件を保存",
    );
    expect(suggestCheckpointCommitMessage(diff, {}, { locale: "en" })).toBe(
      "checkpoint: save main.tex and 1 review thread",
    );
  });

  it("複数ファイル変更と複数ファイル＋.review/ を要約する", () => {
    const multi = diffOf(["fig.png", "main.tex", "refs.bib"]);
    expect(suggestCheckpointCommitMessage(multi, {}, { locale: "ja" })).toBe(
      "edit: main.tex ほか 2 ファイルを更新",
    );
    expect(suggestCheckpointCommitMessage(multi, {}, { locale: "en" })).toBe(
      "edit: update main.tex and 2 other files",
    );

    const multiWithReview = diffOf(["fig.png", "main.tex", ".review/threads/t1.json"]);
    expect(suggestCheckpointCommitMessage(multiWithReview, {}, { locale: "ja" })).toBe(
      "checkpoint: main.tex ほか 1 ファイルとコメント 1 件を保存",
    );
    expect(suggestCheckpointCommitMessage(multiWithReview, {}, { locale: "en" })).toBe(
      "checkpoint: save main.tex, 1 other file, and 1 review thread",
    );
  });

  it("m1 / m2 / m3 / m7: サロゲート保護・authors.json 区別・LaTeX 入れ子見出し・制御文字とラベル除去", () => {
    // m1: 40 文字境界で絵文字を分断しない
    const emojiHeading = `= ${"あ".repeat(39)}😀後ろ`;
    const emojiMsg = suggestCheckpointCommitMessage(
      diffOf(["main.typ"]),
      { "main.typ": emojiHeading },
      { locale: "ja" },
    );
    expect(emojiMsg).toBe(`edit: main.typ（${"あ".repeat(39)}😀）を更新`);
    expect(emojiMsg).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);

    // m7: 制御文字と Typst ラベルを除去
    const dirtyTyp = "= はじめに\x00\x07 <intro>\n本文\n";
    expect(
      suggestCheckpointCommitMessage(
        diffOf(["main.typ"]),
        { "main.typ": dirtyTyp },
        { locale: "ja" },
      ),
    ).toBe("edit: main.typ（はじめに）を更新");

    // m2: .review/authors.json をコメント件数として数えない
    expect(
      suggestCheckpointCommitMessage(
        diffOf(["main.typ", ".review/authors.json"]),
        {},
        { locale: "ja" },
      ),
    ).toBe("checkpoint: main.typ とレビュー設定 1 件を保存");
    expect(
      suggestCheckpointCommitMessage(
        diffOf(["main.typ", ".review/authors.json"]),
        {},
        { locale: "en" },
      ),
    ).toBe("checkpoint: save main.typ and 1 review file");

    // m3: LaTeX のオプション引数・入れ子装飾を正しく抽出
    expect(
      suggestCheckpointCommitMessage(
        diffOf(["main.tex"]),
        { "main.tex": "\\section[短い]{長い見出し}\n" },
        { locale: "ja" },
      ),
    ).toBe("edit: main.tex（長い見出し）を更新");
    expect(
      suggestCheckpointCommitMessage(
        diffOf(["main.tex"]),
        { "main.tex": "\\section{\\textbf{X} の話}\n" },
        { locale: "ja" },
      ),
    ).toBe("edit: main.tex（X の話）を更新");
  });
});

describe("PDF の取り込みとコミット", () => {
  // UTF-8 として読めないバイトを含める
  const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0xfe, 0x0a]);

  it("取り込んだ PDF は data URL になり、blob SHA が tree の値と一致する", async () => {
    expect(isElissSupportedPath("fig/a.PDF")).toBe(true);
    const content = bytesToFileContent("fig/a.pdf", PDF);
    expect(content).toBe(toDataUrl("application/pdf", PDF));
    // CRLF 指定があっても中身を書き換えない
    expect(await computeFileBlobSha("fig/a.pdf", content, new Set(["fig/a.pdf"]))).toBe(
      await computeGitBlobSha(PDF),
    );
  });

  it("data URL の文字列ではなく、PDF のバイト列を blob として送る", async () => {
    const sent: { content: string; encoding: string }[] = [];
    const remote = createGitHubRemote({
      fetch: async (_input, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return jsonResponse({ sha: "a".repeat(40) });
      },
    });
    const files = { "a.pdf": toDataUrl("application/pdf", PDF) };
    const diff = diffShas({ "a.pdf": "x" }, {});
    const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

    expect(await remote.buildCommitChanges("o", "r", files, diff)).toEqual([
      { path: "a.pdf", blobSha: "a".repeat(40) },
    ]);
    expect(sent[0].encoding).toBe("base64");
    expect(decode(sent[0].content)).toEqual(PDF);

    const [inline] = await remote.buildCommitChanges("o", "r", files, diff, undefined, {
      inlineBase64: true,
    });
    expect(inline).toMatchObject({ path: "a.pdf", encoding: "base64" });
    expect(decode((inline as { content: string }).content)).toEqual(PDF);
  });
});
