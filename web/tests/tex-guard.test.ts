import { afterEach, describe, expect, it, vi } from "vitest";
import { createTexCompiler } from "../src/tex";
import { fetchMirror, fetchViaXhr, isSafeMirrorPath, REPOSITORY } from "../src/tex-fetch";
import {
  entryArgument,
  isCacheIntact,
  protectFiles,
  readPdf,
  resetProject,
  snapshotCache,
} from "../src/tex-guard";
import type { FileSystem, Wasi } from "../src/vendor/retex/wasi.js";

afterEach(() => vi.unstubAllGlobals());

const UNSAFE = [
  "archive/%2e%2e/x",
  "archive/a%2Fb.tar.xz",
  "archive\\x",
  "../x",
  "archive/./x",
  "archive/..",
  "archive//x",
  "archive/x?y=1",
  "archive/x#y",
  "archive/x\n",
  "",
].map((rest) => `${REPOSITORY}/${rest}`);

describe("ミラーのパス許可リスト", () => {
  it("tlpkg と archive のファイルだけを通す", () => {
    for (const rest of ["tlpkg/texlive.tlpdb.xz", "archive/kpathsea.x86_64-linux.tar.xz"]) {
      expect(isSafeMirrorPath(`${REPOSITORY}/${rest}`, REPOSITORY)).toBe(true);
    }
    for (const path of [...UNSAFE, "/api/me", `${REPOSITORY}x/a`]) {
      expect(isSafeMirrorPath(path, REPOSITORY), path).toBe(false);
    }
  });

  it("許可しないパスは通信せずに無いファイルとして扱う", async () => {
    const fetch = vi.fn();
    const xhr = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("XMLHttpRequest", xhr);
    for (const path of UNSAFE) {
      expect((await fetchMirror(path)).status).toBe(404);
      expect(fetchViaXhr(path)).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
  });

  it("Cookie を付けず、リダイレクトを受け付けない", async () => {
    const fetch = vi.fn(async () => new Response("x"));
    vi.stubGlobal("fetch", fetch);
    await fetchMirror(`${REPOSITORY}/tlpkg/a`);
    expect(fetch).toHaveBeenCalledWith(`${REPOSITORY}/tlpkg/a`, {
      credentials: "omit",
      redirect: "error",
    });
  });

  it.each(["https://evil.example/tlnet/a", `${globalThis.location.origin}/api/me`])(
    "同期 XHR が %s に着いた応答は捨てる",
    (responseURL) => {
      vi.stubGlobal(
        "XMLHttpRequest",
        class {
          status = 200;
          responseURL = responseURL;
          response = new ArrayBuffer(1);
          open() {}
          send() {}
        },
      );
      expect(fetchViaXhr(`${REPOSITORY}/tlpkg/a`)).toBeNull();
    },
  );
});

/** wasi.js は build 時に取得するため、ガードが使う分だけを持つ代わり */
function fakeHost(entries: Record<string, string>) {
  const tree = new Map(
    Object.entries(entries).map(([path, text]) => {
      const data = new TextEncoder().encode(text);
      return [path, { size: data.length, mtime: 0n, bytes: () => data }];
    }),
  );
  const host = {
    tree,
    lookup: (path: string) => tree.get(path),
    read: (path: string) => tree.get(path)?.bytes(),
    *files(dir: string) {
      for (const entry of tree) if (entry[0].startsWith(`${dir}/`)) yield entry;
    },
    remove: vi.fn(),
    mkdirs: vi.fn(),
  };
  return host as typeof host & FileSystem;
}

describe("コンパイルの境界", () => {
  it("プロジェクトを切り替えると作業フォルダと HOME を作り直す", () => {
    const host = fakeHost({});
    resetProject(host);
    expect(host.remove.mock.calls).toEqual([["/work"], ["/home"]]);
    expect(host.mkdirs).toHaveBeenCalledWith("/home");
  });

  it("compileTex は projectId を Worker へ渡す", async () => {
    const worker = {
      onmessage: null as ((event: unknown) => void) | null,
      postMessage: vi.fn(() => worker.onmessage?.({ data: { kind: "result" } })),
    };
    await createTexCompiler(() => worker as unknown as Worker)({}, { projectId: "p1" });
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1" }));
  });

  it("ファイル名は ./ 付きで渡し、区切りや .. を含む名前は拒否する", () => {
    expect(entryArgument("thesis/-shell-escape.tex")).toBe("./-shell-escape.tex");
    for (const entry of ["", "a/", "a\\b.tex", ".."]) {
      expect(() => entryArgument(entry), entry).toThrow();
    }
  });

  it("作業フォルダ直下の PDF だけを出力として受け取る", () => {
    const host = fakeHost({ "/work/main.pdf": "%PDF-1.7", "/work/fake.pdf": "<html>" });
    expect(readPdf(host, "/work", "main.pdf")).toHaveLength(8);
    expect(readPdf(host, "/work", "./main.pdf")).toHaveLength(8);
    expect(readPdf(host, "/work", "none.pdf")).toBeUndefined();
    for (const output of ["../cache/a.pdf", "/cache/a.pdf", "a\\b.pdf", "fake.pdf"]) {
      expect(() => readPdf(host, "/work", output), output).toThrow();
    }
  });

  it("既存のキャッシュは書き換え・削除・改名を拒否し、新規と索引は通す", () => {
    const fmt = "/cache/texlive-2026/lualatex.fmt";
    const index = "/cache/texlive/2026/texmf-dist/ls-R";
    const host = fakeHost({ [fmt]: "fmt", [index]: "ls", "/cache/new": "" });
    host.tree.delete("/cache/new");
    const kept = snapshotCache(host);
    host.tree.set("/cache/new", { size: 0, mtime: 0n, bytes: () => new Uint8Array() });

    let path = "";
    const call = vi.fn(() => 0);
    const wasi = {
      fds: new Map([
        [3, { path: "" }],
        [4, { node: host.lookup(fmt) }],
      ]),
      string: (ptr: number) => (ptr === 1 ? "/cache" : path),
    } as unknown as Wasi;
    const names = ["path_open", "fd_write", "fd_filestat_set_size", "path_unlink_file"];
    const onDenied = vi.fn();
    const imports = protectFiles(
      {
        wasi_snapshot_preview1: Object.fromEntries([...names, "path_rename"].map((n) => [n, call])),
      },
      wasi,
      host,
      kept,
      onDenied,
    ).wasi_snapshot_preview1 as Record<string, (...args: unknown[]) => number>;
    const open = (target: string, oflags: number, rights: bigint) => {
      path = target;
      return imports.path_open(3, 0, 0, 0, oflags, rights);
    };

    expect(open(fmt, 0, 2n)).toBe(0);
    expect(onDenied).not.toHaveBeenCalled();
    expect(open(fmt, 1, 0n)).toBe(2);
    // Worker はこの通知と失敗が重なったらキャッシュを捨てる
    expect(onDenied).toHaveBeenCalledOnce();
    expect(open(fmt, 8, 0n)).toBe(2);
    expect(open(fmt, 0, 64n)).toBe(2);
    expect(open("/cache/new", 9, 64n)).toBe(0);
    expect(open(index, 9, 64n)).toBe(0);
    expect(imports.fd_write(4)).toBe(2);
    expect(imports.fd_filestat_set_size(4)).toBe(2);
    path = fmt;
    expect(imports.path_unlink_file(3, 0, 0)).toBe(2);
    // ptr が 1 の引数は親フォルダ
    expect(imports.path_rename(3, 1, 0, 3, 0, 0)).toBe(2);
    path = "/cache/new";
    expect(imports.path_rename(3, 0, 0, 3, 0, 0)).toBe(0);

    expect(isCacheIntact(host, kept)).toBe(true);
    host.tree.delete(fmt);
    expect(isCacheIntact(host, kept)).toBe(false);
  });
});
