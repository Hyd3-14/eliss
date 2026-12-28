#!/usr/bin/env node
/**
 * Eliss レビュー CLI。repo 内の `.review/threads/<id>.json`（1スレッド1ファイル）を読み書きする。
 * 仕様は docs/review-format.md を正とする。実行時の依存は持たず、Node の型除去でそのまま動く。
 * 全コマンドが --json 出力に対応する。終了コードは、成功 0、利用者のエラーと preflight の NG が 1、
 * 引数の誤りが 2。
 */
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, type ParseArgsConfig } from "node:util";
import {
  addThread,
  contextOf,
  dashboard,
  exportMarkdown,
  listThreads,
  migrate,
  preflight,
  reanchorAll,
  reanchorTo,
  rebuttalRows,
  replyThread,
  resolveThread,
  reviewDir,
  stats,
  suggestAllAnchors,
  ReviewError,
} from "./project.ts";
import { renderPreflight } from "./preflight.ts";
import {
  CONTEXT_LINES,
  REPORT_FORMATS,
  renderContext,
  renderReport,
  renderStats,
  type ReportFormat,
} from "./reports.ts";
import { KINDS, STATUSES, type ReviewKind, type ReviewStatus } from "./review.ts";

type Options = NonNullable<ParseArgsConfig["options"]>;
type Values = Record<string, string | boolean | undefined>;

class UsageError extends Error {}

interface Command {
  help: string;
  options: Options;
  /** 位置引数の数（"many" は1個以上） */
  positionals?: number | "many";
  run(project: string, values: Values, positionals: string[]): Output;
}

interface Output {
  data: unknown;
  human: string;
  /** 終了コード（既定 0） */
  code?: number;
  /** --json が無くても data を JSON で出す */
  raw?: boolean;
}

const STRING = { type: "string" } as const;
const FLAG = { type: "boolean" } as const;

function str(values: Values, key: string): string | undefined {
  return values[key] as string | undefined;
}

function required(values: Values, key: string): string {
  const value = str(values, key);
  if (value === undefined) throw new UsageError(`--${key} が要る`);
  return value;
}

function int(values: Values, key: string): number | undefined {
  const value = str(values, key);
  if (value === undefined) return undefined;
  if (!/^[-+]?\d+$/.test(value.trim())) throw new UsageError(`--${key} は整数にする: ${value}`);
  return Number(value);
}

function positiveFloat(values: Values, key: string): number | undefined {
  const value = str(values, key);
  if (value === undefined) return undefined;
  const num = value.trim() === "" ? Number.NaN : Number(value);
  if (!(num > 0) || num === Number.POSITIVE_INFINITY)
    throw new UsageError(`正の数で指定する: ${value}`);
  return num;
}

function choice<T extends string>(
  values: Values,
  key: string,
  choices: readonly T[],
): T | undefined {
  const value = str(values, key);
  if (value !== undefined && !(choices as readonly string[]).includes(value)) {
    throw new UsageError(`--${key} は ${choices.join(", ")} のどれかにする: ${value}`);
  }
  return value as T | undefined;
}

const COMMANDS: Record<string, Command> = {
  add: {
    help: "スレッドを作成する（--file と --body、--quote か --label が要る）",
    options: {
      file: STRING,
      quote: STRING,
      label: STRING,
      author: STRING,
      body: STRING,
      prefix: STRING,
      suffix: STRING,
      kind: STRING,
      blocking: FLAG,
    },
    run(project, v) {
      const thread = addThread(project, {
        file: required(v, "file"),
        body: required(v, "body"),
        quote: str(v, "quote"),
        label: str(v, "label"),
        author: str(v, "author"),
        prefix: str(v, "prefix"),
        suffix: str(v, "suffix"),
        kind: choice<ReviewKind>(v, "kind", KINDS),
        blocking: v.blocking === true,
      });
      return {
        data: thread,
        human: `作成した: ${thread.id} (${join(reviewDir(project), `${thread.id}.json`)})`,
      };
    },
  },
  list: {
    help: "スレッドを一覧する（--status、--kind、--blocking で絞る）",
    options: { status: STRING, kind: STRING, blocking: FLAG },
    run(project, v) {
      const threads = listThreads(project, {
        status: choice<ReviewStatus>(v, "status", STATUSES),
        kind: choice<ReviewKind>(v, "kind", KINDS),
        blocking: v.blocking === true ? true : undefined,
      });
      const human =
        threads.map((t) => `${t.id} [${t.status}] ${t.target} : ${t.anchor.exact}`).join("\n") ||
        "スレッドは無い";
      return { data: threads, human };
    },
  },
  context: {
    help: "1スレッドの対応に要る文脈をまとめて出す（context <thread-id> [--lines N]）",
    options: { lines: STRING },
    positionals: 1,
    run(project, v, [threadId]) {
      const pack = contextOf(project, threadId, int(v, "lines") ?? CONTEXT_LINES);
      return { data: pack, human: renderContext(pack) };
    },
  },
  reply: {
    help: "スレッドへ返信する（--thread と --body、任意で --author と --suggestion）",
    options: { thread: STRING, author: STRING, body: STRING, suggestion: STRING },
    run(project, v) {
      const thread = replyThread(project, required(v, "thread"), {
        body: required(v, "body"),
        author: str(v, "author"),
        suggestion: str(v, "suggestion"),
      });
      return { data: thread, human: `返信を追加した: ${thread.id}` };
    },
  },
  resolve: {
    help: "スレッドを解決にする（--thread）",
    options: { thread: STRING },
    run(project, v) {
      const thread = resolveThread(project, required(v, "thread"));
      return { data: thread, human: `解決にした: ${thread.id}` };
    },
  },
  reanchor: {
    help: "原稿の編集後にアンカーを引き直す（孤児は --suggest-candidates で候補、--thread と --candidate か --start/--end で付け直し）",
    options: {
      thread: STRING,
      "suggest-candidates": FLAG,
      candidate: STRING,
      start: STRING,
      end: STRING,
    },
    run(project, v) {
      const threadId = str(v, "thread");
      const candidate = int(v, "candidate");
      const start = int(v, "start");
      const end = int(v, "end");
      const byRange = start !== undefined || end !== undefined;
      const applies = candidate !== undefined || byRange;
      if (v["suggest-candidates"]) {
        if (applies)
          throw new ReviewError(
            "--suggest-candidates は --candidate、--start、--end と併用できない",
          );
        const results = suggestAllAnchors(project, threadId);
        const human =
          results
            .map(
              (r) =>
                `${r.id}: ${r.exact}` +
                (r.candidates
                  .map(
                    (c, i) =>
                      `\n  ${i + 1}. ${c.line}行目 ${c.start}〜${c.end} (類似度 ${c.score}): ${c.text}`,
                  )
                  .join("") || "\n  候補なし"),
            )
            .join("\n") || "孤児のスレッドは無い";
        return { data: results, human };
      }
      if (applies || threadId) {
        if (!(threadId && applies) || (candidate !== undefined && byRange)) {
          throw new ReviewError(
            "付け直しは --thread と、--candidate か --start/--end のどちらかで指定する",
          );
        }
        const thread = reanchorTo(
          project,
          threadId,
          candidate !== undefined ? { candidate } : { start, end },
        );
        return { data: thread, human: `付け直した: ${thread.id} (${thread.position.line}行目)` };
      }
      const results = reanchorAll(project);
      const human =
        results.map((r) => `${r.id}: ${r.result} (${r.position.line}行目)`).join("\n") ||
        "スレッドは無い";
      return { data: results, human };
    },
  },
  migrate: {
    help: "旧版のスレッドを現行の版へ一括で書き換える",
    options: {},
    run(project) {
      const result = migrate(project);
      return { data: result, human: `移行した: ${result.migrated.length} 件` };
    },
  },
  stats: {
    help: "プロジェクトの集計を出す",
    options: {},
    run(project) {
      const result = stats(project);
      return { data: result, human: renderStats(result) };
    },
  },
  export: {
    help: "レビューを読む用の Markdown に書き出す（--out を省くと標準出力）",
    options: { out: STRING },
    run(project, v) {
      const out = str(v, "out");
      const result = exportMarkdown(project, out);
      return {
        data: result,
        human: out ? `生成した: ${out}` : result.markdown.replace(/\n+$/, ""),
      };
    },
  },
  report: {
    help: "基準点以降に解決したコメントの修正対照表を作る（--since <commit|tag> [--format md|typ|tex|json]）",
    options: { since: STRING, format: STRING },
    run(project, v) {
      const since = required(v, "since");
      const format = v.json ? "json" : (choice(v, "format", REPORT_FORMATS) ?? "md");
      const rows = rebuttalRows(project, since);
      if (format === "json") return { data: { since, rows }, human: "", raw: true };
      return {
        data: null,
        human: renderReport(rows, format as ReportFormat, since).replace(/\n$/, ""),
      };
    },
  },
  preflight: {
    help: "提出前検査。NG があれば終了コード 1（--max-pages、--max-size-mb、--forbid-outline、--pdf）",
    options: { "max-pages": STRING, "max-size-mb": STRING, "forbid-outline": FLAG, pdf: STRING },
    run(project, v) {
      const result = preflight(project, {
        maxPages: int(v, "max-pages"),
        maxSizeMb: positiveFloat(v, "max-size-mb"),
        forbidOutline: v["forbid-outline"] === true,
        pdf: str(v, "pdf"),
      });
      return { data: result, human: renderPreflight(result), code: result.ok ? 0 : 1 };
    },
  },
  dashboard: {
    help: "複数プロジェクトの静的 HTML を生成する（--out <file> <project>...）",
    options: { out: STRING },
    positionals: "many",
    run(_project, v, projects) {
      const result = dashboard(projects, required(v, "out"));
      return { data: result, human: `生成した: ${result.out}` };
    },
  },
};

const GLOBAL: Options = { project: STRING, json: FLAG, help: { type: "boolean", short: "h" } };

function usage(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((name) => name.length));
  return [
    "usage: eliss-review [--project <dir>] [--json] <command> [options]",
    "",
    "Eliss レビュー CLI。--project はプロジェクトのルート（既定はカレントディレクトリ）。",
    "",
    "commands:",
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(width)}  ${c.help}`),
  ].join("\n");
}

/** `--lines -1` のように負の数を値に取る書き方を、parseArgs が読める `--lines=-1` にする */
function joinNegativeValues(args: string[], options: Options): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const option = args[i].startsWith("--") ? options[args[i].slice(2)] : undefined;
    if (option?.type === "string" && /^-\d/.test(args[i + 1] ?? "")) {
      out.push(`${args[i]}=${args[++i]}`);
    } else {
      out.push(args[i]);
    }
  }
  return out;
}

/** 引数を解釈して実行し、終了コードを返す。出力先は差し替えられる（テスト用） */
export function main(
  argv: string[],
  io: { stdout: (text: string) => void; stderr: (text: string) => void } = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  },
): number {
  try {
    // 最初の位置引数をサブコマンドとみなし、その前を共通オプションとして読む
    let index = 0;
    while (index < argv.length && argv[index].startsWith("-")) {
      index += argv[index] === "--project" ? 2 : 1;
    }
    const global = parseArgs({ args: argv.slice(0, index), options: GLOBAL, strict: true })
      .values as Values;
    const name = argv[index];
    if (global.help && name === undefined) {
      io.stdout(`${usage()}\n`);
      return 0;
    }
    if (name === undefined) throw new UsageError("サブコマンドが要る");
    const command = COMMANDS[name];
    if (!command) throw new UsageError(`知らないサブコマンド: ${name}`);
    const parsed = parseArgs({
      args: joinNegativeValues(argv.slice(index + 1), command.options),
      options: { ...command.options, json: FLAG, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
      strict: true,
    });
    const values: Values = {
      ...(parsed.values as Values),
      json: global.json === true || parsed.values.json === true,
    };
    if (values.help) {
      io.stdout(`usage: eliss-review ${name}: ${command.help}\n`);
      return 0;
    }
    const expected = command.positionals ?? 0;
    const count = parsed.positionals.length;
    if (expected === "many" ? count === 0 : count !== expected) {
      throw new UsageError(`${name} の位置引数の数が違う: ${count}`);
    }
    const project = str(global, "project") ?? ".";
    const result = command.run(project, values, parsed.positionals);
    io.stdout(
      `${values.json || result.raw ? JSON.stringify(result.data, null, 2) : result.human}\n`,
    );
    return result.code ?? 0;
  } catch (error) {
    if (
      error instanceof UsageError ||
      (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")
    ) {
      io.stderr(
        `usage: eliss-review [--project <dir>] [--json] <command> [options]\nerror: ${(error as Error).message}\n`,
      );
      return 2;
    }
    io.stderr(
      `${error instanceof ReviewError ? error.message : String((error as Error)?.message ?? error)}\n`,
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
