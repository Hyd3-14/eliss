// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { type ApiEnv, createApiApp } from "../worker/api.ts";
import { TLNET_SNAPSHOT_DATE } from "../worker/constants.ts";
import worker, { type TlnetBucket, type WorkerEnv } from "../worker/index.ts";
import {
  computePkceChallenge,
  decryptOAuthState,
  decryptSession,
  encryptOAuthState,
  encryptSession,
  importSessionKey,
  OAUTH_STATE_COOKIE_NAME_LOCAL,
  OAUTH_STATE_COOKIE_NAME_SECURE,
  parseReturnTo,
  SESSION_COOKIE_NAME_LOCAL,
  SESSION_COOKIE_NAME_SECURE,
} from "../worker/session.ts";

const ORIGIN = "https://eliss-web.example.workers.dev";
const LOCAL_ORIGIN = "http://localhost:5173";

// テスト専用の 32 バイト鍵（本番 secret ではない）
const TEST_SESSION_KEY = "11".repeat(32);
const OTHER_SESSION_KEY = "22".repeat(32);

function makeApiEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    GITHUB_CLIENT_ID: "Iv23liTestClientId",
    GITHUB_APP_SLUG: "eliss-dev",
    GITHUB_CLIENT_SECRET: "test-client-secret-value",
    SESSION_KEY: TEST_SESSION_KEY,
    ...overrides,
  };
}

function getSetCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

function extractCookiePair(setCookies: string[], name: string): string {
  const found = setCookies.find((entry) => entry.startsWith(`${name}=`));
  if (!found) {
    throw new Error(`Set-Cookie に ${name} が見つかりません: ${setCookies.join(" | ")}`);
  }
  return found.split(";")[0];
}

function expectApiSecurityHeaders(response: Response): void {
  expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
}

describe("AES-GCM セッション暗号化モジュール", () => {
  it("暗号化・復号が往復でき、毎回異なる暗号文になる", async () => {
    const key = await importSessionKey(TEST_SESSION_KEY);
    expect(key).not.toBeNull();
    const payload = {
      accessToken: "ghu_example_token",
      expiresAt: 2_000_000,
      login: "octocat",
      userId: 42,
    };
    const token1 = await encryptSession(payload, key!);
    const token2 = await encryptSession(payload, key!);
    expect(token1).not.toBe(token2);
    expect(token1).not.toContain("ghu_example_token");

    const decoded = await decryptSession(token1, key!, 1_000_000);
    expect(decoded).toEqual(payload);
  });

  it("改ざん・別鍵・期限切れをすべて拒否する", async () => {
    const key = await importSessionKey(TEST_SESSION_KEY);
    const otherKey = await importSessionKey(OTHER_SESSION_KEY);
    const token = await encryptSession(
      {
        accessToken: "ghu_example_token",
        expiresAt: 2_000_000,
        login: "octocat",
        userId: 42,
      },
      key!,
    );

    // 末尾パディング境界を避け、暗号文セグメント中央の文字を確実に別文字へ改ざん
    const lastDot = token.lastIndexOf(".");
    const tamperIndex = lastDot + 1 + Math.floor((token.length - lastDot - 1) / 2);
    const replacement = token[tamperIndex] === "A" ? "B" : "A";
    const tampered = token.slice(0, tamperIndex) + replacement + token.slice(tamperIndex + 1);
    expect(await decryptSession(tampered, key!, 1_000_000)).toBeNull();

    // 別の鍵では復号できない
    expect(await decryptSession(token, otherKey!, 1_000_000)).toBeNull();

    // 期限切れは拒否される
    expect(await decryptSession(token, key!, 2_000_000)).toBeNull();
    expect(await decryptSession(token, key!, 2_000_001)).toBeNull();
  });

  it("OAuth state の暗号化・復号と期限切れ検証ができる", async () => {
    const key = await importSessionKey(TEST_SESSION_KEY);
    const token = await encryptOAuthState(
      {
        state: "state-123",
        codeVerifier: "verifier-456",
        returnTo: "/?view=projects",
        expiresAt: 10_000,
      },
      key!,
    );
    expect(await decryptOAuthState(token, key!, 5_000)).toEqual({
      state: "state-123",
      codeVerifier: "verifier-456",
      returnTo: "/?view=projects",
      expiresAt: 10_000,
    });
    expect(await decryptOAuthState(token, key!, 10_000)).toBeNull();
  });

  it("不正な鍵長を拒否し、32 バイトの Base64 鍵も受け入れる", async () => {
    expect(await importSessionKey("too-short")).toBeNull();
    expect(await importSessionKey("")).toBeNull();
    const base64Key = btoa("0123456789abcdef0123456789abcdef");
    expect(await importSessionKey(base64Key)).not.toBeNull();
  });

  it("returnTo のオープンリダイレクト候補を拒否する", () => {
    expect(parseReturnTo(undefined)).toBe("/");
    expect(parseReturnTo("")).toBe("/");
    expect(parseReturnTo("/")).toBe("/");
    expect(parseReturnTo("/?view=projects")).toBe("/?view=projects");
    expect(parseReturnTo("//evil.com")).toBeNull();
    expect(parseReturnTo("https://evil.com")).toBeNull();
    expect(parseReturnTo("/\\evil.com")).toBeNull();
    expect(parseReturnTo("/ok\r\nSet-Cookie: a=b")).toBeNull();
  });
});

describe("Worker Auth API (/api/auth/*, /api/session)", () => {
  it("login → callback → session の正常系が PKCE と暗号化 Cookie で完結する", async () => {
    let nowMs = 1_700_000_000_000;
    const capturedTokenRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://github.com/login/oauth/access_token") {
        capturedTokenRequests.push({
          url,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return new Response(
          JSON.stringify({
            access_token: "ghu_live_token_123",
            expires_in: 28_800,
            token_type: "bearer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://api.github.com/user") {
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer ghu_live_token_123");
        return new Response(JSON.stringify({ login: "Hyd3-14", id: 12345 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const app = createApiApp({ fetch: fetchMock, now: () => nowMs });
    const env = makeApiEnv();

    // 1. /api/auth/login
    const loginRes = await app.request(
      `${ORIGIN}/api/auth/login?returnTo=${encodeURIComponent("/?view=projects")}`,
      undefined,
      env,
    );
    expect(loginRes.status).toBe(302);
    expectApiSecurityHeaders(loginRes);

    const location = new URL(loginRes.headers.get("Location") ?? "");
    expect(location.origin).toBe("https://github.com");
    expect(location.pathname).toBe("/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe(env.GITHUB_CLIENT_ID);
    expect(location.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback`);
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    const state = location.searchParams.get("state");
    const codeChallenge = location.searchParams.get("code_challenge");
    expect(state).toBeTruthy();
    expect(codeChallenge).toBeTruthy();

    const loginCookies = getSetCookies(loginRes);
    const stateCookieHeader = loginCookies.find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE_NAME_SECURE}=`),
    );
    expect(stateCookieHeader).toBeDefined();
    expect(stateCookieHeader).toContain("HttpOnly");
    expect(stateCookieHeader).toContain("Secure");
    expect(stateCookieHeader).toContain("SameSite=Lax");
    expect(stateCookieHeader).toContain("Path=/");
    expect(stateCookieHeader).toContain("Max-Age=600");

    // 2. /api/auth/callback
    const stateCookiePair = extractCookiePair(loginCookies, OAUTH_STATE_COOKIE_NAME_SECURE);
    const callbackRes = await app.request(
      `${ORIGIN}/api/auth/callback?code=oauth-code-xyz&state=${encodeURIComponent(state!)}`,
      { headers: { Cookie: stateCookiePair } },
      env,
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get("Location")).toBe("/?view=projects");
    expectApiSecurityHeaders(callbackRes);

    // PKCE code_verifier が code_challenge と一致することを検証
    expect(capturedTokenRequests).toHaveLength(1);
    const verifier = String(capturedTokenRequests[0].body.code_verifier);
    expect(await computePkceChallenge(verifier)).toBe(codeChallenge);
    expect(capturedTokenRequests[0].body.code).toBe("oauth-code-xyz");

    // 一時 Cookie が破棄され、暗号化セッション Cookie が発行されていること
    const callbackCookies = getSetCookies(callbackRes);
    const clearedState = callbackCookies.find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE_NAME_SECURE}=;`),
    );
    expect(clearedState).toBeDefined();
    expect(clearedState).toContain("Max-Age=0");

    const sessionCookieHeader = callbackCookies.find((c) =>
      c.startsWith(`${SESSION_COOKIE_NAME_SECURE}=`),
    );
    expect(sessionCookieHeader).toBeDefined();
    expect(sessionCookieHeader).toContain("Secure");
    expect(sessionCookieHeader).toContain("HttpOnly");
    expect(sessionCookieHeader).toContain("SameSite=Lax");
    expect(sessionCookieHeader).toContain("Path=/");
    expect(sessionCookieHeader).not.toContain("ghu_live_token_123");

    // 3. /api/session（正常 200）
    const sessionCookiePair = extractCookiePair(callbackCookies, SESSION_COOKIE_NAME_SECURE);
    const sessionRes = await app.request(
      `${ORIGIN}/api/session`,
      { headers: { Cookie: sessionCookiePair } },
      env,
    );
    expect(sessionRes.status).toBe(200);
    expectApiSecurityHeaders(sessionRes);
    const sessionBody = (await sessionRes.json()) as Record<string, unknown>;
    expect(sessionBody).toEqual({
      login: "Hyd3-14",
      userId: 12345,
      expiresAt: nowMs + 28_800 * 1000,
      installUrl: "https://github.com/apps/eliss-dev/installations/new",
    });
    expect(sessionBody).not.toHaveProperty("accessToken");

    // 4. 期限切れ後は /api/session が 401
    nowMs += 28_800 * 1000 + 1;
    const expiredRes = await app.request(
      `${ORIGIN}/api/session`,
      { headers: { Cookie: sessionCookiePair } },
      env,
    );
    expect(expiredRes.status).toBe(401);
    expectApiSecurityHeaders(expiredRes);
  });

  it("ローカル HTTP 開発時は非 __Host- / 非 Secure の Cookie 名に分離される", async () => {
    const app = createApiApp();
    const env = makeApiEnv();
    const res = await app.request(`${LOCAL_ORIGIN}/api/auth/login`, undefined, env);
    expect(res.status).toBe(302);
    const setCookies = getSetCookies(res);
    const stateCookie = setCookies.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE_NAME_LOCAL}=`));
    expect(stateCookie).toBeDefined();
    expect(stateCookie).toContain("HttpOnly");
    expect(stateCookie).not.toContain("Secure");
    expect(setCookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME_LOCAL}=`))).toBe(false);
  });

  it("オープンリダイレクト候補の returnTo を 400 で拒否する", async () => {
    const app = createApiApp();
    const env = makeApiEnv();
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com"]) {
      const res = await app.request(
        `${ORIGIN}/api/auth/login?returnTo=${encodeURIComponent(bad)}`,
        undefined,
        env,
      );
      expect(res.status).toBe(400);
      expectApiSecurityHeaders(res);
    }
  });

  it("callback で state 不一致・一時 Cookie 欠落を 400 で拒否し一時 Cookie を削除する", async () => {
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock });
    const env = makeApiEnv();

    // 一時 Cookie 欠落
    const missingCookieRes = await app.request(
      `${ORIGIN}/api/auth/callback?code=abc&state=xyz`,
      undefined,
      env,
    );
    expect(missingCookieRes.status).toBe(400);
    expectApiSecurityHeaders(missingCookieRes);

    // state 不一致
    const loginRes = await app.request(`${ORIGIN}/api/auth/login`, undefined, env);
    const stateCookiePair = extractCookiePair(
      getSetCookies(loginRes),
      OAUTH_STATE_COOKIE_NAME_SECURE,
    );
    const mismatchRes = await app.request(
      `${ORIGIN}/api/auth/callback?code=abc&state=wrong-state`,
      { headers: { Cookie: stateCookiePair } },
      env,
    );
    expect(mismatchRes.status).toBe(400);
    expectApiSecurityHeaders(mismatchRes);
    const cleared = getSetCookies(mismatchRes).find((c) =>
      c.startsWith(`${OAUTH_STATE_COOKIE_NAME_SECURE}=;`),
    );
    expect(cleared).toContain("Max-Age=0");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GitHub App インストール直後の state なし callback は正規ログインフローへ 302 し code を交換しない", async () => {
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock });
    const env = makeApiEnv();

    for (const query of [
      "code=install-code&installation_id=123456&setup_action=install",
      "code=install-code&installation_id=123456",
      "setup_action=update&state=",
    ]) {
      const res = await app.request(`${ORIGIN}/api/auth/callback?${query}`, undefined, env);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/api/auth/login?returnTo=%2F%3Fview%3Dprojects");
      expectApiSecurityHeaders(res);
    }

    // installation_id も setup_action も無い通常不正 callback は従来どおり 400 invalid_callback
    for (const badQuery of ["code=only-code", ""]) {
      const badRes = await app.request(
        badQuery ? `${ORIGIN}/api/auth/callback?${badQuery}` : `${ORIGIN}/api/auth/callback`,
        undefined,
        env,
      );
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toEqual({ error: "invalid_callback" });
      expectApiSecurityHeaders(badRes);
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GET /api/session は未ログイン・改ざん Cookie で 401 を返す", async () => {
    const app = createApiApp();
    const env = makeApiEnv();

    const unauthRes = await app.request(`${ORIGIN}/api/session`, undefined, env);
    expect(unauthRes.status).toBe(401);
    expectApiSecurityHeaders(unauthRes);

    const badCookieRes = await app.request(
      `${ORIGIN}/api/session`,
      { headers: { Cookie: `${SESSION_COOKIE_NAME_SECURE}=v1.tampered` } },
      env,
    );
    expect(badCookieRes.status).toBe(401);
    expectApiSecurityHeaders(badCookieRes);
  });

  it("GET /api/session は GITHUB_APP_SLUG が有効なときだけ installUrl を返す", async () => {
    const nowMs = Date.UTC(2026, 11, 29, 0, 0, 0);
    const app = createApiApp({ now: () => nowMs });
    const sessionKey = await importSessionKey(TEST_SESSION_KEY);
    expect(sessionKey).not.toBeNull();
    const encrypted = await encryptSession(
      {
        accessToken: "ghu_slug_test",
        login: "Hyd3-14",
        userId: 12345,
        expiresAt: nowMs + 60_000,
      },
      sessionKey!,
    );
    const headers = { Cookie: `${SESSION_COOKIE_NAME_SECURE}=${encrypted}` };

    for (const slug of [undefined, "", "   ", "eliss/evil", "eliss app", "../admin", "eliss?x=1"]) {
      const res = await app.request(
        `${ORIGIN}/api/session`,
        { headers },
        makeApiEnv({ GITHUB_APP_SLUG: slug }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).not.toHaveProperty("installUrl");
    }

    const validRes = await app.request(
      `${ORIGIN}/api/session`,
      { headers },
      makeApiEnv({ GITHUB_APP_SLUG: "  My-Eliss-App-1  " }),
    );
    expect(validRes.status).toBe(200);
    const validBody = (await validRes.json()) as Record<string, unknown>;
    expect(validBody.installUrl).toBe("https://github.com/apps/My-Eliss-App-1/installations/new");
  });

  it("POST /api/auth/logout は CSRF 検証を行い、他オリジン・ヘッダ欠落を 403 で拒否する", async () => {
    const fetchMock = vi.fn();
    const app = createApiApp({ fetch: fetchMock });
    const env = makeApiEnv();

    const crossSiteRes = await app.request(
      `${ORIGIN}/api/auth/logout`,
      {
        method: "POST",
        headers: { "Sec-Fetch-Site": "cross-site", Origin: ORIGIN },
      },
      env,
    );
    expect(crossSiteRes.status).toBe(403);
    expectApiSecurityHeaders(crossSiteRes);

    const otherOriginRes = await app.request(
      `${ORIGIN}/api/auth/logout`,
      {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      },
      env,
    );
    expect(otherOriginRes.status).toBe(403);
    expectApiSecurityHeaders(otherOriginRes);

    const noHeadersRes = await app.request(`${ORIGIN}/api/auth/logout`, { method: "POST" }, env);
    expect(noHeadersRes.status).toBe(403);
    expectApiSecurityHeaders(noHeadersRes);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST /api/auth/logout は同一オリジンで 200 を返し、Cookie 削除と GitHub トークン失効を行う", async () => {
    const revokeCalls: Array<{ url: string; method: string; auth: string | null; body: unknown }> =
      [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      revokeCalls.push({
        url,
        method: init?.method ?? "GET",
        auth: new Headers(init?.headers).get("Authorization"),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(null, { status: 204 });
    });

    const nowMs = 1_700_000_000_000;
    const app = createApiApp({ fetch: fetchMock, now: () => nowMs });
    const env = makeApiEnv();
    const key = await importSessionKey(TEST_SESSION_KEY);
    const sessionToken = await encryptSession(
      {
        accessToken: "ghu_revoke_me",
        expiresAt: nowMs + 60_000,
        login: "Hyd3-14",
        userId: 12345,
      },
      key!,
    );

    const logoutRes = await app.request(
      `${ORIGIN}/api/auth/logout`,
      {
        method: "POST",
        headers: {
          "Sec-Fetch-Site": "same-origin",
          Cookie: `${SESSION_COOKIE_NAME_SECURE}=${sessionToken}`,
        },
      },
      env,
    );
    expect(logoutRes.status).toBe(200);
    expectApiSecurityHeaders(logoutRes);
    expect(await logoutRes.json()).toEqual({ ok: true });

    const setCookies = getSetCookies(logoutRes);
    const clearedSession = setCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME_SECURE}=;`));
    expect(clearedSession).toBeDefined();
    expect(clearedSession).toContain("Max-Age=0");
    expect(clearedSession).toContain("Secure");

    expect(revokeCalls).toHaveLength(1);
    expect(revokeCalls[0]).toEqual({
      url: `https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`,
      method: "DELETE",
      auth: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
      body: { access_token: "ghu_revoke_me" },
    });

    // Sec-Fetch-Site が無くても Origin が自オリジン一致なら 200 を許可する
    const originOnlyRes = await app.request(
      `${ORIGIN}/api/auth/logout`,
      {
        method: "POST",
        headers: { Origin: ORIGIN },
      },
      env,
    );
    expect(originOnlyRes.status).toBe(200);
    expectApiSecurityHeaders(originOnlyRes);
  });

  it("必須 env が未設定のときは 503 で fail-closed する", async () => {
    const app = createApiApp();
    const emptyEnv: ApiEnv = {};

    const loginRes = await app.request(`${ORIGIN}/api/auth/login`, undefined, emptyEnv);
    expect(loginRes.status).toBe(503);
    expectApiSecurityHeaders(loginRes);

    const sessionRes = await app.request(`${ORIGIN}/api/session`, undefined, emptyEnv);
    expect(sessionRes.status).toBe(503);
    expectApiSecurityHeaders(sessionRes);
  });

  it("未知の /api/* パスでも 404 とセキュリティヘッダを返す", async () => {
    const app = createApiApp();
    const res = await app.request(`${ORIGIN}/api/unknown-endpoint`, undefined, makeApiEnv());
    expect(res.status).toBe(404);
    expectApiSecurityHeaders(res);
  });
});

describe("Worker エントリポイントのルーティング回帰確認", () => {
  function makeWorkerEnv(): WorkerEnv {
    const tlpdb = new TextEncoder().encode("tlpdb-ok");
    const bucket: TlnetBucket = {
      async get(key) {
        if (key === `${TLNET_SNAPSHOT_DATE}/tlpkg/texlive.tlpdb.xz`) {
          return {
            size: tlpdb.byteLength,
            etag: "etag-1",
            body: new Response(tlpdb).body,
          };
        }
        return null;
      },
      async head() {
        return null;
      },
    };
    return {
      TLNET_BUCKET: bucket,
      ASSETS: {
        async fetch(request) {
          return new Response(`asset:${new URL(request.url).pathname}`, { status: 200 });
        },
      },
      ...makeApiEnv(),
    };
  }

  it("/api/* は Hono へ、/tlnet/* は R2 配信へ、その他は ASSETS へ振り分けられる", async () => {
    const env = makeWorkerEnv();

    const apiRes = await worker.fetch(new Request(`${ORIGIN}/api/session`), env);
    expect(apiRes.status).toBe(401);
    expectApiSecurityHeaders(apiRes);

    const tlnetRes = await worker.fetch(
      new Request(`${ORIGIN}/tlnet/${TLNET_SNAPSHOT_DATE}/tlpkg/texlive.tlpdb.xz`),
      env,
    );
    expect(tlnetRes.status).toBe(200);
    expect(tlnetRes.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(tlnetRes.headers.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");

    const assetRes = await worker.fetch(new Request(`${ORIGIN}/`), env);
    expect(assetRes.status).toBe(200);
    expect(await assetRes.text()).toBe("asset:/");
  });
});
