#!/usr/bin/env node
// Node 上の最小のホスト層。retex 本体と WASI 層は公式アーカイブ同梱のものを使い、
// Eliss 側はパッケージ取得と診断レコードの受け取りに絞る（docs/adr/0001-use-bundled-wasi-js.md）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = `usage: node run.mjs --wasm <retex.wasm> --tlnet <tlnet snapshot dir> --tex <main.tex> [--wasi <wasi.js>] [--out <out.pdf>]

--wasi defaults to the wasi.js beside --wasm. --out defaults to <job>.pdf in the current directory.
The basename of --tlnet is the snapshot name given to the module as /tlnet/<name>.
Diagnostic records (JSON lines) go to stdout; a one-line summary goes to stderr.`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === '-h' || key === '--help') return { help: true };
    if (!['--wasm', '--wasi', '--tlnet', '--tex', '--out'].includes(key) || !argv[i + 1]) {
      throw new Error(`unknown or incomplete option: ${key}`);
    }
    opts[key.slice(2)] = argv[++i];
  }
  return opts;
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`${error.message}\n\n${USAGE}`);
  process.exit(2);
}
if (opts.help || !opts.wasm || !opts.tlnet || !opts.tex) {
  console.error(USAGE);
  process.exit(opts.help ? 0 : 2);
}

const wasmPath = resolve(opts.wasm);
const wasiPath = resolve(opts.wasi ?? join(dirname(wasmPath), 'wasi.js'));
const tlnetDir = resolve(opts.tlnet);
const texPath = resolve(opts.tex);
for (const path of [wasmPath, wasiPath, texPath]) {
  if (!existsSync(path)) {
    console.error(`not found: ${path}`);
    process.exit(2);
  }
}
if (!existsSync(join(tlnetDir, 'tlpkg', 'texlive.tlpdb.xz'))) {
  console.error(`not a tlnet snapshot dir (tlpkg/texlive.tlpdb.xz is missing): ${tlnetDir}`);
  process.exit(2);
}

const snapshot = basename(tlnetDir);
const repository = `/tlnet/${snapshot}`;
const job = basename(texPath, '.tex');
const outPath = resolve(opts.out ?? `${job}.pdf`);

const { Exit, FileSystem, Wasi } = await import(pathToFileURL(wasiPath).href);
const module = await WebAssembly.compile(readFileSync(wasmPath));

const fs = new FileSystem();
fs.mkdirs('/cache');
fs.mkdirs('/home');
fs.add(`/${job}.tex`, readFileSync(texPath));

// The module opens files under RETEX_REPOSITORY one at a time; serve each
// from the local tlnet snapshot directory and cache it in the file system.
let tlnetServed = 0;
fs.missing = (path) => {
  if (!path.startsWith(`${repository}/`)) return false;
  const local = join(tlnetDir, path.slice(repository.length + 1));
  if (!existsSync(local)) return false;
  fs.add(path, readFileSync(local));
  tlnetServed++;
  return true;
};

const records = [];
let pending = '';
const stdout = (bytes) => {
  const text = new TextDecoder().decode(bytes, { stream: true });
  process.stdout.write(text);
  pending += text;
  const lines = pending.split('\n');
  pending = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // A line that is not a record (should not happen with json format) is passed through only.
    }
  }
};

const wasi = new Wasi({
  fs,
  args: ['retex', '--color=never', '--message-format=json', `${job}.tex`],
  env: {
    HOME: '/home',
    RETEX_CACHE: '/cache',
    RETEX_REPOSITORY: repository,
    PATH: '/usr/bin:/bin',
  },
  stdout,
  stderr: (bytes) => process.stderr.write(bytes),
});
const imports = wasi.imports();
// Preamble images stay disabled in the first version (docs/adr/0003-defer-preamble-image.md).
imports.retex = { snapshot() {} };

let code = 0;
try {
  code = wasi.start(await WebAssembly.instantiate(module, imports));
} catch (error) {
  if (error instanceof Exit) code = error.code;
  else throw error;
}

const finished = records.filter((record) => record.type === 'finished').at(-1);
const pdf = fs.read(`/${job}.pdf`);
if (pdf) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, pdf);
}
const pdfOk = !!pdf && new TextDecoder().decode(pdf.subarray(0, 5)) === '%PDF-';
const ok = code === 0 && finished?.status === 'ok' && pdfOk;
console.error(
  JSON.stringify({
    hostExit: code,
    finishedStatus: finished?.status ?? null,
    pdfBytes: pdf?.length ?? 0,
    tlnetServed,
    out: outPath,
  }),
);
process.exit(ok ? 0 : 1);
