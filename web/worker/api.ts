import { Hono } from "hono";

import {
  copyRateLimitHeaders,
  encodeGitRefPath,
  isIfNoneMatchHit,
  isValidBranchName,
  isValidGitHubOwner,
  isValidGitHubRepo,
  isValidGitSha,
  isValidRepoPath,
  MAX_BLOB_BYTES,
  MAX_COMMIT_BODY_BYTES,
  MAX_COMMIT_CHANGES,
  MAX_COMMIT_TOTAL_BYTES,
  normalizeGitSha,
  utf8ByteLength,
  withTimeoutSignal,
} from "./github.ts";
import {
  computePkceChallenge,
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
  type SessionPayload,
  timingSafeEqual,
} from "./session.ts";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const USER_AGENT = "eliss-web";
const GITHUB_APP_SLUG_RE = /^[A-Za-z0-9-]+$/;

function resolveGitHubAppInstallUrl(rawSlug: string | undefined): string | undefined {
  const slug = rawSlug?.trim() ?? "";
  if (slug.length === 0 || !GITHUB_APP_SLUG_RE.test(slug)) {
    return undefined;
  }
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
}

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
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  headers.delete("Access-Control-Allow-Origin");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface ApiVariables {
  session: SessionPayload;
}

type CommitChange =
  | { readonly kind: "text"; readonly path: string; readonly content: string }
  | { readonly kind: "base64"; readonly path: string; readonly contentBase64: string }
  | { readonly kind: "blob"; readonly path: string; readonly blobSha: string }
  | { readonly kind: "delete"; readonly path: string };

interface ParsedCommitRequest {
  readonly branch: string;
  readonly baseCommit: string | null;
  readonly message: string;
  readonly changes: CommitChange[];
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array | null {
  try {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function isEmptyRepositoryResponse(res: Response): Promise<boolean> {
  if (res.status !== 409) return false;
  try {
    const body = (await res.clone().json()) as unknown;
    return (
      isRecord(body) &&
      typeof body.message === "string" &&
      /git repository is empty/i.test(body.message)
    );
  } catch {
    return false;
  }
}

function githubApiHeaders(accessToken: string, accept = "application/vnd.github+json"): Headers {
  return new Headers({
    Accept: accept,
    Authorization: `Bearer ${accessToken}`,
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
  });
}

function makeForbiddenOrRateLimitResponse(source: Response): Response {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
  copyRateLimitHeaders(source.headers, headers);
  const isRateLimited =
    source.status === 429 ||
    source.headers.get("retry-after") !== null ||
    source.headers.get("x-ratelimit-remaining") === "0";
  return new Response(JSON.stringify({ error: isRateLimited ? "rate_limited" : "forbidden" }), {
    status: source.status === 429 ? 429 : 403,
    headers,
  });
}

function makeUpstreamErrorResponse(
  source: Response,
  error: string,
  allowedStatuses: readonly number[] = [404],
): Response {
  if (source.status === 401) {
    const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
    copyRateLimitHeaders(source.headers, headers);
    return new Response(JSON.stringify({ error: "github_unauthorized" }), { status: 401, headers });
  }
  if (source.status === 403 || source.status === 429) {
    return makeForbiddenOrRateLimitResponse(source);
  }
  const status = allowedStatuses.includes(source.status) ? source.status : 502;
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
  copyRateLimitHeaders(source.headers, headers);
  return new Response(JSON.stringify({ error }), { status, headers });
}

function parseCommitBody(
  raw: unknown,
): { ok: true; data: ParsedCommitRequest } | { ok: false; status: 400 | 413; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, status: 400, error: "invalid_commit_body" };
  }
  const { branch, baseCommit, message, changes } = raw;
  if (typeof branch !== "string" || !isValidBranchName(branch)) {
    return { ok: false, status: 400, error: "invalid_branch" };
  }
  if (baseCommit !== null && (typeof baseCommit !== "string" || !isValidGitSha(baseCommit))) {
    return { ok: false, status: 400, error: "invalid_base_commit" };
  }
  if (typeof message !== "string" || message.trim().length === 0) {
    return { ok: false, status: 400, error: "invalid_message" };
  }
  if (!Array.isArray(changes) || changes.length === 0) {
    return { ok: false, status: 400, error: "invalid_changes" };
  }
  if (changes.length > MAX_COMMIT_CHANGES) {
    return { ok: false, status: 413, error: "too_many_changes" };
  }

  const seenPaths = new Set<string>();
  const parsedChanges: CommitChange[] = [];
  let totalBytes = 0;

  for (const item of changes) {
    if (!isRecord(item) || typeof item.path !== "string" || !isValidRepoPath(item.path)) {
      return { ok: false, status: 400, error: "invalid_path" };
    }
    if (seenPaths.has(item.path)) {
      return { ok: false, status: 400, error: "duplicate_path" };
    }
    seenPaths.add(item.path);

    const hasContent = Object.hasOwn(item, "content") && item.content !== undefined;
    const hasBlobSha = Object.hasOwn(item, "blobSha") && item.blobSha !== undefined;
    const hasDelete = Object.hasOwn(item, "delete") && item.delete !== undefined;
    const variantCount = Number(hasContent) + Number(hasBlobSha) + Number(hasDelete);
    if (variantCount !== 1) {
      return { ok: false, status: 400, error: "invalid_change" };
    }

    if (hasDelete) {
      if (item.delete !== true) {
        return { ok: false, status: 400, error: "invalid_change" };
      }
      parsedChanges.push({ kind: "delete", path: item.path });
    } else if (hasBlobSha) {
      if (typeof item.blobSha !== "string" || !isValidGitSha(item.blobSha)) {
        return { ok: false, status: 400, error: "invalid_blob_sha" };
      }
      parsedChanges.push({
        kind: "blob",
        path: item.path,
        blobSha: normalizeGitSha(item.blobSha),
      });
    } else {
      if (typeof item.content !== "string") {
        return { ok: false, status: 400, error: "invalid_change" };
      }
      const encoding = Object.hasOwn(item, "encoding") ? item.encoding : undefined;
      if (encoding === "base64") {
        const decoded = base64ToBytes(item.content);
        if (decoded === null) {
          return { ok: false, status: 400, error: "invalid_base64" };
        }
        if (decoded.byteLength > MAX_BLOB_BYTES) {
          return { ok: false, status: 413, error: "file_too_large" };
        }
        totalBytes += decoded.byteLength;
        if (totalBytes > MAX_COMMIT_TOTAL_BYTES) {
          return { ok: false, status: 413, error: "commit_too_large" };
        }
        parsedChanges.push({ kind: "base64", path: item.path, contentBase64: item.content });
      } else if (encoding !== undefined) {
        return { ok: false, status: 400, error: "invalid_change" };
      } else {
        const byteLen = utf8ByteLength(item.content);
        if (byteLen > MAX_BLOB_BYTES) {
          return { ok: false, status: 413, error: "file_too_large" };
        }
        totalBytes += byteLen;
        if (totalBytes > MAX_COMMIT_TOTAL_BYTES) {
          return { ok: false, status: 413, error: "commit_too_large" };
        }
        parsedChanges.push({ kind: "text", path: item.path, content: item.content });
      }
    }
  }

  return {
    ok: true,
    data: {
      branch,
      baseCommit: baseCommit === null ? null : normalizeGitSha(baseCommit),
      message,
      changes: parsedChanges,
    },
  };
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("payload_too_large");
  }
}

function createSizeLimitedStream(
  source: ReadableStream<Uint8Array>,
  maxBytes: number,
): { stream: ReadableStream<Uint8Array>; isExceeded: () => boolean } {
  let received = 0;
  let exceeded = false;
  const stream = source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) {
          exceeded = true;
          controller.error(new PayloadTooLargeError());
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return { stream, isExceeded: () => exceeded };
}

async function readBodyBytesWithLimit(
  source: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = source.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function createApiApp(
  options: ApiAppOptions = {},
): Hono<{ Bindings: ApiEnv; Variables: ApiVariables }> {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const githubFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    fetchImpl(input, withTimeoutSignal(init));
  const now = options.now ?? (() => Date.now());
  const app = new Hono<{ Bindings: ApiEnv; Variables: ApiVariables }>();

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
    const installationId = c.req.query("installation_id");
    const setupAction = c.req.query("setup_action");
    if (!queryState && (installationId || setupAction)) {
      return c.redirect("/api/auth/login?returnTo=%2F%3Fview%3Dprojects", 302);
    }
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
      tokenResponse = await githubFetch(GITHUB_TOKEN_URL, {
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
      userResponse = await githubFetch(`${GITHUB_API_BASE}/user`, {
        headers: githubApiHeaders(accessToken),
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

    const installUrl = resolveGitHubAppInstallUrl(c.env.GITHUB_APP_SLUG);
    return c.json(
      {
        login: session.login,
        userId: session.userId,
        expiresAt: session.expiresAt,
        ...(installUrl ? { installUrl } : {}),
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
          await githubFetch(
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

  const requireSession = async (
    c: {
      env: ApiEnv;
      req: { url: string; header(name: string): string | undefined };
      set(key: "session", value: SessionPayload): void;
      json(body: unknown, status: number): Response;
    },
    next: () => Promise<void>,
  ): Promise<Response | void> => {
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

    c.set("session", session);
    await next();
  };

  app.use("/api/repos", requireSession);
  app.use("/api/repos/*", requireSession);

  app.get("/api/repos", async (c) => {
    const session = c.get("session");
    let installationsRes: Response;
    try {
      installationsRes = await githubFetch(`${GITHUB_API_BASE}/user/installations?per_page=100`, {
        headers: githubApiHeaders(session.accessToken),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (!installationsRes.ok) {
      return makeUpstreamErrorResponse(installationsRes, "github_installations_failed", [401, 404]);
    }

    let installationsData: unknown;
    try {
      installationsData = await installationsRes.json();
    } catch {
      return c.json({ error: "github_installations_failed" }, 502);
    }
    if (!isRecord(installationsData) || !Array.isArray(installationsData.installations)) {
      return c.json({ error: "github_installations_failed" }, 502);
    }

    const repositories: Array<{
      id: number;
      owner: string;
      name: string;
      fullName: string;
      defaultBranch: string;
      private: boolean;
      installationId: number;
      repositorySelection: string;
    }> = [];
    let hasAllRepositoriesSelection = false;

    for (const inst of installationsData.installations) {
      if (!isRecord(inst) || typeof inst.id !== "number" || !Number.isSafeInteger(inst.id)) {
        continue;
      }
      const installationId = inst.id;
      const repositorySelection =
        typeof inst.repository_selection === "string" ? inst.repository_selection : "selected";
      if (repositorySelection === "all") {
        hasAllRepositoriesSelection = true;
      }

      let reposRes: Response;
      try {
        reposRes = await githubFetch(
          `${GITHUB_API_BASE}/user/installations/${encodeURIComponent(String(installationId))}/repositories?per_page=100`,
          { headers: githubApiHeaders(session.accessToken) },
        );
      } catch {
        return c.json({ error: "github_request_failed" }, 502);
      }
      if (!reposRes.ok) {
        return makeUpstreamErrorResponse(reposRes, "github_repos_failed", [401, 404]);
      }

      let reposData: unknown;
      try {
        reposData = await reposRes.json();
      } catch {
        return c.json({ error: "github_repos_failed" }, 502);
      }
      if (!isRecord(reposData) || !Array.isArray(reposData.repositories)) {
        return c.json({ error: "github_repos_failed" }, 502);
      }

      for (const repo of reposData.repositories) {
        if (
          !isRecord(repo) ||
          typeof repo.id !== "number" ||
          !Number.isSafeInteger(repo.id) ||
          typeof repo.name !== "string" ||
          typeof repo.full_name !== "string" ||
          !isRecord(repo.owner) ||
          typeof repo.owner.login !== "string"
        ) {
          continue;
        }
        repositories.push({
          id: repo.id,
          owner: repo.owner.login,
          name: repo.name,
          fullName: repo.full_name,
          defaultBranch: typeof repo.default_branch === "string" ? repo.default_branch : "main",
          private: Boolean(repo.private),
          installationId,
          repositorySelection,
        });
      }
    }

    return c.json({ repositories, hasAllRepositoriesSelection }, 200);
  });

  app.get("/api/repos/:owner/:repo/tree", async (c) => {
    const owner = c.req.param("owner");
    const repo = c.req.param("repo");
    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
      return c.json({ error: "invalid_repo" }, 400);
    }

    const queryRef = c.req.query("ref");
    if (queryRef !== undefined && queryRef !== "" && !isValidBranchName(queryRef)) {
      return c.json({ error: "invalid_ref" }, 400);
    }

    const session = c.get("session");
    const baseUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    let branch = queryRef && queryRef.length > 0 ? queryRef : "";

    if (branch.length === 0) {
      let repoRes: Response;
      try {
        repoRes = await githubFetch(baseUrl, {
          headers: githubApiHeaders(session.accessToken),
        });
      } catch {
        return c.json({ error: "github_request_failed" }, 502);
      }
      if (!repoRes.ok) {
        return makeUpstreamErrorResponse(repoRes, "github_repo_failed", [404]);
      }
      let repoData: unknown;
      try {
        repoData = await repoRes.json();
      } catch {
        return c.json({ error: "github_repo_failed" }, 502);
      }
      if (!isRecord(repoData) || typeof repoData.default_branch !== "string") {
        return c.json({ error: "github_repo_failed" }, 502);
      }
      branch = repoData.default_branch;
    }

    let refRes: Response;
    try {
      refRes = await githubFetch(`${baseUrl}/git/ref/heads/${encodeGitRefPath(branch)}`, {
        headers: githubApiHeaders(session.accessToken),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (!refRes.ok) {
      let isEmptyRepo = await isEmptyRepositoryResponse(refRes);
      if (!isEmptyRepo && refRes.status === 404) {
        if (!queryRef) {
          // default_branch は確認済みで ref が 404 = 空リポ
          isEmptyRepo = true;
        } else {
          // 明示 ref 指定時の 404: リポの default_branch が一致し size === 0 のときだけ空リポとみなす
          try {
            const checkRepoRes = await githubFetch(baseUrl, {
              headers: githubApiHeaders(session.accessToken),
            });
            if (checkRepoRes.ok) {
              const checkRepoData: unknown = await checkRepoRes.json();
              if (
                isRecord(checkRepoData) &&
                checkRepoData.default_branch === branch &&
                checkRepoData.size === 0
              ) {
                isEmptyRepo = true;
              }
            }
          } catch {
            // 判定失敗時は通常の 404 を返す
          }
        }
      }
      if (isEmptyRepo) {
        const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
        copyRateLimitHeaders(refRes.headers, headers);
        return new Response(
          JSON.stringify({
            branch,
            headCommit: null,
            treeSha: null,
            truncated: false,
            empty: true,
            files: [],
          }),
          { status: 200, headers },
        );
      }
      return makeUpstreamErrorResponse(refRes, "github_ref_failed", [404, 409]);
    }
    let refData: unknown;
    try {
      refData = await refRes.json();
    } catch {
      return c.json({ error: "github_ref_failed" }, 502);
    }
    if (
      !isRecord(refData) ||
      !isRecord(refData.object) ||
      typeof refData.object.sha !== "string" ||
      !isValidGitSha(refData.object.sha)
    ) {
      return c.json({ error: "github_ref_failed" }, 502);
    }
    const headCommit = normalizeGitSha(refData.object.sha);
    const etag = `"${headCommit}"`;

    const ifNoneMatch = c.req.header("If-None-Match");
    if (ifNoneMatch !== undefined && isIfNoneMatchHit(ifNoneMatch, etag)) {
      const headers = new Headers({ ETag: etag });
      copyRateLimitHeaders(refRes.headers, headers);
      return new Response(null, { status: 304, headers });
    }

    let treeRes: Response;
    try {
      treeRes = await githubFetch(`${baseUrl}/git/trees/${headCommit}?recursive=1`, {
        headers: githubApiHeaders(session.accessToken),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }

    if (!treeRes.ok) {
      return makeUpstreamErrorResponse(treeRes, "github_tree_failed", [404, 409]);
    }

    let treeData: unknown;
    try {
      treeData = await treeRes.json();
    } catch {
      return c.json({ error: "github_tree_failed" }, 502);
    }
    if (!isRecord(treeData) || typeof treeData.sha !== "string" || !Array.isArray(treeData.tree)) {
      return c.json({ error: "github_tree_failed" }, 502);
    }

    const files: Array<{ path: string; sha: string; size?: number; mode: string }> = [];
    for (const entry of treeData.tree) {
      if (
        !isRecord(entry) ||
        entry.type !== "blob" ||
        typeof entry.path !== "string" ||
        typeof entry.sha !== "string" ||
        typeof entry.mode !== "string"
      ) {
        continue;
      }
      files.push({
        path: entry.path,
        sha: entry.sha,
        ...(typeof entry.size === "number" ? { size: entry.size } : {}),
        mode: entry.mode,
      });
    }

    const responseHeaders = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      ETag: etag,
    });
    copyRateLimitHeaders(treeRes.headers, responseHeaders);

    return new Response(
      JSON.stringify({
        branch,
        headCommit,
        treeSha: treeData.sha,
        truncated: Boolean(treeData.truncated),
        files,
      }),
      { status: 200, headers: responseHeaders },
    );
  });

  app.get("/api/repos/:owner/:repo/blobs/:sha", async (c) => {
    const owner = c.req.param("owner");
    const repo = c.req.param("repo");
    const sha = c.req.param("sha");
    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
      return c.json({ error: "invalid_repo" }, 400);
    }
    if (!isValidGitSha(sha)) {
      return c.json({ error: "invalid_sha" }, 400);
    }

    const normalizedSha = normalizeGitSha(sha);
    const session = c.get("session");
    let blobRes: Response;
    try {
      blobRes = await githubFetch(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${normalizedSha}`,
        { headers: githubApiHeaders(session.accessToken, "application/vnd.github.raw") },
      );
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }

    if (!blobRes.ok) {
      return makeUpstreamErrorResponse(blobRes, "github_blob_failed", [404]);
    }

    const headers = new Headers({
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "attachment",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
    copyRateLimitHeaders(blobRes.headers, headers);

    return new Response(blobRes.body, { status: 200, headers });
  });

  app.post("/api/repos/:owner/:repo/blobs", async (c) => {
    const owner = c.req.param("owner");
    const repo = c.req.param("repo");
    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
      return c.json({ error: "invalid_repo" }, 400);
    }

    const contentLengthHeader = c.req.header("Content-Length");
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (!Number.isFinite(contentLength) || contentLength < 0) {
        return c.json({ error: "invalid_content_length" }, 400);
      }
      if (contentLength > MAX_BLOB_BYTES) {
        return c.json({ error: "blob_too_large" }, 413);
      }
    }

    const rawBody = c.req.raw.body;
    if (rawBody === null) {
      return c.json({ error: "empty_body" }, 400);
    }

    const session = c.get("session");
    const forwardHeaders = githubApiHeaders(session.accessToken);
    forwardHeaders.set("Content-Type", c.req.header("Content-Type") ?? "application/json");

    const limited = createSizeLimitedStream(rawBody, MAX_BLOB_BYTES);
    let blobRes: Response;
    try {
      const init: RequestInit & { duplex?: "half" } = {
        method: "POST",
        headers: forwardHeaders,
        body: limited.stream,
        duplex: "half",
      };
      blobRes = await githubFetch(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
        init,
      );
    } catch (err) {
      if (limited.isExceeded() || err instanceof PayloadTooLargeError) {
        return c.json({ error: "blob_too_large" }, 413);
      }
      return c.json({ error: "github_request_failed" }, 502);
    }

    if (!blobRes.ok) {
      return makeUpstreamErrorResponse(blobRes, "github_blob_create_failed", [404, 409, 422]);
    }

    let blobData: unknown;
    try {
      blobData = await blobRes.json();
    } catch {
      return c.json({ error: "github_blob_create_failed" }, 502);
    }
    if (!isRecord(blobData) || typeof blobData.sha !== "string" || !isValidGitSha(blobData.sha)) {
      return c.json({ error: "github_blob_create_failed" }, 502);
    }

    const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
    copyRateLimitHeaders(blobRes.headers, headers);
    return new Response(JSON.stringify({ sha: blobData.sha }), { status: 201, headers });
  });

  app.post("/api/repos/:owner/:repo/commits", async (c) => {
    const owner = c.req.param("owner");
    const repo = c.req.param("repo");
    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
      return c.json({ error: "invalid_repo" }, 400);
    }

    const contentLengthHeader = c.req.header("Content-Length");
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (!Number.isFinite(contentLength) || contentLength < 0) {
        return c.json({ error: "invalid_content_length" }, 400);
      }
      if (contentLength > MAX_COMMIT_BODY_BYTES) {
        return c.json({ error: "commit_too_large" }, 413);
      }
    }

    const requestBody = c.req.raw.body;
    if (requestBody === null) {
      return c.json({ error: "empty_body" }, 400);
    }

    let rawBytes: Uint8Array;
    try {
      rawBytes = await readBodyBytesWithLimit(requestBody, MAX_COMMIT_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return c.json({ error: "commit_too_large" }, 413);
      }
      return c.json({ error: "invalid_json" }, 400);
    }

    let rawBody: unknown;
    try {
      rawBody = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }

    const parsed = parseCommitBody(rawBody);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }
    const { branch, baseCommit, message, changes } = parsed.data;
    const session = c.get("session");
    const baseUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const encodedBranch = encodeGitRefPath(branch);

    // 1. 先頭 commit を取得して baseCommit と突き合わせる
    let refRes: Response;
    try {
      refRes = await githubFetch(`${baseUrl}/git/ref/heads/${encodedBranch}`, {
        headers: githubApiHeaders(session.accessToken),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }

    const jsonHeaders = githubApiHeaders(session.accessToken);
    jsonHeaders.set("Content-Type", "application/json");

    let head: string;
    let remainingChanges: CommitChange[] = changes;
    let initialFileShas: Record<string, string> = {};

    if (baseCommit === null) {
      // 空リポ初回作成: 既に誰かが先に初回 commit を積んでいた場合は安全に 409 で止める
      if (refRes.ok) {
        let refData: unknown;
        try {
          refData = await refRes.json();
        } catch {
          return c.json({ error: "conflict" }, 409);
        }
        const existingHead =
          isRecord(refData) &&
          isRecord(refData.object) &&
          typeof refData.object.sha === "string" &&
          isValidGitSha(refData.object.sha)
            ? normalizeGitSha(refData.object.sha)
            : undefined;
        return c.json(
          { error: "conflict", ...(existingHead ? { headCommit: existingHead } : {}) },
          409,
        );
      }
      if (refRes.status === 409) {
        if (!(await isEmptyRepositoryResponse(refRes))) {
          return makeUpstreamErrorResponse(refRes, "github_ref_failed", [404, 409]);
        }
      } else if (refRes.status !== 404) {
        return makeUpstreamErrorResponse(refRes, "github_ref_failed", [404, 409]);
      }

      const createChanges = changes.filter((ch) => ch.kind !== "delete");
      if (createChanges.length === 0) {
        return c.json({ error: "invalid_changes" }, 400);
      }
      const first = createChanges.find((ch) => ch.kind === "text") ?? createChanges[0]!;
      let firstContentBase64: string;
      if (first.kind === "text") {
        firstContentBase64 = bytesToBase64(new TextEncoder().encode(first.content));
      } else if (first.kind === "base64") {
        firstContentBase64 = first.contentBase64;
      } else if (first.kind === "blob") {
        let blobRes: Response;
        try {
          blobRes = await githubFetch(`${baseUrl}/git/blobs/${first.blobSha}`, {
            headers: githubApiHeaders(session.accessToken, "application/vnd.github.raw"),
          });
        } catch {
          return c.json({ error: "github_request_failed" }, 502);
        }
        if (!blobRes.ok) {
          return makeUpstreamErrorResponse(blobRes, "github_blob_failed", [404]);
        }
        firstContentBase64 = bytesToBase64(new Uint8Array(await blobRes.arrayBuffer()));
      } else {
        return c.json({ error: "invalid_changes" }, 400);
      }

      let putRes: Response;
      try {
        putRes = await githubFetch(`${baseUrl}/contents/${encodeGitRefPath(first.path)}`, {
          method: "PUT",
          headers: jsonHeaders,
          body: JSON.stringify({
            message,
            content: firstContentBase64,
            branch,
          }),
        });
      } catch {
        return c.json({ error: "github_request_failed" }, 502);
      }
      if (putRes.status === 409 || putRes.status === 422) {
        return c.json({ error: "conflict" }, 409);
      }
      if (!putRes.ok) {
        return makeUpstreamErrorResponse(putRes, "github_contents_create_failed", [404, 409, 422]);
      }

      let putData: unknown;
      try {
        putData = await putRes.json();
      } catch {
        return c.json({ error: "github_contents_create_failed" }, 502);
      }
      // P1-E (TOCTOU): ref 確認と PUT の間に他人が先に commit を積んでいた場合は
      // 後続の tree/commit/ref 更新を行わず即 409 を返す
      const putParents =
        isRecord(putData) && isRecord(putData.commit) ? putData.commit.parents : undefined;
      if (Array.isArray(putParents) && putParents.length > 0) {
        return c.json({ error: "conflict" }, 409);
      }
      const firstCommitSha =
        isRecord(putData) &&
        isRecord(putData.commit) &&
        typeof putData.commit.sha === "string" &&
        isValidGitSha(putData.commit.sha)
          ? normalizeGitSha(putData.commit.sha)
          : null;
      if (firstCommitSha === null) {
        return c.json({ error: "github_contents_create_failed" }, 502);
      }
      const firstTreeSha =
        isRecord(putData) &&
        isRecord(putData.commit) &&
        isRecord(putData.commit.tree) &&
        typeof putData.commit.tree.sha === "string" &&
        isValidGitSha(putData.commit.tree.sha)
          ? normalizeGitSha(putData.commit.tree.sha)
          : "";
      const firstFileSha =
        isRecord(putData) &&
        isRecord(putData.content) &&
        typeof putData.content.sha === "string" &&
        isValidGitSha(putData.content.sha)
          ? normalizeGitSha(putData.content.sha)
          : undefined;
      if (firstFileSha) {
        initialFileShas = { [first.path]: firstFileSha };
      }

      remainingChanges = createChanges.filter((ch) => ch !== first);
      if (remainingChanges.length === 0) {
        const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
        copyRateLimitHeaders(putRes.headers, headers);
        return new Response(
          JSON.stringify({
            commitSha: firstCommitSha,
            treeSha: firstTreeSha,
            fileShas: initialFileShas,
          }),
          { status: 200, headers },
        );
      }
      head = firstCommitSha;
    } else {
      if (!refRes.ok) {
        return makeUpstreamErrorResponse(refRes, "github_ref_failed", [404, 409]);
      }
      let refData: unknown;
      try {
        refData = await refRes.json();
      } catch {
        return c.json({ error: "github_ref_failed" }, 502);
      }
      if (
        !isRecord(refData) ||
        !isRecord(refData.object) ||
        typeof refData.object.sha !== "string" ||
        !isValidGitSha(refData.object.sha)
      ) {
        return c.json({ error: "github_ref_failed" }, 502);
      }
      head = normalizeGitSha(refData.object.sha);
      if (head !== baseCommit) {
        return c.json({ error: "conflict", headCommit: head }, 409);
      }
    }

    // 2. head の tree SHA を取得
    let headCommitRes: Response;
    try {
      headCommitRes = await githubFetch(`${baseUrl}/git/commits/${head}`, {
        headers: githubApiHeaders(session.accessToken),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (!headCommitRes.ok) {
      return makeUpstreamErrorResponse(headCommitRes, "github_commit_fetch_failed", [404]);
    }
    let headCommitData: unknown;
    try {
      headCommitData = await headCommitRes.json();
    } catch {
      return c.json({ error: "github_commit_fetch_failed" }, 502);
    }
    if (
      !isRecord(headCommitData) ||
      !isRecord(headCommitData.tree) ||
      typeof headCommitData.tree.sha !== "string" ||
      !isValidGitSha(headCommitData.tree.sha)
    ) {
      return c.json({ error: "github_commit_fetch_failed" }, 502);
    }

    // 3. 新しい tree を作成（空リポ非空化後の base64 変更はここで POST /git/blobs へ変換）
    const treeEntries: Array<Record<string, unknown>> = [];
    for (const change of remainingChanges) {
      if (change.kind === "delete") {
        treeEntries.push({ path: change.path, mode: "100644", type: "blob", sha: null });
      } else if (change.kind === "blob") {
        treeEntries.push({ path: change.path, mode: "100644", type: "blob", sha: change.blobSha });
      } else if (change.kind === "base64") {
        if (baseCommit !== null) {
          return c.json({ error: "invalid_change" }, 400);
        }
        let createBlobRes: Response;
        try {
          createBlobRes = await githubFetch(`${baseUrl}/git/blobs`, {
            method: "POST",
            headers: jsonHeaders,
            body: JSON.stringify({
              content: change.contentBase64,
              encoding: "base64",
            }),
          });
        } catch {
          return c.json({ error: "github_request_failed" }, 502);
        }
        if (!createBlobRes.ok) {
          return makeUpstreamErrorResponse(createBlobRes, "github_blob_create_failed", [404, 422]);
        }
        let blobData: unknown;
        try {
          blobData = await createBlobRes.json();
        } catch {
          return c.json({ error: "github_blob_create_failed" }, 502);
        }
        if (
          !isRecord(blobData) ||
          typeof blobData.sha !== "string" ||
          !isValidGitSha(blobData.sha)
        ) {
          return c.json({ error: "github_blob_create_failed" }, 502);
        }
        treeEntries.push({
          path: change.path,
          mode: "100644",
          type: "blob",
          sha: normalizeGitSha(blobData.sha),
        });
      } else {
        treeEntries.push({
          path: change.path,
          mode: "100644",
          type: "blob",
          content: change.content,
        });
      }
    }

    let createTreeRes: Response;
    try {
      createTreeRes = await githubFetch(`${baseUrl}/git/trees`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          base_tree: headCommitData.tree.sha,
          tree: treeEntries,
        }),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (!createTreeRes.ok) {
      return makeUpstreamErrorResponse(createTreeRes, "github_tree_create_failed", [404, 422]);
    }
    let newTreeData: unknown;
    try {
      newTreeData = await createTreeRes.json();
    } catch {
      return c.json({ error: "github_tree_create_failed" }, 502);
    }
    if (
      !isRecord(newTreeData) ||
      typeof newTreeData.sha !== "string" ||
      !isValidGitSha(newTreeData.sha)
    ) {
      return c.json({ error: "github_tree_create_failed" }, 502);
    }
    const newTreeSha = normalizeGitSha(newTreeData.sha);

    // 4. 新しい commit を作成
    let createCommitRes: Response;
    try {
      createCommitRes = await githubFetch(`${baseUrl}/git/commits`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          message,
          tree: newTreeSha,
          parents: [head],
        }),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (!createCommitRes.ok) {
      return makeUpstreamErrorResponse(createCommitRes, "github_commit_create_failed", [404, 422]);
    }
    let newCommitData: unknown;
    try {
      newCommitData = await createCommitRes.json();
    } catch {
      return c.json({ error: "github_commit_create_failed" }, 502);
    }
    if (
      !isRecord(newCommitData) ||
      typeof newCommitData.sha !== "string" ||
      !isValidGitSha(newCommitData.sha)
    ) {
      return c.json({ error: "github_commit_create_failed" }, 502);
    }
    const newCommitSha = normalizeGitSha(newCommitData.sha);

    // 5. ref を non-fast-forward 禁止 (force: false) で更新
    let updateRefRes: Response;
    try {
      updateRefRes = await githubFetch(`${baseUrl}/git/refs/heads/${encodedBranch}`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({
          sha: newCommitSha,
          force: false,
        }),
      });
    } catch {
      return c.json({ error: "github_request_failed" }, 502);
    }
    if (updateRefRes.status === 422 || updateRefRes.status === 409) {
      return c.json({ error: "conflict" }, 409);
    }
    if (!updateRefRes.ok) {
      return makeUpstreamErrorResponse(updateRefRes, "github_ref_update_failed", [404, 409]);
    }

    // 6. POST git/trees は直下エントリのみ返すため、recursive tree を取得して入れ子パスの blob SHA も収集する
    const changedPaths = new Set(changes.filter((ch) => ch.kind !== "delete").map((ch) => ch.path));
    const fileShas: Record<string, string> = { ...initialFileShas };
    try {
      const fullTreeRes = await githubFetch(`${baseUrl}/git/trees/${newTreeSha}?recursive=1`, {
        headers: githubApiHeaders(session.accessToken),
      });
      if (fullTreeRes.ok) {
        const fullTreeData: unknown = await fullTreeRes.json();
        if (isRecord(fullTreeData) && Array.isArray(fullTreeData.tree)) {
          for (const entry of fullTreeData.tree) {
            if (
              isRecord(entry) &&
              entry.type === "blob" &&
              typeof entry.path === "string" &&
              typeof entry.sha === "string" &&
              changedPaths.has(entry.path)
            ) {
              fileShas[entry.path] = entry.sha;
            }
          }
        }
      }
    } catch {
      // ref 更新は成功済みのため、SHA 再取得に失敗しても commit 成功として返す（次回 tree で同期可能）。
    }

    const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
    copyRateLimitHeaders(updateRefRes.headers, headers);
    return new Response(
      JSON.stringify({
        commitSha: newCommitSha,
        treeSha: newTreeSha,
        fileShas,
      }),
      { status: 200, headers },
    );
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
