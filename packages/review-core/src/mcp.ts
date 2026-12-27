#!/usr/bin/env node
/**
 * Eliss レビューの stdio MCP サーバー。project.ts の関数を呼ぶだけの薄い変換層。
 *
 * stdio transport は改行区切りの JSON-RPC 2.0（Content-Length ヘッダーは無い）:
 * https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
 * 実行時の依存は持たない。
 */
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  addThread,
  contextOf,
  listThreads,
  replyThread,
  resolveThread,
  suggestAnchors,
  type AddOptions,
  type ListOptions,
} from "./project.ts";
import { CONTEXT_LINES } from "./reports.ts";
import { KINDS, STATUSES } from "./review.ts";

// 2025-03-26 は JSON-RPC batch の受信が必須なので名乗らない
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2024-11-05"];

interface Property {
  type: "string" | "integer" | "boolean";
  enum?: readonly string[];
  minimum?: number;
  default?: unknown;
  description?: string;
}

interface InputSchema {
  type: "object";
  properties: Record<string, Property>;
  required: string[];
  additionalProperties: false;
}

type Args = Record<string, unknown>;

interface Tool {
  call(project: string, args: Args): unknown;
  description: string;
  inputSchema: InputSchema;
}

const STRING: Property = { type: "string" };
const BOOLEAN: Property = { type: "boolean" };
const KIND: Property = { type: "string", enum: KINDS };

function tool(
  call: Tool["call"],
  description: string,
  properties: Record<string, Property>,
  required: string[] = [],
): Tool {
  return {
    call,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
  };
}

const TOOLS: Record<string, Tool> = {
  review_list: tool(
    (project, a) => listThreads(project, a as ListOptions),
    "レビュースレッドを一覧する",
    {
      status: { type: "string", enum: STATUSES },
      kind: KIND,
      blocking: BOOLEAN,
    },
  ),
  review_context: tool(
    (project, a) =>
      contextOf(project, a.thread_id as string, (a.lines as number | undefined) ?? CONTEXT_LINES),
    "1スレッドのコメント、本文の前後、同じファイルの他の未対応スレッドを返す",
    { thread_id: STRING, lines: { type: "integer", minimum: 0, default: CONTEXT_LINES } },
    ["thread_id"],
  ),
  review_reanchor_candidates: tool(
    (project, a) => suggestAnchors(project, a.thread_id as string),
    "孤児スレッドの再アンカー候補（類似箇所）を返す。書き換えない",
    { thread_id: STRING },
    ["thread_id"],
  ),
  review_add: tool(
    (project, a) => addThread(project, a as unknown as AddOptions),
    "スレッドを作成する。quote か label のどちらかが要る",
    {
      file: STRING,
      body: STRING,
      quote: STRING,
      label: STRING,
      author: STRING,
      prefix: STRING,
      suffix: STRING,
      kind: KIND,
      blocking: BOOLEAN,
    },
    ["file", "body"],
  ),
  review_reply: tool(
    (project, { thread_id, ...a }) =>
      replyThread(
        project,
        thread_id as string,
        a as { body: string; author?: string; suggestion?: string },
      ),
    "スレッドへ返信する",
    {
      thread_id: STRING,
      body: STRING,
      author: STRING,
      suggestion: { type: "string", description: "引用文の置き換え案（空文字は削除の提案）" },
    },
    ["thread_id", "body"],
  ),
  review_resolve: tool(
    (project, a) => resolveThread(project, a.thread_id as string),
    "スレッドを解決にする",
    { thread_id: STRING },
    ["thread_id"],
  ),
};

class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TYPE_CHECK: Record<Property["type"], (value: unknown) => boolean> = {
  string: (value) => typeof value === "string",
  integer: (value) => Number.isInteger(value),
  boolean: (value) => typeof value === "boolean",
};

function checkArguments(schema: InputSchema, args: unknown): asserts args is Args {
  if (!isObject(args)) throw new Error("arguments はオブジェクトにする");
  for (const key of schema.required) {
    if (!(key in args)) throw new Error(`引数が足りない: ${key}`);
  }
  for (const [key, value] of Object.entries(args)) {
    const spec = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (!spec) throw new Error(`知らない引数: ${key}`);
    if (!TYPE_CHECK[spec.type](value)) throw new Error(`引数の型が違う: ${key} は ${spec.type}`);
    if (spec.enum && !spec.enum.includes(value as string)) {
      throw new Error(`引数の値が違う: ${key} は ${spec.enum.join(", ")}`);
    }
  }
}

function callTool(project: string, params: Record<string, unknown>) {
  const name = params.name;
  if (typeof name !== "string" || !Object.hasOwn(TOOLS, name)) {
    throw new RpcError(-32602, `知らないツール: ${String(name)}`);
  }
  const { call, inputSchema } = TOOLS[name];
  const args = params.arguments ?? {};
  try {
    checkArguments(inputSchema, args);
    const text = JSON.stringify(call(project, args));
    return { content: [{ type: "text", text }], isError: false };
  } catch (error) {
    // 利用者向けのエラーも想定外の例外も、サーバーは落とさずツールの失敗にする
    return {
      content: [{ type: "text", text: (error as Error).message ?? String(error) }],
      isError: true,
    };
  }
}

function dispatch(project: string, method: string, params: Record<string, unknown>): unknown {
  if (method === "initialize") {
    const requested = params.protocolVersion;
    return {
      protocolVersion: PROTOCOL_VERSIONS.includes(requested as string)
        ? requested
        : PROTOCOL_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "eliss-review", version: "0" },
    };
  }
  if (method === "ping") return {};
  if (method === "tools/list") {
    return {
      tools: Object.entries(TOOLS).map(([name, { description, inputSchema }]) => ({
        name,
        description,
        inputSchema,
      })),
    };
  }
  if (method === "tools/call") return callTool(project, params);
  throw new RpcError(-32601, `知らないメソッド: ${method}`);
}

function errorResponse(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** 1行を処理して応答を返す。応答が要らなければ null */
export function handle(project: string, line: string): object | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return errorResponse(null, -32700, "Parse error");
  }
  if (!isObject(message) || typeof message.method !== "string") {
    // こちらからは request を出さないので、届いた response は捨てる
    if (isObject(message) && ("result" in message || "error" in message)) return null;
    return errorResponse(null, -32600, "Invalid Request");
  }
  if (!("id" in message)) return null;
  try {
    const params = "params" in message ? message.params : {};
    if (!isObject(params)) throw new RpcError(-32602, "params はオブジェクトにする");
    return { jsonrpc: "2.0", id: message.id, result: dispatch(project, message.method, params) };
  } catch (error) {
    if (error instanceof RpcError) return errorResponse(message.id, error.code, error.message);
    throw error;
  }
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { project: { type: "string" } },
    strict: true,
  });
  const project = resolve(values.project ?? ".");
  let isDir = false;
  try {
    isDir = statSync(project).isDirectory();
  } catch {
    // 下で利用者向けのエラーにする
  }
  if (!isDir) {
    process.stderr.write(
      `usage: eliss-review-mcp [--project <dir>]\nerror: プロジェクトが見つからない: ${project}\n`,
    );
    return 2;
  }
  for await (const line of createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  })) {
    if (!line.trim()) continue;
    const response = handle(project, line);
    if (response !== null) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
  return 0;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = await main(process.argv.slice(2));
}
