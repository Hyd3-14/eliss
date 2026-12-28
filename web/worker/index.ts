// 固定日付の TeX Live スナップショットを、同一 origin の Worker から R2 で配信する。
// 設計判断は docs/adr/0004、投入手順は docs/operations/tlnet-mirror.md を参照する。
// 固定値は constants.ts に置く（このモジュールの名前付きエクスポートは
// Worker のエントリとして検証されるため、定数を再エクスポートしない）。
import { type ApiEnv, createApiApp } from "./api.ts";
import { TLNET_DISABLED_KEY, TLNET_PATH_PREFIX, TLNET_SNAPSHOT_DATE } from "./constants.ts";

const API_PATH_PREFIX = "/api/";
const apiApp = createApiApp();

// 固定日付の不変な内容なので、長期キャッシュを許可する。
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

// R2 バケットのうち、このハンドラが使う最小の形。実行時は Cloudflare の R2Binding が渡る。
export interface TlnetBucketObject {
  readonly size: number;
  readonly etag: string;
  readonly httpEtag?: string;
  writeHttpMetadata?(headers: Headers): void;
}

export interface TlnetBucketObjectBody extends TlnetBucketObject {
  readonly body: ReadableStream | null;
}

export interface TlnetBucket {
  get(key: string): Promise<TlnetBucketObjectBody | null>;
  head(key: string): Promise<TlnetBucketObject | null>;
}

export interface WorkerEnv extends ApiEnv {
  TLNET_BUCKET: TlnetBucket;
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

// tlnet のファイル名は英数字と ._- だけからなるセグメントで構成される。
// これ以外（区切りとして解釈される文字、% の残り、危険なセグメント）を弾くことで
// パストラバーサルを R2 キーの組み立て前に拒否する。
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

type TlnetPathParse =
  | { readonly ok: true; readonly key: string }
  | { readonly ok: false; readonly status: 400 | 404 };

function parseTlnetPath(pathname: string): TlnetPathParse {
  const rest = pathname.slice(TLNET_PATH_PREFIX.length);
  const segments = rest.split("/");
  const date = segments[0];
  // 固定日付以外は存在しないものとして扱う。current への追従はしない。
  if (date !== TLNET_SNAPSHOT_DATE) {
    return { ok: false, status: 404 };
  }
  const keySegments = segments.slice(1);
  // 末尾スラッシュはキー無しとして扱う。
  while (keySegments.length > 0 && keySegments[keySegments.length - 1] === "") {
    keySegments.pop();
  }
  if (keySegments.length === 0) {
    return { ok: false, status: 404 };
  }
  const decoded: string[] = [];
  for (const segment of keySegments) {
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return { ok: false, status: 400 };
    }
    if (
      value.length === 0 ||
      value === "." ||
      value === ".." ||
      value.includes("/") ||
      value.includes("\\") ||
      !SAFE_SEGMENT.test(value)
    ) {
      return { ok: false, status: 400 };
    }
    decoded.push(value);
  }
  // R2 のキーは URL の形をそのまま写す: <日付>/<path>
  return { ok: true, key: `${TLNET_SNAPSHOT_DATE}/${decoded.join("/")}` };
}

function contentTypeFor(key: string): string {
  if (key.endsWith(".xz")) {
    return "application/x-xz";
  }
  if (key.endsWith(".sha512") || key.endsWith(".asc") || key.endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
}

function quotedEtag(object: TlnetBucketObject): string {
  if (object.httpEtag) {
    return object.httpEtag;
  }
  const raw = object.etag.replace(/^"|"$/g, "");
  return `"${raw}"`;
}

function ifNoneMatchMatches(header: string, etag: string): boolean {
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .some((part) => part === "*" || part === etag);
}

// フラグの確認も Class B 操作になるため、isolate 内に短時間だけ保持する。
// 停止・再開の反映はこの時間だけ遅れる。
const DISABLED_FLAG_TTL_MS = 60_000;
const disabledFlags = new WeakMap<TlnetBucket, { disabled: boolean; expiresAt: number }>();

async function isDisabled(bucket: TlnetBucket): Promise<boolean> {
  const cached = disabledFlags.get(bucket);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.disabled;
  }
  const disabled = (await bucket.head(TLNET_DISABLED_KEY)) !== null;
  disabledFlags.set(bucket, { disabled, expiresAt: Date.now() + DISABLED_FLAG_TTL_MS });
  return disabled;
}

async function handleTlnetRequest(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const parsed = parseTlnetPath(new URL(request.url).pathname);
  if (!parsed.ok) {
    return new Response(parsed.status === 400 ? "Bad Request" : "Not Found", {
      status: parsed.status,
    });
  }

  let object: TlnetBucketObjectBody | TlnetBucketObject | null;
  try {
    if (await isDisabled(env.TLNET_BUCKET)) {
      const message = "無料枠保護のため、TeX Live ミラーの配信を一時停止しています。";
      return new Response(request.method === "HEAD" ? null : message, {
        status: 503,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "Retry-After": "3600",
        },
      });
    }
    object =
      request.method === "HEAD"
        ? await env.TLNET_BUCKET.head(parsed.key)
        : await env.TLNET_BUCKET.get(parsed.key);
  } catch {
    return new Response("Internal Server Error", { status: 500 });
  }
  if (object === null) {
    return new Response("Not Found", { status: 404 });
  }

  const etag = quotedEtag(object);
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch !== null && ifNoneMatchMatches(ifNoneMatch, etag)) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, "Cache-Control": IMMUTABLE_CACHE_CONTROL },
    });
  }

  const headers = new Headers();
  object.writeHttpMetadata?.(headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", contentTypeFor(parsed.key));
  }
  headers.set("Cache-Control", IMMUTABLE_CACHE_CONTROL);
  headers.set("ETag", etag);
  headers.set("Content-Length", String(object.size));

  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  const body = (object as TlnetBucketObjectBody).body;
  return new Response(body, { status: 200, headers });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith(API_PATH_PREFIX)) {
      return apiApp.fetch(request, env);
    }
    if (!pathname.startsWith(TLNET_PATH_PREFIX)) {
      // ミラー・API 以外のパスは既存の静的資産配信へそのまま渡す。
      return env.ASSETS.fetch(request);
    }
    const response = await handleTlnetRequest(request, env);
    // public/_headers は Worker の応答に効かない（https://developers.cloudflare.com/workers/static-assets/headers/）
    response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
    response.headers.set("Cross-Origin-Embedder-Policy", "credentialless");
    return response;
  },
};
