// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { type ApiEnv, createApiApp } from "../worker/api.ts";
import {
  MAX_BLOB_BYTES,
  MAX_COMMIT_BODY_BYTES,
  MAX_COMMIT_CHANGES,
  MAX_COMMIT_TOTAL_BYTES,
} from "../worker/github.ts";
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

  it("GET /api/repos/:owner/:repo/tree は headCommit 基準 ETag で 304 判定し、git/trees 呼び出しを省略する", async () => {
    const cookie = await makeSessionCookie();
    let currentHead = BASE_COMMIT;
    let treesFetchCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url === "https://api.github.com/repos/Hyd3-14/paper") {
        return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/Hyd3-14/paper/git/ref/heads/main") {
        return new Response(JSON.stringify({ object: { sha: currentHead } }), { status: 200 });
      }
      if (
        url === `https://api.github.com/repos/Hyd3-14/paper/git/trees/${currentHead}?recursive=1`
      ) {
        treesFetchCount += 1;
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
          { status: 200, headers: { ETag: 'W/"ignored-github-tree-etag"' } },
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
    expect(firstRes.headers.get("ETag")).toBe(`"${BASE_COMMIT}"`);
    expect(treesFetchCount).toBe(1);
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

    // headCommit と一致する If-None-Match (弱 ETag 含む) なら git/trees を呼ばず 304 を返す
    const notModifiedRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree?ref=main`,
      {
        headers: {
          Cookie: cookie,
          "If-None-Match": `W/"${BASE_COMMIT}"`,
        },
      },
      env,
    );
    expect(notModifiedRes.status).toBe(304);
    expectCoopCoep(notModifiedRes);
    expect(notModifiedRes.headers.get("ETag")).toBe(`"${BASE_COMMIT}"`);
    expect(treesFetchCount).toBe(1);

    // 空 commit 等で treeSha は同じまま headCommit だけ進んだ場合、古い ETag でも 200 を返す
    currentHead = OTHER_COMMIT;
    const advancedRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree?ref=main`,
      {
        headers: {
          Cookie: cookie,
          "If-None-Match": `"${BASE_COMMIT}"`,
        },
      },
      env,
    );
    expect(advancedRes.status).toBe(200);
    expect(advancedRes.headers.get("ETag")).toBe(`"${OTHER_COMMIT}"`);
    expect(treesFetchCount).toBe(2);
  });

  it("GET /api/repos/:owner/:repo/blobs/:sha は生バイト透過・固定セキュリティヘッダ・immutable キャッシュを返す", async () => {
    const cookie = await makeSessionCookie();
    const rawBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      expect(url).toBe(`https://api.github.com/repos/Hyd3-14/paper/git/blobs/${BLOB_SHA}`);
      expect(new Headers(init?.headers).get("Accept")).toBe("application/vnd.github.raw");
      return new Response(rawBytes, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });

    const app = createApiApp({ fetch: fetchMock, now: () => 1_700_000_000_000 });
    const res = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/blobs/${BLOB_SHA.toUpperCase()}`,
      { headers: { Cookie: cookie } },
      makeApiEnv(),
    );
    expect(res.status).toBe(200);
    expectCoopCoep(res);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Disposition")).toBe("attachment");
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
      try {
        await new Response(init?.body ?? null).arrayBuffer();
      } catch {
        // fetch 実装が元エラーを TypeError にラップして投げても超過フラグで 413 を返すことを確認
        throw new TypeError("stream failed");
      }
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
      "bad\x85name.typ",
      "bad\u202ename.typ",
      "bad\u2066name.typ",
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

    // Content-Length が MAX_COMMIT_BODY_BYTES を超える場合は JSON.parse 前に 413 で拒否
    const tooLargeBodyHeaderRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
          "Content-Length": String(MAX_COMMIT_BODY_BYTES + 1),
        },
        body: "{}",
      },
      env,
    );
    expect(tooLargeBodyHeaderRes.status).toBe(413);

    // Content-Length なしストリームでも MAX_COMMIT_BODY_BYTES 超過で中断して 413 を返す
    const oversizedCommitStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_COMMIT_BODY_BYTES + 1));
        controller.close();
      },
    });
    const tooLargeBodyStreamRes = await app.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/commits`,
      {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        body: oversizedCommitStream,
        duplex: "half",
      } as RequestInit,
      env,
    );
    expect(tooLargeBodyStreamRes.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST /commits は正常系で .review/ 同時 commit・バイナリ sha・削除 sha:null を送り、recursive tree から入れ子 fileShas を返す", async () => {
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
        // 実 GitHub API と同様、POST git/trees はルート直下エントリのみ返す
        return new Response(
          JSON.stringify({
            sha: NEW_TREE,
            tree: [
              { path: "main.typ", type: "blob", sha: "1".repeat(40) },
              { path: ".review", type: "tree", sha: "3".repeat(40) },
              { path: "figures", type: "tree", sha: "4".repeat(40) },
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
      if (
        url === `https://api.github.com/repos/Hyd3-14/paper/git/trees/${NEW_TREE}?recursive=1` &&
        method === "GET"
      ) {
        return new Response(
          JSON.stringify({
            sha: NEW_TREE,
            tree: [
              { path: "main.typ", type: "blob", sha: "1".repeat(40) },
              { path: ".review", type: "tree", sha: "3".repeat(40) },
              { path: ".review/threads/t1.json", type: "blob", sha: "2".repeat(40) },
              { path: "figures", type: "tree", sha: "4".repeat(40) },
              { path: "figures/a.png", type: "blob", sha: BLOB_SHA },
            ],
          }),
          { status: 200 },
        );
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
    expect(await rateLimitedRes.json()).toEqual({ error: "rate_limited" });

    // 403 (x-ratelimit-remaining: 0) -> rate_limited
    const secondary403App = createApiApp({
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
            status: 403,
            headers: {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": "1700003600",
            },
          }),
      ),
      now: () => 1_700_000_000_000,
    });
    const secondary403Res = await secondary403App.request(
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
    expect(secondary403Res.status).toBe(403);
    expect(secondary403Res.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(await secondary403Res.json()).toEqual({ error: "rate_limited" });

    // 403 (権限不足) -> forbidden
    const forbidden403App = createApiApp({
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ message: "Resource not accessible by integration" }), {
            status: 403,
            headers: { "x-ratelimit-remaining": "4999" },
          }),
      ),
      now: () => 1_700_000_000_000,
    });
    const forbidden403Res = await forbidden403App.request(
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
    expect(forbidden403Res.status).toBe(403);
    expect(forbidden403Res.headers.get("X-RateLimit-Remaining")).toBe("4999");
    expect(await forbidden403Res.json()).toEqual({ error: "forbidden" });

    // GitHub 上流 401 -> 401 github_unauthorized
    const upstream401App = createApiApp({
      fetch: vi.fn(
        async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }),
      ),
      now: () => 1_700_000_000_000,
    });
    const upstream401Res = await upstream401App.request(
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
    expect(upstream401Res.status).toBe(401);
    expect(await upstream401Res.json()).toEqual({ error: "github_unauthorized" });

    // ref 更新 409 -> 409 { error: "conflict" }
    const refConflictApp = createApiApp({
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
          return new Response(JSON.stringify({ message: "Conflict" }), { status: 409 });
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const refConflictRes = await refConflictApp.request(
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
    expect(refConflictRes.status).toBe(409);
    expect(await refConflictRes.json()).toEqual({ error: "conflict" });
  });

  it("空リポジトリ（409 / default_branch 後の 404）の tree は empty: true を返す", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();

    const empty409App = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.endsWith("/repos/Hyd3-14/paper")) {
          return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
        }
        if (url.endsWith("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ message: "Git Repository is empty." }), {
            status: 409,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const res409 = await empty409App.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(res409.status).toBe(200);
    expect(await res409.json()).toEqual({
      branch: "main",
      headCommit: null,
      treeSha: null,
      truncated: false,
      empty: true,
      files: [],
    });

    const empty404App = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.endsWith("/repos/Hyd3-14/paper")) {
          return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
        }
        if (url.endsWith("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const res404 = await empty404App.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(res404.status).toBe(200);
    expect(await res404.json()).toMatchObject({ empty: true, headCommit: null, files: [] });
  });

  it("baseCommit: null の空リポ初回 commit は Contents API 作成後に残りを Git Data API で積み、既存 commit があれば 409 を返す", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();
    const calls: string[] = [];

    const emptyCommitApp = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (url.endsWith("/git/ref/heads/main") && method === "GET") {
          return new Response(JSON.stringify({ message: "Git Repository is empty." }), {
            status: 409,
          });
        }
        if (url.endsWith("/contents/main.typ") && method === "PUT") {
          return new Response(
            JSON.stringify({
              commit: { sha: BASE_COMMIT, tree: { sha: BASE_TREE } },
              content: { sha: BLOB_SHA },
            }),
            { status: 201 },
          );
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
          const body = JSON.parse(String(init?.body)) as { force?: boolean };
          expect(body.force).toBe(false);
          return new Response(JSON.stringify({ object: { sha: NEW_COMMIT } }), { status: 200 });
        }
        if (url.includes(`/git/trees/${NEW_TREE}?recursive=1`) && method === "GET") {
          return new Response(
            JSON.stringify({
              tree: [{ type: "blob", path: ".review/threads/t1.json", sha: BLOB_SHA }],
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });

    const okRes = await emptyCommitApp.request(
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
          baseCommit: null,
          message: "Initial commit",
          changes: [
            { path: "main.typ", content: "= Hello\n" },
            { path: ".review/threads/t1.json", content: "{}" },
          ],
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      commitSha: NEW_COMMIT,
      treeSha: NEW_TREE,
      fileShas: {
        "main.typ": BLOB_SHA,
        ".review/threads/t1.json": BLOB_SHA,
      },
    });
    expect(calls.some((c) => c.startsWith("PUT ") && c.endsWith("/contents/main.typ"))).toBe(true);

    // 既に誰かが初回 commit を積んでいた場合は 409 を返し上書きしない
    const raceApp = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        const method = init?.method ?? "GET";
        if (url.endsWith("/git/ref/heads/main") && method === "GET") {
          return new Response(JSON.stringify({ object: { sha: BASE_COMMIT } }), { status: 200 });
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
        body: JSON.stringify({
          branch: "main",
          baseCommit: null,
          message: "Initial commit",
          changes: [{ path: "main.typ", content: "= Hello\n" }],
        }),
      },
      env,
    );
    expect(raceRes.status).toBe(409);
    expect(await raceRes.json()).toEqual({ error: "conflict", headCommit: BASE_COMMIT });
  });

  it("B/I: GET /tree は空リポ以外の 409 をそのまま 409 で返し、明示 ref の 404 は default_branch && size===0 のみ空扱いする", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();

    const nonEmpty409App = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.endsWith("/repos/Hyd3-14/paper")) {
          return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
        }
        if (url.endsWith("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ message: "Repository temporarily unavailable" }), {
            status: 409,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const res409 = await nonEmpty409App.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(res409.status).toBe(409);

    const ref404EmptyApp = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.endsWith("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (url.endsWith("/repos/Hyd3-14/paper")) {
          return new Response(JSON.stringify({ default_branch: "main", size: 0 }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const resEmpty = await ref404EmptyApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree?ref=main`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(resEmpty.status).toBe(200);
    expect(await resEmpty.json()).toMatchObject({ empty: true, headCommit: null, files: [] });

    const ref404MissingBranchApp = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.endsWith("/git/ref/heads/missing")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (url.endsWith("/repos/Hyd3-14/paper")) {
          return new Response(JSON.stringify({ default_branch: "main", size: 12 }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });
    const resMissing = await ref404MissingBranchApp.request(
      `${ORIGIN}/api/repos/Hyd3-14/paper/tree?ref=missing`,
      { headers: { Cookie: cookie } },
      env,
    );
    expect(resMissing.status).toBe(404);
  });

  it("C: 空リポ初回 commit の base64 画像は非空化後に POST /git/blobs へ変換して 1 回で commit する", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();
    const calls: string[] = [];

    const app = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (url.endsWith("/git/ref/heads/main") && method === "GET") {
          return new Response(JSON.stringify({ message: "Git Repository is empty." }), {
            status: 409,
          });
        }
        if (url.endsWith("/contents/main.typ") && method === "PUT") {
          return new Response(
            JSON.stringify({
              commit: { sha: BASE_COMMIT, tree: { sha: BASE_TREE }, parents: [] },
              content: { sha: BLOB_SHA },
            }),
            { status: 201 },
          );
        }
        if (url.endsWith(`/git/commits/${BASE_COMMIT}`) && method === "GET") {
          return new Response(JSON.stringify({ tree: { sha: BASE_TREE } }), { status: 200 });
        }
        if (url.endsWith("/git/blobs") && method === "POST") {
          return new Response(JSON.stringify({ sha: BLOB_SHA }), { status: 201 });
        }
        if (url.endsWith("/git/trees") && method === "POST") {
          const body = JSON.parse(String(init?.body)) as {
            tree: Array<{ path: string; sha?: string }>;
          };
          expect(body.tree.find((t) => t.path === "fig.png")?.sha).toBe(BLOB_SHA);
          return new Response(JSON.stringify({ sha: NEW_TREE, tree: [] }), { status: 201 });
        }
        if (url.endsWith("/git/commits") && method === "POST") {
          return new Response(JSON.stringify({ sha: NEW_COMMIT }), { status: 201 });
        }
        if (url.endsWith("/git/refs/heads/main") && method === "PATCH") {
          return new Response(JSON.stringify({ object: { sha: NEW_COMMIT } }), { status: 200 });
        }
        if (url.includes(`/git/trees/${NEW_TREE}?recursive=1`) && method === "GET") {
          return new Response(
            JSON.stringify({
              tree: [{ type: "blob", path: "fig.png", sha: BLOB_SHA }],
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });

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
          baseCommit: null,
          message: "Initial with image",
          changes: [
            { path: "main.typ", content: "= Hi\n" },
            { path: "fig.png", content: btoa("fake-png-bytes"), encoding: "base64" },
          ],
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const putIdx = calls.findIndex((c) => c.startsWith("PUT ") && c.endsWith("/contents/main.typ"));
    const blobIdx = calls.findIndex((c) => c.startsWith("POST ") && c.endsWith("/git/blobs"));
    expect(putIdx).toBeGreaterThan(-1);
    expect(blobIdx).toBeGreaterThan(putIdx);
  });

  it("E (TOCTOU): 初回 PUT 応答の commit.parents が空でなければ後続処理をせず 409 を返す", async () => {
    const cookie = await makeSessionCookie();
    const env = makeApiEnv();
    const calls: string[] = [];

    const app = createApiApp({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input.toString();
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (url.endsWith("/git/ref/heads/main") && method === "GET") {
          return new Response(JSON.stringify({ message: "Git Repository is empty." }), {
            status: 409,
          });
        }
        if (url.endsWith("/contents/main.typ") && method === "PUT") {
          return new Response(
            JSON.stringify({
              commit: {
                sha: NEW_COMMIT,
                tree: { sha: NEW_TREE },
                parents: [{ sha: BASE_COMMIT }],
              },
              content: { sha: BLOB_SHA },
            }),
            { status: 201 },
          );
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      }),
      now: () => 1_700_000_000_000,
    });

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
          baseCommit: null,
          message: "Initial commit",
          changes: [
            { path: "main.typ", content: "= Hello\n" },
            { path: "other.typ", content: "= Other\n" },
          ],
        }),
      },
      env,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "conflict" });
    expect(calls.some((c) => c.endsWith("/git/trees"))).toBe(false);
    expect(calls.some((c) => c.endsWith("/git/refs/heads/main") && c.startsWith("PATCH "))).toBe(
      false,
    );
  });
});
