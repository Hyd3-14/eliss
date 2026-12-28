import { Hono } from "hono";

import {
  cookieConfigForUrl,
  DEFAULT_SESSION_TTL_SECONDS,
  decryptOAuthState,
  decryptSession,
  encryptOAuthState,
  encryptSession,
  generateRandomToken,
  importSessionKey,
  OAUTH_STATE_TTL_SECONDS,
  parseCookieHeader,
  parseReturnTo,
  serializeCookie,
  timingSafeEqual,
  computePkceChallenge,
} from "./session.ts";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const USER_AGENT = "eliss-web";

export interface ApiEnv {
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_APP_SLUG?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly SESSION_KEY?: string;
}

export interface ApiAppOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

interface ResolvedAuthConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly sessionKey: CryptoKey;
}

async function resolveAuthConfig(env: ApiEnv): Promise<ResolvedAuthConfig | null> {
  const clientId = env.GITHUB_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim() ?? "";
  const rawSessionKey = env.SESSION_KEY?.trim() ?? "";
  if (clientId.length === 0 || clientSecret.length === 0 || rawSessionKey.length === 0) {
    return null;
  }
  const sessionKey = await importSessionKey(rawSessionKey);
  if (sessionKey === null) {
    return null;
  }
  return { clientId, clientSecret, sessionKey };
}

function applyApiSecurityHeaders(headers: Headers): void {
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "credentialless");
  headers.set("Cache-Control", "no-store");
  headers.delete("Access-Control-Allow-Origin");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createApiApp(options: ApiAppOptions = {}): Hono<{ Bindings: ApiEnv }> {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const app = new Hono<{ Bindings: ApiEnv }>();

  app.use("/api/*", async (c, next) => {
    await next();
    applyApiSecurityHeaders(c.res.headers);
  });

  app.use("/api/*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      const secFetchSite = c.req.header("Sec-Fetch-Site");
      if (secFetchSite !== undefined) {
        if (secFetchSite !== "same-origin") {
          return c.json({ error: "csrf_rejected" }, 403);
        }
      } else {
        const origin = c.req.header("Origin");
        const expectedOrigin = new URL(c.req.url).origin;
        if (!origin || origin !== expectedOrigin) {
          return c.json({ error: "csrf_rejected" }, 403);
        }
      }
    }
    await next();
  });

  app.get("/api/auth/login", async (c) => {
    const config = await resolveAuthConfig(c.env);
    if (config === null) {
      return c.json({ error: "auth_not_configured" }, 503);
    }

    const returnTo = parseReturnTo(c.req.query("returnTo"));
    if (returnTo === null) {
      return c.json({ error: "invalid_return_to" }, 400);
    }

    const state = generateRandomToken(32);
    const codeVerifier = generateRandomToken(32);
    const codeChallenge = await computePkceChallenge(codeVerifier);
    const requestUrl = new URL(c.req.url);
    const cookies = cookieConfigForUrl(requestUrl);
    const encryptedState = await encryptOAuthState(
      {
        state,
        codeVerifier,
        returnTo,
        expiresAt: now() + OAUTH_STATE_TTL_SECONDS * 1000,
      },
      config.sessionKey,
    );

    c.header(
      "Set-Cookie",
      serializeCookie(cookies.oauthStateName, encryptedState, {
        maxAge: OAUTH_STATE_TTL_SECONDS,
        secure: cookies.secure,
      }),
      { append: true },
    );

    const authorizeUrl = new URL(GITHUB_AUTHORIZE_URL);
    authorizeUrl.searchParams.set("client_id", config.clientId);
    authorizeUrl.searchParams.set("redirect_uri", `${requestUrl.origin}/api/auth/callback`);
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");

    return c.redirect(authorizeUrl.toString(), 302);
  });

  app.get("/api/auth/callback", async (c) => {
    const config = await resolveAuthConfig(c.env);
    if (config === null) {
      return c.json({ error: "auth_not_configured" }, 503);
    }

    const requestUrl = new URL(c.req.url);
    const cookies = cookieConfigForUrl(requestUrl);
    c.header(
      "Set-Cookie",
      serializeCookie(cookies.oauthStateName, "", {
        maxAge: 0,
        secure: cookies.secure,
      }),
      { append: true },
    );

    if (c.req.query("error")) {
      return c.json({ error: "oauth_denied" }, 400);
    }

    const code = c.req.query("code");
    const queryState = c.req.query("state");
    if (!code || !queryState) {
      return c.json({ error: "invalid_callback" }, 400);
    }

    const cookieMap = parseCookieHeader(c.req.header("Cookie") ?? null);
    const rawStateCookie = cookieMap.get(cookies.oauthStateName);
    if (!rawStateCookie) {
      return c.json({ error: "missing_oauth_state" }, 400);
    }

    const oauthState = await decryptOAuthState(rawStateCookie, config.sessionKey, now());
    if (oauthState === null || !timingSafeEqual(queryState, oauthState.state)) {
      return c.json({ error: "invalid_oauth_state" }, 400);
    }

    let tokenResponse: Response;
    try {
      tokenResponse = await fetchImpl(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code,
          redirect_uri: `${requestUrl.origin}/api/auth/callback`,
          code_verifier: oauthState.codeVerifier,
        }),
      });
    } catch {
      return c.json({ error: "oauth_exchange_failed" }, 502);
    }

    if (!tokenResponse.ok) {
      return c.json({ error: "oauth_exchange_failed" }, 502);
    }

    let tokenData: unknown;
    try {
      tokenData = await tokenResponse.json();
    } catch {
      return c.json({ error: "oauth_exchange_failed" }, 502);
    }
    if (
      !isRecord(tokenData) ||
      typeof tokenData.error === "string" ||
      typeof tokenData.access_token !== "string" ||
      tokenData.access_token.length === 0
    ) {
      return c.json({ error: "oauth_exchange_failed" }, 502);
    }

    const accessToken = tokenData.access_token;
    const expiresInSeconds =
      typeof tokenData.expires_in === "number" &&
      Number.isFinite(tokenData.expires_in) &&
      tokenData.expires_in > 0
        ? Math.floor(tokenData.expires_in)
        : DEFAULT_SESSION_TTL_SECONDS;
    const currentNow = now();
    const expiresAt = currentNow + expiresInSeconds * 1000;

    let userResponse: Response;
    try {
      userResponse = await fetchImpl(`${GITHUB_API_BASE}/user`, {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": USER_AGENT,
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
      });
    } catch {
      return c.json({ error: "github_user_failed" }, 502);
    }

    if (!userResponse.ok) {
      return c.json({ error: "github_user_failed" }, 502);
    }

    let userData: unknown;
    try {
      userData = await userResponse.json();
    } catch {
      return c.json({ error: "github_user_failed" }, 502);
    }
    if (
      !isRecord(userData) ||
      typeof userData.login !== "string" ||
      userData.login.length === 0 ||
      typeof userData.id !== "number" ||
      !Number.isSafeInteger(userData.id) ||
      userData.id <= 0
    ) {
      return c.json({ error: "github_user_failed" }, 502);
    }

    const encryptedSession = await encryptSession(
      {
        accessToken,
        expiresAt,
        login: userData.login,
        userId: userData.id,
      },
      config.sessionKey,
    );

    c.header(
      "Set-Cookie",
      serializeCookie(cookies.sessionName, encryptedSession, {
        maxAge: Math.max(1, Math.floor((expiresAt - currentNow) / 1000)),
        secure: cookies.secure,
      }),
      { append: true },
    );

    return c.redirect(oauthState.returnTo, 302);
  });

  app.get("/api/session", async (c) => {
    const rawSessionKey = c.env.SESSION_KEY?.trim() ?? "";
    const sessionKey = rawSessionKey.length > 0 ? await importSessionKey(rawSessionKey) : null;
    if (sessionKey === null) {
      return c.json({ error: "auth_not_configured" }, 503);
    }

    const cookies = cookieConfigForUrl(new URL(c.req.url));
    const rawSession = parseCookieHeader(c.req.header("Cookie") ?? null).get(cookies.sessionName);
    if (!rawSession) {
      return c.json({ error: "unauthenticated" }, 401);
    }

    const session = await decryptSession(rawSession, sessionKey, now());
    if (session === null) {
      return c.json({ error: "unauthenticated" }, 401);
    }

    return c.json(
      {
        login: session.login,
        userId: session.userId,
        expiresAt: session.expiresAt,
      },
      200,
    );
  });

  app.post("/api/auth/logout", async (c) => {
    const requestUrl = new URL(c.req.url);
    const cookies = cookieConfigForUrl(requestUrl);
    const rawSession = parseCookieHeader(c.req.header("Cookie") ?? null).get(cookies.sessionName);

    const config = await resolveAuthConfig(c.env);
    if (config !== null && rawSession) {
      const session = await decryptSession(rawSession, config.sessionKey, now());
      if (session !== null) {
        try {
          await fetchImpl(
            `${GITHUB_API_BASE}/applications/${encodeURIComponent(config.clientId)}/token`,
            {
              method: "DELETE",
              headers: {
                Accept: "application/vnd.github+json",
                Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
                "Content-Type": "application/json",
                "User-Agent": USER_AGENT,
                "X-GitHub-Api-Version": GITHUB_API_VERSION,
              },
              body: JSON.stringify({ access_token: session.accessToken }),
            },
          );
        } catch {
          // GitHub 側の失効呼出が失敗しても、ローカルのセッション Cookie は必ず破棄する。
        }
      }
    }

    c.header(
      "Set-Cookie",
      serializeCookie(cookies.sessionName, "", {
        maxAge: 0,
        secure: cookies.secure,
      }),
      { append: true },
    );
    c.header(
      "Set-Cookie",
      serializeCookie(cookies.oauthStateName, "", {
        maxAge: 0,
        secure: cookies.secure,
      }),
      { append: true },
    );

    return c.json({ ok: true }, 200);
  });

  app.notFound((c) => {
    const response = c.json({ error: "not_found" }, 404);
    applyApiSecurityHeaders(response.headers);
    return response;
  });

  app.onError((_err, c) => {
    const response = c.json({ error: "internal_error" }, 500);
    applyApiSecurityHeaders(response.headers);
    return response;
  });

  return app;
}
