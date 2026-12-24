import { describe, expect, it, vi } from "vitest";

import { TLNET_DISABLED_KEY, TLNET_SNAPSHOT_DATE } from "../worker/constants.ts";
import worker, { type TlnetBucket, type WorkerEnv } from "../worker/index.ts";

const ORIGIN = "https://eliss-web.example.workers.dev";
const TLNET_BASE = `${ORIGIN}/tlnet/${TLNET_SNAPSHOT_DATE}`;
const TLPDB_KEY = `${TLNET_SNAPSHOT_DATE}/tlpkg/texlive.tlpdb.xz`;
const TLPDB_BYTES = new TextEncoder().encode("fake-tlpdb-xz-bytes");
const PACKAGE_KEY = `${TLNET_SNAPSHOT_DATE}/archive/jlreq.tar.xz`;
const PACKAGE_BYTES = new TextEncoder().encode("fake-jlreq-tar-xz-bytes");
const IMMUTABLE = "public, max-age=31536000, immutable";

function streamOf(bytes: Uint8Array): ReadableStream {
  return new Response(bytes).body as ReadableStream;
}

function makeEnv() {
  const objects = new Map<string, { bytes: Uint8Array; etag: string }>([
    [TLPDB_KEY, { bytes: TLPDB_BYTES, etag: "tlpdb-etag" }],
    [PACKAGE_KEY, { bytes: PACKAGE_BYTES, etag: "jlreq-etag" }],
  ]);
  const bucket: TlnetBucket = {
    async get(key) {
      const found = objects.get(key);
      if (!found) {
        return null;
      }
      return {
        size: found.bytes.byteLength,
        etag: found.etag,
        httpEtag: `"${found.etag}"`,
        body: streamOf(found.bytes),
      };
    },
    async head(key) {
      const found = objects.get(key);
      if (!found) {
        return null;
      }
      return {
        size: found.bytes.byteLength,
        etag: found.etag,
        httpEtag: `"${found.etag}"`,
      };
    },
  };
  const assetsFetch = vi.fn(async (request: Request) => {
    return new Response(`asset:${new URL(request.url).pathname}`, {
      status: 200,
    });
  });
  const env: WorkerEnv = {
    TLNET_BUCKET: bucket,
    ASSETS: { fetch: assetsFetch },
  };
  return { env, assetsFetch, bucket, objects };
}

describe("TeX Live スナップショット配信 Worker", () => {
  it("固定日付の tlpdb が 200・内容一致・immutable ヘッダで返る", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(new Request(`${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`), env);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(TLPDB_BYTES);
    expect(response.headers.get("Cache-Control")).toBe(IMMUTABLE);
    expect(response.headers.get("ETag")).toBe('"tlpdb-etag"');
    expect(response.headers.get("Content-Length")).toBe(String(TLPDB_BYTES.byteLength));
    expect(response.headers.get("Content-Type")).toBe("application/x-xz");
  });

  it("固定日付の archive パッケージが 200 で返る", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(new Request(`${TLNET_BASE}/archive/jlreq.tar.xz`), env);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PACKAGE_BYTES);
    expect(response.headers.get("Cache-Control")).toBe(IMMUTABLE);
  });

  it("未許可の日付は 404 になる", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${ORIGIN}/tlnet/2099-01-01/tlpkg/texlive.tlpdb.xz`),
      env,
    );
    expect(response.status).toBe(404);
  });

  it("存在しないキーは 404 になる", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${TLNET_BASE}/archive/no-such-package.tar.xz`),
      env,
    );
    expect(response.status).toBe(404);
  });

  it("キーの無い /tlnet/ と日付だけのパスは 404 になる", async () => {
    const { env } = makeEnv();
    for (const path of ["/tlnet/", `/tlnet/${TLNET_SNAPSHOT_DATE}/`]) {
      const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
      expect(response.status).toBe(404);
    }
  });

  it("パストラバーサルは拒否される", async () => {
    const { env, bucket } = makeEnv();
    const getSpy = vi.spyOn(bucket, "get");
    const attempts = [
      // エンコードされた .. と / を含むセグメント
      `${TLNET_BASE}/archive/%2e%2e%2fsecret.tar.xz`,
      `${TLNET_BASE}/..%2fsecret.tar.xz`,
      // バックスラッシュ（エンコード済み）を含むセグメント
      `${TLNET_BASE}/archive/..%5csecret.tar.xz`,
      // 二重エンコード
      `${TLNET_BASE}/archive/%252e%252e%252fsecret.tar.xz`,
    ];
    for (const url of attempts) {
      const response = await worker.fetch(new Request(url), env);
      expect(response.status).toBe(400);
    }
    expect(getSpy).not.toHaveBeenCalled();
  });

  it("HEAD はボディ無しで 200 になり、長さと ETag を返す", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`, {
        method: "HEAD",
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(response.headers.get("Content-Length")).toBe(String(TLPDB_BYTES.byteLength));
    expect(response.headers.get("ETag")).toBe('"tlpdb-etag"');
    expect(response.headers.get("Cache-Control")).toBe(IMMUTABLE);
  });

  it("If-None-Match が一致したら 304 になる", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`, {
        headers: { "If-None-Match": '"tlpdb-etag"' },
      }),
      env,
    );
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  it("/tlnet/ 以外のパスは ASSETS へフォールバックする", async () => {
    const { env, assetsFetch } = makeEnv();
    const response = await worker.fetch(new Request(`${ORIGIN}/some/spa/route`), env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("asset:/some/spa/route");
    expect(assetsFetch).toHaveBeenCalledOnce();
  });

  it("GET / HEAD 以外のメソッドは 405 になる", async () => {
    const { env } = makeEnv();
    const response = await worker.fetch(
      new Request(`${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`, {
        method: "POST",
      }),
      env,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });

  it("成功でも失敗でも cross-origin isolation のヘッダが付く", async () => {
    const { env } = makeEnv();
    const url = `${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`;
    const requests: [number, Request][] = [
      [200, new Request(url)],
      [304, new Request(url, { headers: { "If-None-Match": '"tlpdb-etag"' } })],
      [404, new Request(`${TLNET_BASE}/archive/no-such-package.tar.xz`)],
      [405, new Request(url, { method: "POST" })],
    ];
    for (const [status, request] of requests) {
      const response = await worker.fetch(request, env);
      expect(response.status).toBe(status);
      expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");
    }
  });
});

describe("配信停止フラグ", () => {
  const url = `${TLNET_BASE}/tlpkg/texlive.tlpdb.xz`;
  const flag = { bytes: new TextEncoder().encode("{}"), etag: "flag" };

  it("ON の間、/tlnet/ は GET も HEAD も 503 と理由を返し、キャッシュさせない", async () => {
    const { env, objects } = makeEnv();
    objects.set(TLNET_DISABLED_KEY, flag);
    const response = await worker.fetch(new Request(url), env);
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("無料枠保護のため");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const head = await worker.fetch(new Request(url, { method: "HEAD" }), env);
    expect(head.status).toBe(503);
  });

  it("ON でもエディタ側のパスは静的資産が 200 で返る", async () => {
    const { env, objects } = makeEnv();
    objects.set(TLNET_DISABLED_KEY, flag);
    for (const path of ["/", "/assets/typst.wasm", "/some/spa/route"]) {
      const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(`asset:${path}`);
    }
  });

  it("切り替えは 60 秒以内に反映され、OFF に戻すと 200 になる", async () => {
    vi.useFakeTimers();
    try {
      const { env, objects } = makeEnv();
      expect((await worker.fetch(new Request(url), env)).status).toBe(200);
      objects.set(TLNET_DISABLED_KEY, flag);
      vi.advanceTimersByTime(60_000);
      expect((await worker.fetch(new Request(url), env)).status).toBe(503);
      objects.delete(TLNET_DISABLED_KEY);
      vi.advanceTimersByTime(60_000);
      expect((await worker.fetch(new Request(url), env)).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
