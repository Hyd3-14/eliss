import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type * as Files from "../src/files";
import type * as Tex from "../src/tex";
import { DEV_URL } from "../playwright.config";
import { fulfillTlnet, TLNET_DIR, TLNET_URL } from "./tlnet";

// 開発サーバーの空ページで tex.ts を直接 import して、Worker・OPFS・取得経路を通しで確かめる。
// 画面からの操作は tex-editor.spec.ts で確かめる。
const PAGE_URL = `${DEV_URL}/tex-e2e-blank`;

const SOURCE = readFileSync(
  new URL("../../tools/retex-node/fixtures/jlreq-minimal.tex", import.meta.url),
  "utf8",
);

test.skip(!existsSync(TLNET_DIR), `TeX Live スナップショットが無い: ${TLNET_DIR}`);

async function openBlankPage(page: Page, isolated: boolean, tlnetStatus = 200) {
  const fetched: string[] = [];
  const headers: Record<string, string> = isolated
    ? {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "credentialless",
      }
    : {};
  await page.route(`${DEV_URL}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().url() === PAGE_URL) {
      return route.fulfill({ contentType: "text/html", body: "<!doctype html>", headers });
    }
    if (pathname.startsWith(TLNET_URL)) {
      fetched.push(pathname.slice(TLNET_URL.length));
      if (tlnetStatus !== 200) return route.fulfill({ status: tlnetStatus });
      return fulfillTlnet(route);
    }
    const response = await route.fetch();
    return route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
  await page.goto(PAGE_URL);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(isolated);
  return fetched;
}

function compile(page: Page, source: string) {
  return page.evaluate(async (main) => {
    const path = "/src/tex.ts";
    const { compileTex } = (await import(path)) as typeof Tex;
    const progress: Tex.TexProgress[] = [];
    const { pdf, ...rest } = await compileTex(
      { "main.tex": main },
      { onProgress: (p) => progress.push(p) },
    );
    return { ...rest, progress, pdfHead: pdf && new TextDecoder().decode(pdf.subarray(0, 5)) };
  }, source);
}

for (const isolated of [true, false]) {
  test(`${isolated ? "SharedArrayBuffer" : "同期 XHR"}で取得して PDF にし、2回目は再取得しない`, async ({
    page,
  }) => {
    const fetched = await openBlankPage(page, isolated);

    const first = await compile(page, SOURCE);
    expect(first).toMatchObject({ pdfHead: "%PDF-", diagnostics: [], hasError: false });
    expect(fetched).toContain("archive/jlreq.tar.xz");
    expect(first.progress).toContainEqual(
      expect.objectContaining({ stage: "download", file: "archive/jlreq.tar.xz" }),
    );
    expect(first.progress.at(-1)!.packages.map((p) => p.name)).toContain("jlreq");
    expect(first.progress).toContainEqual(expect.objectContaining({ stage: "compile" }));
    expect(first.progress.map((p) => p.note)).toContain("building the lualatex format");

    // 再読み込みで Worker のメモリを捨て、OPFS だけから戻ることを確かめる
    fetched.length = 0;
    await page.reload();
    const second = await compile(page, SOURCE);
    expect(second).toMatchObject({ pdfHead: "%PDF-", diagnostics: [], hasError: false });
    expect(fetched).toEqual([]);
    expect(second.progress.map((p) => p.note)).not.toContain("building the lualatex format");

    const broken = await compile(page, SOURCE.replace("\\end{document}", "\\undefinedx\n$&"));
    expect(broken.hasError).toBe(true);
    expect(broken.diagnostics).toContainEqual(
      expect.objectContaining({ severity: "error", path: "main.tex", line: expect.any(Number) }),
    );
  });
}

/** 開発サーバーが返す wasi.js に記録を足し、retex の入口と終了コードを順に集める */
async function recordRuns(page: Page) {
  const runs: string[] = [];
  page.on("console", (message) => {
    const run = /^retex-run (.*)$/.exec(message.text());
    if (run) runs.push(run[1]);
  });
  await page.route(/\/vendor\/retex\/wasi\.js/, async (route) => {
    const response = await route.fetch();
    const body = `${await response.text()}
for (const name of ["start", "resume"]) {
  const original = Wasi.prototype[name];
  Wasi.prototype[name] = function (...args) {
    const code = original.apply(this, args);
    console.log(\`retex-run \${name}:\${code}\`);
    return code;
  };
}`;
    return route.fulfill({ response, body });
  });
  return runs;
}

test("本文の編集はプリアンブルイメージから再開し、プリアンブルの編集は最初から実行する", async ({
  page,
}) => {
  await openBlankPage(page, true);
  const runs = await recordRuns(page);
  const build = async (files: Record<string, string>) => {
    runs.length = 0;
    const result = await page.evaluate(async (input) => {
      const path = "/src/tex.ts";
      const { compileTex } = (await import(path)) as typeof Tex;
      const { pdf, diagnostics } = await compileTex(input);
      // 作成日時と ID は実行のたびに変わるため、比べる前に落とす
      const pdfText = new TextDecoder("latin1")
        .decode(pdf)
        .replace(/\/(CreationDate|ModDate) ?\([^)]*\)/g, "")
        .replace(/\/ID ?\[[^\]]*\]/g, "");
      return { pdfText, diagnostics };
    }, files);
    expect(result.pdfText.slice(0, 5)).toBe("%PDF-");
    return { ...result, runs: [...runs] };
  };
  const edit = (from: string, to: string) => {
    expect(SOURCE).toContain(from);
    return SOURCE.replace(from, to);
  };
  const body = edit("\\end{document}", "本文だけを変えた。\n$&");
  const label = edit("\\end{document}", "\\label{here}\\pageref{here}\n$&");
  const preamble = body.replace("\\begin{document}", "\\pagestyle{empty}\n$&");
  const optional = edit("\\begin{document}", "\\InputIfFileExists{opt.tex}{}{}\n$&");

  expect((await build({ "main.tex": SOURCE })).runs).toEqual(["start:0"]);

  const resumed = await build({ "main.tex": body });
  expect(resumed).toMatchObject({ runs: ["resume:0"], diagnostics: [] });

  const rerun = await build({ "main.tex": label });
  expect(rerun).toMatchObject({ runs: ["resume:76", "resume:0"], diagnostics: [] });

  const stale = await build({ "main.tex": preamble });
  expect(stale).toMatchObject({ runs: ["resume:75", "start:0"], diagnostics: [] });
  expect(stale.pdfText).not.toBe(resumed.pdfText);

  // プリアンブルが探すファイルを後から足したときは、75 を待たずに最初から実行する
  await build({ "main.tex": optional });
  const added = await build({ "main.tex": optional, "opt.tex": "\\undefinedx\n" });
  expect(added.runs).toEqual(["start:1"]);
  expect(added.diagnostics).toContainEqual(expect.objectContaining({ path: "opt.tex" }));

  // イメージを持たない新しい Worker の PDF と一致する
  for (const [source, pdfText] of [
    [body, resumed.pdfText],
    [label, rerun.pdfText],
    [preamble, stale.pdfText],
  ]) {
    await page.reload();
    const fresh = await build({ "main.tex": source });
    expect(fresh.runs[0]).toMatch(/^start:/);
    expect(fresh.pdfText === pdfText).toBe(true);
  }
});

test("パッケージを取得できないときは、理由を診断で返す", async ({ page }) => {
  await openBlankPage(page, true, 503);
  const outcome = await compile(page, SOURCE);
  expect(outcome.hasError).toBe(true);
  expect(outcome.diagnostics.map((d) => d.message).join("\n")).toContain("HTTP 503");
});

test("サブディレクトリの main.tex から相対の \\input と \\includepdf を読み、診断を Files のパスで返す", async ({
  page,
}) => {
  await openBlankPage(page, true);
  const result = await page.evaluate(async () => {
    const texPath = "/src/tex.ts";
    const filesPath = "/src/files.ts";
    const { compileTex } = (await import(texPath)) as typeof Tex;
    const { toDataUrl } = (await import(filesPath)) as typeof Files;
    const doc = (body: string) =>
      `\\documentclass{ltjsarticle}\n\\usepackage{pdfpages}\n\\begin{document}\n${body}\n\\end{document}\n`;
    // \includepdf で読ませる PDF も、ここで組版して用意する
    const source = await compileTex({ "main.tex": doc("cover") });
    const files = {
      "thesis/main.tex": doc(
        "\\includepdf[pages=-]{cover.pdf}\n\\input{chapters/abstract.tex}\n\\input{../shared/x.tex}",
      ),
      "thesis/chapters/abstract.tex": "abstract\n",
      "thesis/cover.pdf": toDataUrl("application/pdf", source.pdf!),
      "shared/x.tex": "shared\n",
    };
    const ok = await compileTex(files, { entry: "thesis/main.tex" });
    const broken = await compileTex(
      { ...files, "thesis/chapters/abstract.tex": "\\undefinedx\n" },
      { entry: "thesis/main.tex" },
    );
    return {
      ok: { hasError: ok.hasError, diagnostics: ok.diagnostics, size: ok.pdf?.length ?? 0 },
      broken: broken.diagnostics,
    };
  });
  expect(result.ok).toMatchObject({ hasError: false, diagnostics: [] });
  expect(result.ok.size).toBeGreaterThan(0);
  expect(result.broken).toContainEqual(
    expect.objectContaining({ severity: "error", path: "thesis/chapters/abstract.tex", line: 1 }),
  );
});
