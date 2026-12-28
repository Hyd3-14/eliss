// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { type ApiEnv, createApiApp } from "../worker/api.ts";
import { MAX_BLOB_BYTES, MAX_COMMIT_CHANGES, MAX_COMMIT_TOTAL_BYTES } from "../worker/github.ts";
import {
  encryptSession,
  importSessionKey,
  SESSION_COOKIE_NAME_LOCAL,
  SESSION_COOKIE_NAME_SECURE,
} from "../worker/session.ts";

const ORIGIN = "https://eliss-web.example.workers.dev";
const LOCAL_ORIGIN = "http://localhost:5173";
const TEST_SESSION_KEY = "33".repeat(32);
const BASE_COMMIT = "a".repeat(40);
const OTHER_COMMIT = "b".repeat(40);
const BASE_TREE = "c".repeat(40);
const NEW_TREE = "d".repeat(40);
const NEW_COMMIT = "e".repeat(40);
const BLOB_SHA = "f".repeat(40);

function makeApiEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    GITHUB_CLIENT_ID: "Iv23liTestClientId",
    GITHUB_APP_SLUG: "eliss-dev",
    GITHUB_CLIENT_SECRET: "test-client-secret-value",
    SESSION_KEY: TEST_SESSION_KEY,
    ...overrides,
  };
}

async function makeSessionCookie(
  options: { expiresAt?: number; accessToken?: string; secure?: boolean } = {},
): Promise<string> {
  const key = await importSessionKey(TEST_SESSION_KEY);
  const token = await encryptSession(
    {
      accessToken: options.accessToken ?? "ghu_test_token",
      expiresAt: options.expiresAt ?? 2_000_000_000_000,
      login: "Hyd3-14",
      userId: 12345,
    },
    key!,
  );
  const name = options.secure === false ? SESSION_COOKIE_NAME_LOCAL : SESSION_COOKIE_NAME_SECURE;
  return `${name}=${token}`;
}

function expectCoopCoep(response: Response): void {
  expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");
  expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
}

describe("Worker GitHub API 中継層 (/api/repos*)", () => {
  it("未認証・期限切れ・改ざん時は 401、SESSION_KEY 未設定時は 503 を返す", async () => {
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const env = makeApiEnv();

    const noCookie = await app.request(`${ORIGIN}/api/repos`, undefined, env);
    expect(noCookie.status).toBe(401);
    expectCoopCoep(noCookie);
    expect(noCookie.headers.get("Cache-Control")).toBe("no-store");

    const expiredCookie = await makeSessionCookie({ expiresAt: 1_699_999_999_000 });
    const expiredRes = await app.request(
      `${ORIGIN}/api/repos`,
      { headers: { Cookie: expiredCookie } },
      env,
    );
    expect(expiredRes.status).toBe(401);

    const tamperedCookie = `${SESSION_COOKIE_NAME_SECURE}=v1.tampered`;
    const tamperedRes = await app.request(
      `${ORIGIN}/api/repos`,
      { headers: { Cookie: tamperedCookie } },
      env,
    );
    expect(tamperedRes.status).toBe(401);

    const unconfiguredRes = await app.request(
      `${ORIGIN}/api/repos`,
      undefined,
      makeApiEnv({ SESSION_KEY: "" }),
    );
    expect(unconfiguredRes.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST エンドポイントは CSRF 違反を 403 で拒否する", async () => {
    const cookie = await makeSessionCookie();
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const env = makeApiEnv();

    for (const path of ["/api/repos/Hyd3-14/paper/blobs", "/api/repos/Hyd3-14/paper/commits"]) {
      const crossSiteRes = await app.request(
        `${ORIGIN}${path}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Sec-Fetch-Site": "cross-site",
            "Content-Type": "application/json",
          },
          body: "{}",
        },
        env,
      );
      expect(crossSiteRes.status).toBe(403);

      const badOriginRes = await app.request(
        `${ORIGIN}${path}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            Origin: "https://evil.example",
            "Content-Type": "application/json",
          },
          body: "{}",
        },
        env,
      );
      expect(badOriginRes.status).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ローカル HTTP オリジンでは開発用 Cookie で認証できる", async () => {
    const localCookie = await makeSessionCookie({ secure: false });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      expect(init?.signal).toBeDefined();
      if (url === "https://api.github.com/user/installations?per_page=100") {
        return new Response(JSON.stringify({ installations: [] }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const res = await app.request(
      `${LOCAL_ORIGIN}/api/repos`,
      { headers: { Cookie: localCookie } },
      makeApiEnv(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ repositories: [], hasAllRepositoriesSelection: false });
  });

  it("GET /api/repos は複数 installation を集計し repositorySelection=all を伝える", async () => {
    const cookie = await makeSessionCookie();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer ghu_test_token");
      if (url === "https://api.github.com/user/installations?per_page=100") {
        return new Response(
          JSON.stringify({
            installations: [
              { id: 101, repository_selection: "selected" },
              { id: 202, repository_selection: "all" },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/installations/101/repositories?per_page=100") {
        return new Response(
          JSON.stringify({
            repositories: [
              {
                id: 1,
                name: "paper-a",
                full_name: "Hyd3-14/paper-a",
                owner: { login: "Hyd3-14" },
                default_branch: "main",
                private: true,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/installations/202/repositories?per_page=100") {
        return new Response(
          JSON.stringify({
            repositories: [
              {
                id: 2,
                name: "paper-b",
                full_name: "lab-org/paper-b",
                owner: { login: "lab-org" },
                default_branch: "trunk",
                private: false,
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const res = await app.request(
      `${ORIGIN}/api/repos`,
      { headers: { Cookie: cookie } },
      makeApiEnv(),
    );
    expect(res.status).toBe(200);
    expectCoopCoep(res);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      repositories: [
        {
          id: 1,
          owner: "Hyd3-14",
          name: "paper-a",
          fullName: "Hyd3-14/paper-a",
          defaultBranch: "main",
          private: true,
          installationId: 101,
          repositorySelection: "selected",
        },
        {
          id: 2,
          owner: "lab-org",
          name: "paper-b",
          fullName: "lab-org/paper-b",
          defaultBranch: "trunk",
          private: false,
          installationId: 202,
          repositorySelection: "all",
        },
      ],
      hasAllRepositoriesSelection: true,
    });
  });

  it("GET /api/repos/:owner/:repo/tree は default_branch 解決と If-None-Match 304 透過を行う", async () => {
    const cookie = await makeSessionCookie();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      const headers = new Headers(init?.headers);
      if (url === "https://api.github.com/repos/Hyd3-14/paper") {
        return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/Hyd3-14/paper/git/ref/heads/main") {
        return new Response(JSON.stringify({ object: { sha: BASE_COMMIT } }), { status: 200 });
      }
      if (
        url === `https://api.github.com/repos/Hyd3-14/paper/git/trees/${BASE_COMMIT}?recursive=1`
      ) {
        if (headers.get("If-None-Match") === 'W/"tree-etag-1"') {
          return new Response(null, { status: 304, headers: { ETag: 'W/"tree-etag-1"' } });
        }
        return new Response(
          JSON.stringify({
            sha: BASE_TREE,
            truncated: false,
            tree: [
              { path: "figures", mode: "040000", type: "tree", sha: "1".repeat(40) },
              { path: "main.typ", mode: "100644", type: "blob", sha: BLOB_SHA, size: 42 },
              {
                path: ".review/authors.json",
                mode: "100644",
                type: "blob",
                sha: "2".repeat(40),
                size: 18,
              },
            ],
          }),
          { status: 200, headers: { ETag: 'W/"tree-etag-1"' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const env = makeApiEnv();

    const firstRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(firstRes.status).toBe(200);
    expectCoopCoep(firstRes);
    expect(firstRes.headers.get("ETag")).toBe('W/"tree-etag-1"');
    expect(await firstRes.json()).toEqual({
      branch: "main",
      headCommit: BASE_COMMIT,
      treeSha: BASE_TREE,
      truncated: false,
      files: [
        { path: "main.typ", sha: BLOB_SHA, size: 42, mode: "100644" },
        { path: ".review/authors.json", sha: "2".repeat(40), size: 18, mode: "100644" },
      ],
    });

    const notModifiedRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree?ref=main`,
      {
        headers: {
          Cookie: cookie,
          "If-None-Match": 'W/"tree-etag-1"',
        },
      },
      env,
    );
    expect(notModifiedRes.status).toBe(304);
    expectCoopCoep(notModifiedRes);
    expect(notModifiedRes.headers.get("ETag")).toBe('W/"tree-etag-1"');
  });

  it("GET /api/repos/:owner/:repo/blobs/:sha は生バイト透過と immutable キャッシュを返す", async () => {
    const cookie = await makeSessionCookie();
    const rawBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      expect(url).toBe(`https://api.github.com/repos/Hyd3-14/paper/git/blobs/${BLOB_SHA}`);
      expect(new Headers(init?.headers).get("Accept")).toBe("application/vnd.github.raw");
      return new Response(rawBytes, {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const res = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs/${BLOB_SHA}`,
      { headers: { Cookie: cookie } },
      makeApiEnv(),
    );
    expect(res.status).toBe(200);
    expectCoopCoep(res);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(rawBytes);

    const badShaRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs/not-a-sha`,
      { headers: { Cookie: cookie } },
      makeApiEnv(),
    );
    expect(badShaRes.status).toBe(400);
  });

  it("POST /api/repos/:owner/:repo/blobs は本文を解析せず中継しサイズ超過を 413 で拒否する", async () => {
    const cookie = await makeSessionCookie();
    const rawPayload = '{"content":"YWJj","encoding":"base64"}';
    let forwardedText = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(input.toString()).toBe("https://api.github.com/repos/Hyd3-14/paper/git/blobs");
      expect(init?.method).toBe("POST");
      forwardedText = await new Response(init?.body ?? null).text();
      return new Response(JSON.stringify({ sha: BLOB_SHA }), { status: 201 });
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const env = makeApiEnv();

    const okRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: rawPayload,
      },
      env,
    );
    expect(okRes.status).toBe(201);
    expectCoopCoep(okRes);
    expect(forwardedText).toBe(rawPayload);
    expect(await okRes.json()).toEqual({ sha: BLOB_SHA });

    const tooLargeHeaderRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "Content-Length": String(MAX_BLOB_BYTES + 1),
        },
        body: rawPayload,
      },
      env,
    );
    expect(tooLargeHeaderRes.status).toBe(413);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BLOB_BYTES + 1));
        controller.close();
      },
    });
    const fetchRejectingOversize = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Response(init?.body ?? null).arrayBuffer();
      return new Response(JSON.stringify({ sha: BLOB_SHA }), { status: 201 });
    });
    const streamApp = createApiApp({ fetch: fetchRejectingOversize, now: () => 1_700_000_000_000 });
    const tooLargeStreamRes = await streamApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: oversizedStream,
        duplex: "half",
      } as RequestInit,
      env,
    );
    expect(tooLargeStreamRes.status).toBe(413);
  });

  it("POST /commits の不正な owner/repo/path/サイズ/件数を拒否する", async () => {
    const cookie = await makeSessionCookie();
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const env = makeApiEnv();

    const badRepoRes = await app.request(
      `${ORIGIN}/api/repos/-invalid/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          branch: "main",
          baseCommit: BASE_COMMIT,
          message: "save",
          changes: [{ path: "main.typ", content: "hi" }],
        }),
      },
      env,
    );
    expect(badRepoRes.status).toBe(400);

    for (const badPath of [
      "../secret.typ",
      "/abs.typ",
      "dir\\file.typ",
      "dir//file.typ",
      ".git/config",
      "dir/.GIT/HEAD",
      "bad\x00name.typ",
    ]) {
      const res = await app.request(
        `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            branch: "main",
            baseCommit: BASE_COMMIT,
            message: "save",
            changes: [{ path: badPath, content: "hi" }],
          }),
        },
        env,
      );
      expect(res.status, `path=${JSON.stringify(badPath)}`).toBe(400);
    }

    const tooManyChanges = Array.from({ length: MAX_COMMIT_CHANGES + 1 }, (_, i) => ({
      path: `f${i}.typ`,
      content: "a",
    }));
    const manyRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          branch: "main",
          baseCommit: BASE_COMMIT,
          message: "save",
          changes: tooManyChanges,
        }),
      },
      env,
    );
    expect(manyRes.status).toBe(413);

    const tooLargeTotalRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          branch: "main",
          baseCommit: BASE_COMMIT,
          message: "save",
          changes: [
            { path: "a.typ", content: "x".repeat(MAX_BLOB_BYTES) },
            { path: "b.typ", content: "x".repeat(MAX_BLOB_BYTES) },
            { path: "c.typ", content: "x" },
          ],
        }),
      },
      env,
    );
    expect(MAX_COMMIT_TOTAL_BYTES).toBe(10 * 1024 * 1024);
    expect(tooLargeTotalRes.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST /commits は正常系で .review/ 同時 commit・バイナリ sha・削除 sha:null を送る", async () => {
    const cookie = await makeSessionCookie();
    let capturedTreeBody: Record<string, unknown> | undefined;
    let capturedCommitBody: Record<string, unknown> | undefined;
    let capturedRefBody: Record<string, unknown> | undefined;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      const method = init?.method ?? "GET";
      if (
        url === "https://api.github.com/repos/Hyd3-14/paper/git/ref/heads/main" &&
        method === "GET"
      ) {
        return new Response(JSON.stringify({ object: { sha: BASE_COMMIT } }), { status: 200 });
      }
      if (
        url === `https://api.github.com/repos/Hyd3-14/paper/git/commits/${BASE_COMMIT}` &&
        method === "GET"
      ) {
        return new Response(JSON.stringify({ tree: { sha: BASE_TREE } }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/Hyd3-14/paper/git/trees" && method === "POST") {
        capturedTreeBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            sha: NEW_TREE,
            tree: [
              { path: "main.typ", sha: "1".repeat(40) },
              { path: ".review/threads/t1.json", sha: "2".repeat(40) },
              { path: "figures/a.png", sha: BLOB_SHA },
            ],
          }),
          { status: 201 },
        );
      }
      if (url === "https://api.github.com/repos/Hyd3-14/paper/git/commits" && method === "POST") {
        capturedCommitBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ sha: NEW_COMMIT }), { status: 201 });
      }
      if (
        url === "https://api.github.com/repos/Hyd3-14/paper/git/refs/heads/main" &&
        method === "PATCH"
      ) {
        capturedRefBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ object: { sha: NEW_COMMIT } }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const res = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          branch: "main",
          baseCommit: BASE_COMMIT,
          message: "checkpoint: draft section 1",
          changes: [
            { path: "main.typ", content: "= Intro\n" },
            { path: ".review/threads/t1.json", content: "{}" },
            { path: "figures/a.png", blobSha: BLOB_SHA },
            { path: "old.typ", delete: true },
          ],
        }),
      },
      makeApiEnv(),
    );

    expect(res.status).toBe(200);
    expectCoopCoep(res);
    expect(capturedTreeBody).toEqual({
      base_tree: BASE_TREE,
      tree: [
        { path: "main.typ", mode: "100644", type: "blob", content: "= Intro\n" },
        { path: ".review/threads/t1.json", mode: "100644", type: "blob", content: "{}" },
        { path: "figures/a.png", mode: "100644", type: "blob", sha: BLOB_SHA },
        { path: "old.typ", mode: "100644", type: "blob", sha: null },
      ],
    });
    expect(capturedCommitBody).toEqual({
      message: "checkpoint: draft section 1",
      tree: NEW_TREE,
      parents: [BASE_COMMIT],
    });
    expect(capturedRefBody).toEqual({
      sha: NEW_COMMIT,
      force: false,
    });
    expect(await res.json()).toEqual({
      commitSha: NEW_COMMIT,
      treeSha: NEW_TREE,
      fileShas: {
        "main.typ": "1".repeat(40),
        ".review/threads/t1.json": "2".repeat(40),
        "figures/a.png": BLOB_SHA,
      },
    });
  });

  it("POST /commits は head 不一致および ref 更新 422 を 409 で返し、429 の rate limit ヘッダを透過する", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();
    const payload = JSON.stringify({
      branch: "main",
      baseCommit: BASE_COMMIT,
      message: "checkpoint",
      changes: [{ path: "main.typ", content: "updated" }],
    });

    // head !== baseCommit -> 409 + headCommit
    const conflictApp = createApiApp({
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ object: { sha: OTHER_COMMIT } }), { status: 200 }),
      ),
      now: () => 1_700_000_000_000,
    });
    const conflictRes = await conflictApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: payload,
      },
      env,
    );
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toEqual({ error: "conflict", headCommit: OTHER_COMMIT });

    // ref update 422 -> 409
    const raceApp = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        const method = init?.method ?? "GET";
        if (url.endsWith("/git/ref/heads/main") && method === "GET") {
          return new Response(JSON.stringify({ object: { sha: BASE_COMMIT } }), { status: 200 });
        }
        if (url.endsWith(`/git/commits/${BASE_COMMIT}`) && method === "GET") {
          return new Response(JSON.stringify({ tree: { sha: BASE_TREE } }), { status: 200 });
        }
        if (url.endsWith("/git/trees") && method === "POST") {
          return new Response(JSON.stringify({ sha: NEW_TREE, tree: [] }), { status: 201 });
        }
        if (url.endsWith("/git/commits") && method === "POST") {
          return new Response(JSON.stringify({ sha: NEW_COMMIT }), { status: 201 });
        }
        if (url.endsWith("/git/refs/heads/main") && method === "PATCH") {
          return new Response(JSON.stringify({ message: "Not a fast forward" }), { status: 422 });
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const raceRes = await raceApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: payload,
      },
      env,
    );
    expect(raceRes.status).toBe(409);
    expect(await raceRes.json()).toEqual({ error: "conflict" });

    // 429 rate limit header passthrough
    const rateLimitedApp = createApiApp({
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "rate limit" }), {
            status: 429,
            headers: {
              "retry-after": "60",
              "x-ratelimit-reset": "1700003600",
            },
          }),
      ),
      now: () => 1_700_000_000_000,
    });
    const rateLimitedRes = await rateLimitedApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: payload,
      },
      env,
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.headers.get("Retry-After")).toBe("60");
    expect(rateLimitedRes.headers.get("X-RateLimit-Reset")).toBe("1700003600");
  });
});
