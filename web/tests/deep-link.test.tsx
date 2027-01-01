import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "solid-js";
import {
  buildRepoDeepLinkReturnTo,
  formatDeepLinkTarget,
  parseRepoDeepLink,
} from "../src/deep-link";
import type { GitHubRemote, RemoteRepoSummary } from "../src/github-remote";
import { useGitSync } from "../src/hooks/use-git-sync";
import { IndexedDbProjectRepository } from "../src/project-repository";
import { createStorageFallbackStore, type ProjectRecord } from "../src/projects";
import { EMPTY_PROJECT } from "../src/files";

const SAMPLE_REPO: RemoteRepoSummary = {
  id: 101,
  owner: "Hyd3-14",
  name: "papers",
  fullName: "Hyd3-14/papers",
  private: true,
  defaultBranch: "main",
  installationId: 1,
};

function createFakeRemote(overrides: Partial<GitHubRemote> = {}): GitHubRemote {
  return {
    getSession: vi.fn(async () => ({ login: "advisor", userId: 42 })),
    logout: vi.fn(async () => undefined),
    listRepos: vi.fn(async () => ({
      repositories: [SAMPLE_REPO],
      hasAllRepositoriesSelection: false,
    })),
    getTree: vi.fn(async () => ({
      notModified: false as const,
      etag: '"etag-1"',
      data: {
        owner: "Hyd3-14",
        repo: "papers",
        branch: "main",
        headCommit: "abc123",
        empty: false,
        truncated: false,
        files: [
          {
            path: "projects/2026-bachelor/thesis/main.tex",
            sha: "sha-main",
            size: 32,
            mode: "100644",
          },
          {
            path: "projects/2026-other/secret.tex",
            sha: "sha-other",
            size: 20,
            mode: "100644",
          },
        ],
      },
    })),
    fetchFilesForTree: vi.fn(async (_owner, _repo, tree) => ({
      files: Object.fromEntries(tree.files.map((f) => [f.path, `% content of ${f.path}`])),
      baseShas: Object.fromEntries(tree.files.map((f) => [f.path, f.sha])),
      crlfPaths: [],
      mixedEolShas: {},
      unloadedPaths: [],
    })),
    buildCommitChanges: vi.fn(async () => []),
    commitAndSyncShas: vi.fn(async () => ({ commitSha: "def456", baseShas: {} })),
    ...overrides,
  };
}

describe("parseRepoDeepLink", () => {
  it("repo と root を正規化して返す", () => {
    const res = parseRepoDeepLink("?repo=Hyd3-14/papers&root=projects/2026-bachelor/thesis");
    expect(res).toEqual({
      kind: "valid",
      link: {
        owner: "Hyd3-14",
        repo: "papers",
        fullName: "Hyd3-14/papers",
        rootPath: "projects/2026-bachelor/thesis",
      },
    });
    if (res.kind === "valid") {
      expect(buildRepoDeepLinkReturnTo(res.link)).toBe(
        "/?repo=Hyd3-14%2Fpapers&root=projects%2F2026-bachelor%2Fthesis",
      );
      expect(formatDeepLinkTarget(res.link)).toBe("Hyd3-14/papers/projects/2026-bachelor/thesis");
    }
  });

  it("root なしの repo のみを受け付ける", () => {
    const res = parseRepoDeepLink("?repo=Hyd3-14/papers");
    expect(res).toEqual({
      kind: "valid",
      link: {
        owner: "Hyd3-14",
        repo: "papers",
        fullName: "Hyd3-14/papers",
      },
    });
    if (res.kind === "valid") {
      expect(buildRepoDeepLinkReturnTo(res.link)).toBe("/?repo=Hyd3-14%2Fpapers");
      expect(formatDeepLinkTarget(res.link)).toBe("Hyd3-14/papers");
    }
  });

  it("repo が空または未指定なら none を返す", () => {
    expect(parseRepoDeepLink("")).toEqual({ kind: "none" });
    expect(parseRepoDeepLink("?view=projects")).toEqual({ kind: "none" });
    expect(parseRepoDeepLink("?repo=   ")).toEqual({ kind: "none" });
  });

  it("不正な repo 形式を拒否する", () => {
    expect(parseRepoDeepLink("?repo=invalid-no-slash")).toEqual({
      kind: "invalid_repo",
      rawRepo: "invalid-no-slash",
    });
    expect(parseRepoDeepLink("?repo=a/b/c")).toEqual({
      kind: "invalid_repo",
      rawRepo: "a/b/c",
    });
    expect(parseRepoDeepLink("?repo=../evil")).toEqual({
      kind: "invalid_repo",
      rawRepo: "../evil",
    });
  });

  it("不正な root パスを拒否する", () => {
    expect(parseRepoDeepLink("?repo=Hyd3-14/papers&root=../escape")).toEqual({
      kind: "invalid_root_path",
      rawRoot: "../escape",
    });
    expect(parseRepoDeepLink("?repo=Hyd3-14/papers&root=.git/hooks")).toEqual({
      kind: "invalid_root_path",
      rawRoot: ".git/hooks",
    });
  });
});

describe("useGitSync deep link", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ログイン済みなら指定 repo と rootPath に絞って自動で開く", async () => {
    const remote = createFakeRemote();
    const repository = new IndexedDbProjectRepository(
      createStorageFallbackStore(localStorage),
      () => EMPTY_PROJECT,
    );
    const created: Array<{ files: Record<string, string>; rootPath?: string }> = [];

    let dispose!: () => void;
    let store!: ReturnType<typeof useGitSync>;
    createRoot((d) => {
      dispose = d;
      store = useGitSync({
        remote,
        repository,
        projects: () => [],
        activeProject: () => undefined,
        files: () => EMPTY_PROJECT.files,
        active: () => EMPTY_PROJECT.active,
        entry: () => EMPTY_PROJECT.entry,
        flushSave: async () => true,
        refreshProjects: async () => undefined,
        createProjectFromDataAndOpen: async (project, opts) => {
          created.push({
            files: project.files as Record<string, string>,
            rootPath: opts.remote?.rootPath,
          });
          return {
            id: "p-deep",
            title: opts.title,
            engine: "tex",
            project,
            remote: opts.remote,
            createdAt: 1,
            updatedAt: 1,
          };
        },
        saveRemoteSnapshot: async () => undefined,
        updateProjectRemoteOnly: async () => undefined,
        openProjectById: async () => undefined,
        storeReady: () => true,
        initialSearch: "?repo=hyd3-14/papers&root=projects/2026-bachelor/thesis",
      });
    });

    await vi.waitFor(() => {
      expect(created).toHaveLength(1);
    });
    expect(created[0].rootPath).toBe("projects/2026-bachelor/thesis");
    expect(Object.keys(created[0].files)).toEqual(["main.tex"]);
    expect(store.pendingDeepLink()).toBeUndefined();
    expect(store.reposError()).toBeUndefined();
    dispose();
  });

  it("未ログインなら pendingDeepLink を保持し、connectGitHub がディープリンクの returnTo を使う", async () => {
    const remote = createFakeRemote({
      getSession: vi.fn(async () => null),
    });
    const repository = new IndexedDbProjectRepository(
      createStorageFallbackStore(localStorage),
      () => EMPTY_PROJECT,
    );
    const navigate = vi.fn();

    let dispose!: () => void;
    let store!: ReturnType<typeof useGitSync>;
    createRoot((d) => {
      dispose = d;
      store = useGitSync({
        remote,
        repository,
        projects: () => [],
        activeProject: () => undefined,
        files: () => EMPTY_PROJECT.files,
        active: () => EMPTY_PROJECT.active,
        entry: () => EMPTY_PROJECT.entry,
        flushSave: async () => true,
        refreshProjects: async () => undefined,
        createProjectFromDataAndOpen: async () => undefined,
        saveRemoteSnapshot: async () => undefined,
        updateProjectRemoteOnly: async () => undefined,
        openProjectById: async () => undefined,
        storeReady: () => true,
        initialSearch: "?repo=Hyd3-14/papers&root=projects/2026-bachelor/thesis",
        navigate,
      });
    });

    await vi.waitFor(() => {
      expect(store.sessionLoading()).toBe(false);
    });
    const link = store.pendingDeepLink();
    expect(link).toBeDefined();
    await store.connectGitHub(buildRepoDeepLinkReturnTo(link!));
    expect(navigate).toHaveBeenCalledWith(
      "/api/auth/login?returnTo=%2F%3Frepo%3DHyd3-14%252Fpapers%26root%3Dprojects%252F2026-bachelor%252Fthesis",
    );
    dispose();
  });

  it("対象リポジトリが一覧にない場合は deep_link_repo_not_found エラーを返す", async () => {
    const remote = createFakeRemote({
      listRepos: vi.fn(async () => ({
        repositories: [],
        hasAllRepositoriesSelection: false,
      })),
    });
    const repository = new IndexedDbProjectRepository(
      createStorageFallbackStore(localStorage),
      () => EMPTY_PROJECT,
    );

    let dispose!: () => void;
    let store!: ReturnType<typeof useGitSync>;
    createRoot((d) => {
      dispose = d;
      store = useGitSync({
        remote,
        repository,
        projects: () => [] as ProjectRecord[],
        activeProject: () => undefined,
        files: () => EMPTY_PROJECT.files,
        active: () => EMPTY_PROJECT.active,
        entry: () => EMPTY_PROJECT.entry,
        flushSave: async () => true,
        refreshProjects: async () => undefined,
        createProjectFromDataAndOpen: async () => undefined,
        saveRemoteSnapshot: async () => undefined,
        updateProjectRemoteOnly: async () => undefined,
        openProjectById: async () => undefined,
        storeReady: () => true,
        initialSearch: "?repo=Hyd3-14/missing-repo",
      });
    });

    await vi.waitFor(() => {
      expect(store.reposError()?.errorCode).toBe("deep_link_repo_not_found");
    });
    expect(store.reposError()?.message).toBe("Hyd3-14/missing-repo");
    dispose();
  });
});
