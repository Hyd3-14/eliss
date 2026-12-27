import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  MIGRATIONS,
  addThread,
  contextOf,
  findThread,
  loadThreads,
  listThreads,
  rebuttalRows,
  replyThread,
  resolveAuthor,
  resolveThread,
  reviewDir,
} from "../src/project.ts";
import type { ReviewThread } from "../src/review.ts";
import { KINDS } from "../src/review.ts";
import { PAPER, cli, git, json, project, run, tempDir, write } from "./helpers.ts";

const SCHEMA = JSON.parse(
  readFileSync(new URL("../../../schema/review.schema.json", import.meta.url), "utf8"),
) as Record<string, any>;

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n" +
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n" +
    "trailer\n<< /Root 1 0 R >>\n%%EOF\n",
  "latin1",
);

/** jsonschema を使わず、スキーマの要点だけを手書きで検証する */
function schemaErrors(thread: Record<string, any>): string[] {
  const errors: string[] = [];
  for (const key of SCHEMA.required) if (!(key in thread)) errors.push(`必須項目が無い: ${key}`);
  if (thread.version !== 1) errors.push("version が 1 でない");
  if (!SCHEMA.properties.status.enum.includes(thread.status)) errors.push("status が enum の外");
  for (const key of SCHEMA.properties.anchor.required) {
    if (!(key in (thread.anchor ?? {}))) errors.push(`anchor の必須項目が無い: ${key}`);
  }
  if (thread.anchor?.type !== "TextQuoteSelector") errors.push("anchor.type が違う");
  if (!thread.comments?.length) errors.push("comments が空");
  return errors;
}

function add(
  dir: string,
  quote: string | null = "対象の文章はここにある。",
  extra: Record<string, unknown> = {},
) {
  return addThread(dir, {
    file: "main.typ",
    body: "この文の根拠を示してください",
    author: "reviewer",
    ...(quote === null ? {} : { quote }),
    ...extra,
  });
}

function writeRaw(dir: string, thread: Record<string, unknown>): void {
  write(dir, join(".review", "threads", `${thread.id}.json`), JSON.stringify(thread));
}

function reanchor(dir: string): ReviewThread {
  json(dir, "reanchor");
  return loadThreads(dir)[0];
}

describe("add と スキーマ", () => {
  it("add はスキーマどおりのスレッドを .review/threads/ に作る", () => {
    const dir = project();
    const thread = json(
      dir,
      "add",
      "--file",
      "main.typ",
      "--quote",
      "対象の文章はここにある。",
      "--author",
      "reviewer",
      "--body",
      "根拠は？",
    );
    expect(schemaErrors(thread)).toEqual([]);
    expect(thread).toMatchObject({
      status: "open",
      anchor: { exact: "対象の文章はここにある。" },
      position: { line: 5 },
    });
    expect(existsSync(join(reviewDir(dir), `${thread.id}.json`))).toBe(true);
    expect(
      cli(
        dir,
        "add",
        "--file",
        "main.typ",
        "--quote",
        "まとめの文章。",
        "--author",
        "a",
        "--body",
        "b",
      ).stdout,
    ).toMatch(/^作成した: thr-[0-9a-f]{12} \(.*\.review\/threads\/thr-[0-9a-f]{12}\.json\)\n$/);
  });

  it("引用文が見つからない・一意でないときは終了コード 1 で理由を出す", () => {
    const dir = project("同じ文。\n同じ文。\n");
    const result = cli(
      dir,
      "add",
      "--file",
      "main.typ",
      "--quote",
      "同じ文。",
      "--author",
      "a",
      "--body",
      "b",
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("引用文が対象ファイル内で一意に見つからない");
  });

  it("必須の引数が無い、知らない値は終了コード 2", () => {
    const dir = project();
    expect(cli(dir, "add", "--file", "main.typ").code).toBe(2);
    expect(cli(dir, "list", "--status", "done").code).toBe(2);
    expect(cli(dir, "nope").code).toBe(2);
    expect(cli(dir).code).toBe(2);
  });

  it("スキーマの kind の列挙は実装と同じ", () => {
    expect(SCHEMA.properties.kind.enum).toEqual(KINDS);
    expect(SCHEMA.properties.blocking.type).toBe("boolean");
    expect(() => add(project(), "まとめの文章。", { kind: "nit" })).toThrow(/kind は/);
  });
});

describe("list（種別とブロッカーの絞り込み）", () => {
  it("kind・blocking の有無で絞り、無いスレッドにはフィールドを書かない", () => {
    const dir = project();
    const a = (quote: string, ...extra: string[]) =>
      json(
        dir,
        "add",
        "--file",
        "main.typ",
        "--quote",
        quote,
        "--author",
        "a",
        "--body",
        "b",
        ...extra,
      );
    const typo = a("対象の文章はここにある。", "--kind", "typo");
    const logic = a("次の行は別の内容である。", "--kind", "logic", "--blocking");
    const legacy = a("まとめの文章。");
    expect(legacy).not.toHaveProperty("kind");
    expect(legacy).not.toHaveProperty("blocking");
    const ids = (...argv: string[]) =>
      new Set(json<ReviewThread[]>(dir, "list", ...argv).map((t) => t.id));
    expect(ids("--status", "open", "--kind", "typo")).toEqual(new Set([typo.id]));
    expect(ids("--blocking")).toEqual(new Set([logic.id]));
    expect(ids()).toEqual(new Set([typo.id, logic.id, legacy.id]));
    expect(new Set(listThreads(dir, { blocking: false }).map((t) => t.id))).toEqual(
      new Set([typo.id, legacy.id]),
    );
    expect(cli(dir, "list").stdout).toContain(
      `${typo.id} [open] main.typ : 対象の文章はここにある。`,
    );
    expect(cli(project(), "list").stdout).toBe("スレッドは無い\n");
  });
});

describe("reanchor（原稿の編集への追従）", () => {
  it("行が増えても引用文で追従する", () => {
    const dir = project();
    add(dir);
    const edited = PAPER.replace("== 序論\n", "== 序論\n\n挿入した行。\nもう一行挿入した。\n");
    write(dir, "main.typ", edited);
    const updated = reanchor(dir);
    expect(updated.status).toBe("open");
    expect(updated.position.line).toBeGreaterThan(5);
    expect(edited.slice(updated.position.start, updated.position.end)).toBe(
      "対象の文章はここにある。",
    );
  });

  it("引用文が消えれば孤児になる", () => {
    const dir = project();
    add(dir);
    write(dir, "main.typ", PAPER.replace("対象の文章はここにある。", "書き換えた文章。"));
    expect(reanchor(dir).status).toBe("orphaned");
  });

  it("重複する引用文は文脈と前回の位置で追従する", () => {
    const dir = project("同じ文。\n前の文脈がある同じ文。\n");
    expect(add(dir, "同じ文。", { prefix: "前の文脈がある" }).position.line).toBe(2);
    const text = `先頭に挿入した。\n${readFileSync(join(dir, "main.typ"), "utf8")}`;
    write(dir, "main.typ", text);
    const updated = reanchor(dir);
    expect(updated.status).toBe("open");
    expect(text.slice(updated.position.start)).toMatch(/^同じ文。/);

    const repeated = project("重複\n間\n重複\n");
    expect(add(repeated, "重複", { prefix: "間\n" }).position.line).toBe(3);
    write(repeated, "main.typ", "挿入\n重複\n間\n重複\n");
    expect(reanchor(repeated).position.line).toBe(4);
  });

  it("人が読む形式では、スレッドごとの結果を出す", () => {
    const dir = project();
    const thread = add(dir);
    expect(cli(dir, "reanchor").stdout).toBe(`${thread.id}: anchored (5行目)\n`);
  });
});

describe("Typst のラベルアンカー", () => {
  const TABLE = "表の説明。\n#figure(table([a]), caption: [結果]) <tab:results>\n\n結果の文。\n";

  it("ラベルを保存し、位置はラベル、引用文は引用文のままにする", () => {
    const dir = project(TABLE);
    const thread = add(dir, "結果の文。", { label: "tab:results" });
    expect(thread.anchor).toMatchObject({ label: "tab:results", exact: "結果の文。" });
    expect(schemaErrors(thread)).toEqual([]);
    expect(TABLE.slice(thread.position.start)).toMatch(/^<tab:results>/);
    expect(add(dir, null, { label: "tab:results" }).anchor.exact).toBe("<tab:results>");
  });

  it("引用文が書き換わってもラベルで追従し、ラベルが消えれば引用文へ戻る", () => {
    const dir = project(TABLE);
    add(dir, "結果の文。", { label: "tab:results" });
    const moved = TABLE.replace("結果の文。", "書き換えた文。");
    write(dir, "main.typ", moved);
    expect(moved.slice(reanchor(dir).position.start)).toMatch(/^<tab:results>/);
    const unlabeled = TABLE.replace(" <tab:results>", "");
    write(dir, "main.typ", unlabeled);
    expect(unlabeled.slice(reanchor(dir).position.start)).toMatch(/^結果の文。/);
    write(dir, "main.typ", "何も無い。\n");
    expect(reanchor(dir).status).toBe("orphaned");
  });

  it("重複する引用文でも、ラベルがあれば作成と追従ができる", () => {
    const text = "[a]\n[a]\n#figure(table([a]), caption: [結果]) <tab:results>\n[a]\n";
    const dir = project(text);
    expect(() => add(dir, "[a]")).toThrow(/一意に見つからない/);
    const thread = add(dir, "[a]", { label: "tab:results" });
    expect(text.slice(thread.position.start)).toMatch(/^<tab:results>/);
    write(dir, "main.typ", `先頭に挿入。\n${text}`);
    const updated = reanchor(dir);
    expect(updated.status).toBe("open");
    expect(`先頭に挿入。\n${text}`.slice(updated.position.start)).toMatch(/^<tab:results>/);
  });

  it("末尾改行入りのラベルと、無いラベルは拒否する", () => {
    const dir = project(TABLE);
    expect(() => add(dir, "結果の文。", { label: "tab:results\n" })).toThrow(/ラベル名/);
    expect(() => add(dir, "結果の文。", { label: "tab:missing" })).toThrow(
      /ラベルが対象ファイル内/,
    );
  });
});

describe("version と未知フィールド", () => {
  it("知らない version（整数でない値を含む）は拒否する", () => {
    for (const version of [2, true]) {
      const dir = project();
      writeRaw(dir, { ...add(dir), version });
      expect(() => loadThreads(dir)).toThrow(/知らない version/);
      expect(cli(dir, "list").code).toBe(1);
    }
  });

  it("未知フィールドは書き戻しでも消えない", () => {
    const dir = project();
    const thread = add(dir) as Record<string, any>;
    writeRaw(dir, {
      ...thread,
      x_tool: { score: 0.9 },
      anchor: { ...thread.anchor, x_hint: "keep" },
      comments: [{ ...thread.comments[0], x_note: "keep" }],
    });
    json(dir, "resolve", "--thread", thread.id);
    const saved = loadThreads(dir)[0] as Record<string, any>;
    expect(saved).toMatchObject({
      x_tool: { score: 0.9 },
      status: "resolved",
      anchor: { x_hint: "keep" },
    });
    expect(saved.comments[0].x_note).toBe("keep");
    expect(SCHEMA).not.toHaveProperty("additionalProperties");
  });

  it("migrate は現行版なら何もせず、新しい版や上がらない移行手順は拒否する", () => {
    const dir = project();
    const thread = add(dir);
    const file = join(reviewDir(dir), `${thread.id}.json`);
    const before = readFileSync(file, "utf8");
    expect(json(dir, "migrate")).toEqual({ version: 1, migrated: [] });
    expect(readFileSync(file, "utf8")).toBe(before);

    writeRaw(dir, { ...thread, version: 2 });
    expect(cli(dir, "migrate").code).toBe(1);

    writeRaw(dir, { ...thread, version: 0 });
    MIGRATIONS[0] = (t) => t;
    try {
      expect(cli(dir, "migrate").stderr).toContain("移行手順が version を上げない");
    } finally {
      delete MIGRATIONS[0];
    }
  });

  it("migrate は登録した手順で旧版を書き換え、1件でも移行できなければ何も書かない", () => {
    const dir = project();
    const old = add(dir);
    const newer = add(dir, "まとめの文章。");
    writeRaw(dir, { ...old, version: 0 });
    writeRaw(dir, { ...newer, version: 2 });
    MIGRATIONS[0] = (t) => ({ ...t, version: 1 });
    try {
      expect(cli(dir, "migrate").code).toBe(1);
      expect(JSON.parse(readFileSync(join(reviewDir(dir), `${old.id}.json`), "utf8")).version).toBe(
        0,
      );
      writeRaw(dir, newer);
      expect(json(dir, "migrate")).toEqual({ version: 1, migrated: [old.id] });
    } finally {
      delete MIGRATIONS[0];
    }
    expect(loadThreads(dir).map((t) => t.version)).toEqual([1, 1]);
  });
});

describe("author と Git の identity", () => {
  function withEmail(dir: string, email: string, authors?: unknown): void {
    git(dir, "init", "-q");
    git(dir, "config", "user.email", email);
    if (authors !== undefined) {
      write(
        dir,
        join(".review", "authors.json"),
        typeof authors === "string" ? authors : JSON.stringify(authors),
      );
    }
  }

  it("--author があればそれを、無ければ git のメールを authors.json で引く（大文字小文字は区別しない）", () => {
    const dir = project();
    withEmail(dir, "alice@example.com", {
      alice: { name: "山田 太郎", emails: ["Alice@Example.com"] },
    });
    expect(resolveAuthor(dir, "bob")).toBe("bob");
    expect(resolveAuthor(dir)).toBe("alice");
    expect(add(dir, "対象の文章はここにある。", { author: undefined }).comments[0].author).toBe(
      "alice",
    );
  });

  it("未登録のメール、authors.json が無い・形が不正、メールが複数の ID に対応するときはエラー", () => {
    const cases: unknown[] = [
      { alice: { emails: ["other@example.com"] } },
      undefined,
      "{壊れた",
      "[]",
      '{"a": "x"}',
      { a: { emails: ["alice@example.com"] }, b: { emails: ["alice@example.com"] } },
    ];
    for (const authors of cases) {
      const dir = project();
      withEmail(dir, "alice@example.com", authors);
      expect(() => resolveAuthor(dir)).toThrow();
    }
  });
});

describe("context（文脈パック）", () => {
  it("コメント、引き直した位置の抜粋、同じファイルの他の未対応スレッドをまとめる", () => {
    const dir = project();
    const first = add(dir);
    replyThread(dir, first.id, { body: "追記します", author: "author" });
    const other = add(dir, "まとめの文章。", { body: "結論が\n弱い" });
    const done = add(dir, "次の行は別の内容である。");
    resolveThread(dir, done.id);
    write(dir, "main.typ", `挿入\n${PAPER}`);

    const pack = json(dir, "context", first.id, "--lines", "1");
    expect(pack.thread.comments.map((c: { body: string }) => c.body)).toEqual([
      "この文の根拠を示してください",
      "追記します",
    ]);
    expect(pack.thread.position.line).toBe(5);
    expect(pack.current_position.line).toBe(6);
    expect([pack.excerpt.start_line, pack.excerpt.end_line]).toEqual([5, 7]);
    expect(pack.excerpt.text).toBe("\n対象の文章はここにある。\n次の行は別の内容である。");
    expect(pack.excerpt.lines[1]).toEqual({ line: 6, text: "対象の文章はここにある。" });
    expect(pack.other_open_threads.map((o: any) => [o.id, o.line, o.summary])).toEqual([
      [other.id, 11, "結論が 弱い"],
    ]);
    expect(cli(dir, "context", first.id).stdout).toContain("## 同じファイルの他の未対応スレッド");
  });

  it("引き直せなければ current_position を null にする", () => {
    const dir = project();
    const thread = add(dir);
    write(dir, "main.typ", "書き換えた。\n");
    const pack = json(dir, "context", thread.id);
    expect(pack.current_position).toBeNull();
    expect(pack.excerpt.text).toBe("書き換えた。");
  });

  it("無いスレッド、負の行数、無い対象ファイルはエラー", () => {
    const dir = project();
    const thread = add(dir);
    expect(cli(dir, "context", "thr-000000000000").code).toBe(1);
    expect(cli(dir, "context", thread.id, "--lines", "-1").code).toBe(1);
    unlinkSync(join(dir, "main.typ"));
    expect(cli(dir, "context", thread.id).stderr).toContain("対象ファイルが見つからない");
  });
});

describe("プロジェクトルートの外は扱わない", () => {
  function outside() {
    const dir = tempDir();
    const secret = join(dir, "secret.typ");
    writeFileSync(secret, "対象の文章はここにある。\n");
    return { dir, secret };
  }

  it("`..`、絶対パス、ルート外への symlink は拒否する", () => {
    const dir = project();
    const { secret } = outside();
    symlinkSync(secret, join(dir, "link.typ"));
    for (const file of [join("..", secret.split("/").slice(-2).join("/")), secret, "link.typ"]) {
      expect(() =>
        addThread(dir, { file, body: "本文", quote: "対象の文章", author: "a" }),
      ).toThrow(/プロジェクトルートの外/);
    }
  });

  it("書き換えられたスレッドでも、ルート外を読み書きしない", () => {
    const dir = project();
    const { secret } = outside();
    const thread = add(dir);
    const file = join(reviewDir(dir), `${thread.id}.json`);
    writeFileSync(file, JSON.stringify({ ...thread, target: secret }));
    expect(() => contextOf(dir, thread.id)).toThrow(/プロジェクトルートの外/);
    writeFileSync(file, JSON.stringify({ ...thread, id: "../../escaped" }));
    expect(() => resolveThread(dir, "../../escaped")).toThrow(/スレッド ID が不正/);
    expect(existsSync(join(dir, "escaped.json"))).toBe(false);
  });

  it(".review が symlink でルート外を指していれば拒否する", () => {
    const dir = project();
    const { dir: elsewhere } = outside();
    symlinkSync(elsewhere, join(dir, ".review"), "dir");
    expect(() => add(dir, "まとめの文章。")).toThrow(/プロジェクトルートの外/);
    expect(existsSync(join(elsewhere, "threads"))).toBe(false);
  });
});

describe("reply / resolve と修正案", () => {
  it("修正案を保存し、context と export に出す。既存のコメントは変えない", () => {
    const dir = project();
    const id = add(dir).id;
    const data = json(
      dir,
      "reply",
      "--thread",
      id,
      "--author",
      "a",
      "--body",
      "案",
      "--suggestion",
      "直した文。",
    );
    expect(data.comments[0]).not.toHaveProperty("suggestion");
    expect(data.comments[1].suggestion).toBe("直した文。");
    expect(data).toEqual(findThread(dir, id));
    expect(schemaErrors(data)).toEqual([]);
    expect(SCHEMA.properties.comments.items.properties.suggestion.type).toBe("string");
    expect(cli(dir, "context", id).stdout).toContain("修正案: 直した文。");
    expect(cli(dir, "export").stdout).toContain("修正案:\n\n直した文。");
  });

  it("空の修正案は削除の提案。解決済みへの返信は open に戻す", () => {
    const dir = project();
    const id = add(dir).id;
    expect(cli(dir, "resolve", "--thread", id).stdout).toBe(`解決にした: ${id}\n`);
    expect(
      cli(dir, "reply", "--thread", id, "--author", "a", "--body", "削除", "--suggestion", "")
        .stdout,
    ).toBe(`返信を追加した: ${id}\n`);
    const thread = findThread(dir, id);
    expect(thread.comments[1].suggestion).toBe("");
    expect(thread.status).toBe("open");
    expect(cli(dir, "export").stdout).toContain("修正案: 削除");
  });
});

describe("reanchor の候補提示と付け直し", () => {
  const QUOTE = "対象の文章はここにある。";
  const REWRITTEN = "対象の文章はそこに在る。";

  function orphan(): { dir: string; id: string } {
    const dir = project();
    const thread = add(dir, QUOTE);
    replyThread(dir, thread.id, { body: "案", author: "a", suggestion: "新しい文。" });
    write(dir, "main.typ", PAPER.replace(QUOTE, REWRITTEN));
    return { dir, id: thread.id };
  }

  it("--suggest-candidates は書き換えずに候補を出す（--json はサブコマンドの後でもよい）", () => {
    const { dir, id } = orphan();
    const before = findThread(dir, id);
    const [result] = json(dir, "reanchor", "--suggest-candidates");
    expect(result.candidates[0].text).toBe(REWRITTEN);
    expect(result.candidates.length).toBeLessThanOrEqual(3);
    expect(findThread(dir, id)).toEqual(before);
    const after = cli(dir, "reanchor", "--suggest-candidates", "--json");
    expect(JSON.parse(after.stdout)).toEqual([result]);
    expect(cli(dir, "reanchor", "--suggest-candidates").stdout).toContain(`1. 5行目 `);
  });

  it("候補の番号で付け直すと open に戻り、古い修正案には元の引用文を記録する", () => {
    const { dir, id } = orphan();
    const thread = json(dir, "reanchor", "--thread", id, "--candidate", "1");
    expect(thread).toMatchObject({ status: "open", anchor: { exact: REWRITTEN } });
    expect(thread.comments[1].suggestion_for).toBe(QUOTE);
    expect(schemaErrors(thread)).toEqual([]);
  });

  it("範囲で付け直せる。無い候補・空の範囲・指定不足・孤児でないスレッドは拒否する", () => {
    const { dir, id } = orphan();
    for (const argv of [
      ["--candidate", "9"],
      ["--start", "5", "--end", "5"],
      ["--start", "5"],
      [],
    ]) {
      expect(cli(dir, "reanchor", "--thread", id, ...argv).code).toBe(1);
    }
    expect(cli(dir, "reanchor", "--suggest-candidates", "--candidate", "1").code).toBe(1);
    const thread = json(dir, "reanchor", "--thread", id, "--start", "0", "--end", "4");
    expect(thread.anchor.exact).toBe(PAPER.slice(0, 4));
    expect(cli(dir, "reanchor", "--thread", id, "--candidate", "1").stderr).toContain(
      "孤児でないスレッドは付け直せない",
    );
  });
});

describe("stats と dashboard", () => {
  it("件数・著者別コメント数・最古の未対応の経過日数を数える", () => {
    const dir = project();
    const first = add(dir);
    add(dir, "まとめの文章。", { author: "author", body: "了解しました" });
    json(dir, "resolve", "--thread", first.id);
    const stats = json(dir, "stats");
    expect(stats).toMatchObject({
      project: dir,
      threads: 2,
      open: 1,
      resolved: 1,
      orphaned: 0,
      comments: 2,
    });
    expect(stats.by_author).toEqual({ reviewer: 1, author: 1 });
    expect(stats.oldest_waiting_days).not.toBeNull();
    expect(cli(dir, "stats").stdout).toContain("スレッド: 2（未対応 1 / 解決 1 / 孤児 0）");
  });

  it("dashboard は複数プロジェクトの表を静的 HTML に書く", () => {
    const dir = project();
    add(dir);
    const out = join(dir, "dashboard.html");
    const result = json(tempDir(), "dashboard", "--out", out, dir);
    expect(result.projects[0].open).toBe(1);
    const page = readFileSync(out, "utf8");
    expect(page).toContain("<table");
    expect(page).toContain("未対応");
    expect(cli(dir, "dashboard", "--out", out).code).toBe(2);
  });
});

describe("export（Markdown 書き出し）", () => {
  function three() {
    const dir = project();
    write(dir, "appendix.typ", "付録の文章。\n");
    const a = (file: string, quote: string, author: string, body: string) =>
      json(dir, "add", "--file", file, "--quote", quote, "--author", author, "--body", body);
    a("main.typ", "まとめの文章。", "alice", "結論が弱いです");
    const first = a("main.typ", "対象の文章はここにある。", "bob", "根拠を示してください");
    a("appendix.typ", "付録の文章。", "alice", "表を足してください");
    cli(dir, "reply", "--thread", first.id, "--author", "carol", "--body", "追記しました");
    cli(dir, "resolve", "--thread", first.id);
    return { dir, first };
  }

  it("全スレッドをファイルごと・本文の順に並べ、状態と日時を出す", () => {
    const { dir, first } = three();
    const text = cli(dir, "export").stdout;
    const order = [
      "## appendix.typ",
      "> 付録の文章。",
      "表を足してください",
      "## main.typ",
      "> 対象の文章はここにある。",
      "根拠を示してください",
      "追記しました",
      "> まとめの文章。",
      "結論が弱いです",
    ];
    const positions = order.map((part) => text.indexOf(part));
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    expect(text).toContain(
      `**bob** — ${first.comments[0].created_at.replace("T", " ").replace("Z", " UTC")}`,
    );
    const headings = text.split("\n").filter((l) => l.startsWith("### "));
    expect(headings.map((h) => h.includes("未対応"))).toEqual([true, false, true]);
    expect(headings[1]).toContain("解決済み");
  });

  it("空なら空と書き、--out ならファイルへ書く", () => {
    const dir = project();
    expect(cli(dir, "export").stdout).toContain("コメントはありません");
    const out = join(dir, "REVIEW.md");
    expect(json(dir, "export", "--out", out).out).toBe(out);
    expect(readFileSync(out, "utf8")).toContain("コメントはありません");
  });
});

describe("report（修正対照表）", () => {
  function repo() {
    const dir = project();
    git(dir, "init", "-q");
    return dir;
  }

  function commit(dir: string, tag: string) {
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", tag);
    git(dir, "tag", tag);
  }

  it("基準点より後に解決したスレッドを、節と差分付きで md / typ / tex / json に出す", () => {
    const dir = repo();
    const sensei = { body: "根拠を示す | 必要", author: "sensei" };
    const old = add(dir, "次の行は別の内容である。", sensei);
    resolveThread(dir, old.id);
    const fixed = add(dir, "対象の文章はここにある。", sensei);
    add(dir, "まとめの文章。", sensei);
    commit(dir, "v1");
    write(dir, "main.typ", PAPER.replace("対象の文章はここにある。", "根拠は表1にある。"));
    replyThread(dir, fixed.id, { body: "根拠を追記した", author: "student" });
    resolveThread(dir, fixed.id);

    const rows = JSON.parse(cli(dir, "report", "--since", "v1", "--format", "json").stdout).rows;
    expect(rows.map((r: { id: string }) => r.id)).toEqual([fixed.id]);
    expect(rows[0].section).toBe("序論");
    expect(rows[0].changes).toEqual(["- 対象の文章はここにある。", "+ 根拠は表1にある。"]);
    expect(json(dir, "report", "--since", "v1").rows).toEqual(rows);
    const md = cli(dir, "report", "--since", "v1").stdout;
    expect(md).toContain("| 指摘内容 | 対応・修正内容 | 対象ファイル・節 |");
    expect(md).toContain("根拠を示す \\| 必要");
    expect(md).toContain("根拠を追記した");
    expect(cli(dir, "report", "--since", "v1", "--format", "typ").stdout).toContain(
      '#"根拠を追記した"',
    );
    expect(cli(dir, "report", "--since", "v1", "--format", "tex").stdout).toContain(
      "\\begin{longtable}",
    );
  });

  it("開き直して解決し直したスレッドも含め、知らない基準点は拒否する", () => {
    const dir = repo();
    const thread = add(dir, "まとめの文章。", { author: "sensei" });
    resolveThread(dir, thread.id);
    commit(dir, "v1");
    replyThread(dir, thread.id, { body: "まだ弱い", author: "sensei" });
    resolveThread(dir, thread.id);
    expect(rebuttalRows(dir, "v1").map((r) => r.id)).toEqual([thread.id]);
    expect(() => rebuttalRows(dir, "--output=x")).toThrow(/基準点/);
  });
});

describe("preflight（提出前検査）", () => {
  const checks = (dir: string, ...args: string[]) => {
    const { code, stdout } = cli(dir, "preflight", "--json", ...args);
    return {
      code,
      checks: Object.fromEntries(JSON.parse(stdout).checks.map((c: any) => [c.id, c])) as Record<
        string,
        any
      >,
    };
  };

  it("問題の無いプロジェクトは終了コード 0", () => {
    expect(cli(project(), "preflight").code).toBe(0);
    expect(cli(project(), "preflight").stdout).toContain(
      "OK 未対応コメント: 0件（ブロッカー 0件）",
    );
  });

  it("未対応・孤児・未解決参照があれば終了コード 1", () => {
    const dir = project();
    add(dir, "まとめの文章。", { blocking: true });
    add(dir);
    write(
      dir,
      "main.typ",
      `${PAPER.replace("対象の文章はここにある。", "詳細は@tab:none を参照。mail@example.com と `@raw` は除く。")}\n== 表 <tab:ok>\n\n@tab:ok. と @smith を参照。// @comment\n`,
    );
    write(dir, "refs.bib", "@article{smith, title={x}}");
    const { code, checks: c } = checks(dir);
    expect(code).toBe(1);
    expect(c.open.detail).toBe("1件（ブロッカー 1件）");
    expect(c.orphaned.detail).toBe("1件");
    expect(c.references.items).toEqual(["main.typ:5 @tab:none"]);
  });

  it("圧縮されたオブジェクトも含めてページ数を数え、PDF が無ければ NG", () => {
    const dir = project();
    const body = deflateSync(Buffer.from("<< /Type /Pages >> << /Type /Page >> << /Type/Page >>"));
    write(
      dir,
      "main.pdf",
      Buffer.concat([
        Buffer.from("%PDF-1.7\n1 0 obj\nstream\n"),
        body,
        Buffer.from("\nendstream\n"),
      ]),
    );
    expect(cli(dir, "preflight", "--max-pages", "2").code).toBe(0);
    expect(cli(dir, "preflight", "--max-pages", "1").code).toBe(1);
    unlinkSync(join(dir, "main.pdf"));
    expect(cli(dir, "preflight", "--max-pages", "9").code).toBe(1);
  });

  it("--max-size-mb は小数の MB で比べ、PDF が無ければ NG、不正な上限は終了コード 2", () => {
    const dir = project();
    write(
      dir,
      "main.pdf",
      Buffer.concat([
        MINIMAL_PDF,
        Buffer.from(`\n%${"x".repeat(1_400_000 - MINIMAL_PDF.length - 2)}`),
      ]),
    );
    let result = checks(dir, "--max-size-mb", "1.5");
    expect([result.code, result.checks.size.ok]).toEqual([0, true]);
    expect(result.checks.size.detail).toBe("1.40MB（上限 1.5MB、main.pdf）");
    result = checks(dir, "--max-size-mb", "1.39");
    expect([result.code, result.checks.size.ok]).toEqual([1, false]);
    expect(checks(dir, "--max-size-mb", "1.4").code).toBe(0);
    expect(cli(project(), "preflight", "--max-size-mb", "1.5").code).toBe(1);
    for (const bad of ["0", "-1", "abc", "nan", "inf", "Infinity"]) {
      expect(cli(dir, "preflight", `--max-size-mb=${bad}`).code).toBe(2);
    }
  });

  it("--forbid-outline はしおりと注釈（圧縮されたものも）を見つける", () => {
    const dir = project();
    const cases: [string, Buffer, string][] = [
      ["plain", MINIMAL_PDF, ""],
      [
        "outline",
        Buffer.concat([
          MINIMAL_PDF,
          Buffer.from("1 0 obj\n<< /Type /Catalog /Outlines 9 0 R >>\nendobj\n"),
        ]),
        "しおり",
      ],
      [
        "annots",
        Buffer.concat([
          MINIMAL_PDF,
          Buffer.from("2 0 obj\n<< /Type /Page /Annots [8 0 R] >>\nendobj\n"),
        ]),
        "注釈",
      ],
      [
        "compressed",
        Buffer.concat([
          Buffer.from("%PDF-1.7\n1 0 obj\nstream\n"),
          deflateSync(Buffer.from("<< /Type /Outlines /Count 0 >> << /Type /Page /Annots [] >>")),
          Buffer.from("\nendstream\n"),
        ]),
        "しおり・注釈",
      ],
    ];
    for (const [, data, found] of cases) {
      write(dir, "main.pdf", data);
      const { code, checks: c } = checks(dir, "--forbid-outline");
      expect([code, c.outline.ok]).toEqual([found ? 1 : 0, !found]);
      if (found) expect(c.outline.detail).toContain(`${found}あり`);
    }
    unlinkSync(join(dir, "main.pdf"));
    expect(cli(dir, "preflight", "--forbid-outline").code).toBe(1);
  });

  it("PDF は頼まれたときだけ見て、--pdf で別のファイルを指定できる", () => {
    const dir = project();
    expect(Object.keys(checks(dir).checks)).toEqual(["open", "orphaned", "references"]);
    write(dir, "paper.pdf", MINIMAL_PDF);
    const { code, checks: c } = checks(
      dir,
      "--pdf",
      join(dir, "paper.pdf"),
      "--max-size-mb",
      "1",
      "--forbid-outline",
      "--max-pages",
      "1",
    );
    expect([code, c.size.ok, c.outline.ok, c.pages.ok]).toEqual([0, true, true, true]);
  });
});

describe("Node の型除去でそのまま動くエントリポイント", () => {
  it("node src/cli.ts は、出力と終了コードの取り決めを守る", () => {
    const dir = project();
    const added = run("cli.ts", [
      "--project",
      dir,
      "--json",
      "add",
      "--file",
      "main.typ",
      "--quote",
      "まとめの文章。",
      "--author",
      "a",
      "--body",
      "b",
    ]);
    expect(added.status).toBe(0);
    expect(JSON.parse(added.stdout).status).toBe("open");
    expect(run("cli.ts", ["--project", dir, "preflight"]).status).toBe(1);
    expect(run("cli.ts", ["--project", dir, "context", "thr-000000000000"]).status).toBe(1);
    expect(run("cli.ts", ["--project", dir, "bogus"]).status).toBe(2);
  });
});
