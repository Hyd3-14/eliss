import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addThread, loadThreads } from "../src/project.ts";
import { project, run, tempDir } from "./helpers.ts";

/** サーバーを子プロセスで起動し、改行区切り JSON-RPC を流して応答を返す */
function rpc(dir: string, ...messages: (object | string)[]): any[] {
  const input = messages.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("\n");
  const result = run("mcp.ts", ["--project", dir], `${input}\n`);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const request = (id: number, method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const call = (id: number, name: string, args: object = {}) =>
  request(id, "tools/call", { name, arguments: args });

describe("stdio MCP サーバー", () => {
  it("初期化、ツール一覧、一覧・文脈・返信・解決・追加を1セッションで行う", () => {
    const dir = project();
    const tid = addThread(dir, {
      file: "main.typ",
      body: "根拠は？",
      quote: "対象の文章はここにある。",
      author: "reviewer",
    }).id;
    const responses = rpc(
      dir,
      request(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {} }),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      request(2, "tools/list"),
      call(3, "review_list", { status: "open" }),
      call(4, "review_context", { thread_id: tid, lines: 1 }),
      call(5, "review_reply", {
        thread_id: tid,
        body: "直しました",
        author: "agent",
        suggestion: "直した文。",
      }),
      call(6, "review_resolve", { thread_id: tid }),
      call(7, "review_add", {
        file: "main.typ",
        quote: "まとめの文章。",
        body: "弱い",
        author: "agent",
        kind: "logic",
        blocking: true,
      }),
      call(8, "review_list", { kind: "logic", blocking: true }),
    );
    expect(responses.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(responses[0].result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "eliss-review" },
    });
    expect(responses[1].result.tools.map((t: { name: string }) => t.name)).toEqual([
      "review_list",
      "review_context",
      "review_reanchor_candidates",
      "review_add",
      "review_reply",
      "review_resolve",
    ]);
    const results = responses.slice(2).map((r) => r.result);
    expect(results.some((r) => r.isError)).toBe(false);
    const data = results.map((r) => JSON.parse(r.content[0].text));
    expect(data[0][0].id).toBe(tid);
    expect(data[1].excerpt.start_line).toBe(4);
    expect(data[2].comments.at(-1)).toMatchObject({ body: "直しました", suggestion: "直した文。" });
    expect(data[3].status).toBe("resolved");
    expect(data[5].map((t: { id: string }) => t.id)).toEqual([data[4].id]);
    expect(loadThreads(dir)).toHaveLength(2);
  });

  it("知らない protocolVersion には対応する最新版を返す", () => {
    const [response] = rpc(project(), request(1, "initialize", { protocolVersion: "1999-01-01" }));
    expect(response.result.protocolVersion).toBe("2025-11-25");
  });

  it("孤児の再アンカー候補を書き換えずに返す", () => {
    const dir = project();
    const tid = addThread(dir, {
      file: "main.typ",
      body: "b",
      quote: "対象の文章はここにある。",
      author: "a",
    }).id;
    writeFileSync(join(dir, "main.typ"), "対象の文章はそこに在る。\n");
    const [response] = rpc(dir, call(1, "review_reanchor_candidates", { thread_id: tid }));
    const data = JSON.parse(response.result.content[0].text);
    expect(data.candidates[0].text).toBe("対象の文章はそこに在る。");
    expect(loadThreads(dir)[0].status).toBe("open");
  });

  it("プロジェクトルートの外（`..`・絶対パス・symlink）は拒否し、エラーでもサーバーは止まらない", () => {
    const dir = project();
    const outside = tempDir();
    writeFileSync(join(outside, "secret.typ"), "x\n");
    symlinkSync(join(outside, "secret.typ"), join(dir, "link.typ"));
    const responses = rpc(
      dir,
      call(1, "review_add", { file: "../x.typ", quote: "x", body: "b", author: "a" }),
      call(2, "review_add", { file: "/etc/hostname", quote: "x", body: "b", author: "a" }),
      call(3, "review_add", { file: "link.typ", quote: "x", body: "b", author: "a" }),
      call(4, "review_context", { thread_id: "thr-000000000000" }),
      call(5, "review_context", { thread_id: "x", lines: "3" }),
      call(6, "review_list", { extra: true }),
      call(7, "unknown"),
      request(8, "unknown/method"),
      "{broken",
      { jsonrpc: "2.0", id: 9, method: "ping", params: [] },
      { jsonrpc: "2.0", id: 99, result: {} },
      request(10, "ping"),
    );
    for (const response of responses.slice(0, 3)) {
      expect(response.result.isError).toBe(true);
      expect(response.result.content[0].text).toContain("プロジェクトルートの外");
    }
    expect(responses.slice(3, 6).map((r) => r.result.isError)).toEqual([true, true, true]);
    expect(responses[4].result.content[0].text).toContain("引数の型が違う");
    expect(responses[5].result.content[0].text).toContain("知らない引数");
    expect(responses.slice(6, 10).map((r) => r.error.code)).toEqual([
      -32602, -32601, -32700, -32602,
    ]);
    expect(responses[10]).toEqual({ jsonrpc: "2.0", id: 10, result: {} });
    expect(responses).toHaveLength(11);
  });

  it("存在しないプロジェクトでは起動せず終了コード 2", () => {
    const result = run("mcp.ts", ["--project", join(tempDir(), "missing")]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("プロジェクトが見つからない");
  });
});
