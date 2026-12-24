#!/usr/bin/env python3
"""Eliss レビューの stdio MCP サーバー。eliss_review.py の関数を呼ぶだけの薄い変換層。

stdio transport は改行区切りの JSON-RPC 2.0（Content-Length ヘッダーは無い）:
https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
外部依存は持たない。
"""

import argparse
import json
import sys
from pathlib import Path

import eliss_review as review

# 2025-03-26 は JSON-RPC batch の受信が必須なので名乗らない
PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2024-11-05")

STRING = {"type": "string"}
BOOLEAN = {"type": "boolean"}
KIND = {"type": "string", "enum": list(review.KINDS)}


def tool(func, description, required=(), **properties):
    schema = {
        "type": "object",
        "properties": properties,
        "required": list(required),
        "additionalProperties": False,
    }
    return func, {"description": description, "inputSchema": schema}


TOOLS = {
    "review_list": tool(
        review.list_threads, "レビュースレッドを一覧する",
        status={"type": "string", "enum": list(review.STATUSES)}, kind=KIND, blocking=BOOLEAN,
    ),
    "review_context": tool(
        review.context_pack, "1スレッドのコメント、本文の前後、同じファイルの他の未対応スレッドを返す",
        required=["thread_id"],
        thread_id=STRING,
        lines={"type": "integer", "minimum": 0, "default": review.CONTEXT_LINES},
    ),
    "review_reanchor_candidates": tool(
        review.suggest_anchors, "孤児スレッドの再アンカー候補（類似箇所）を返す。書き換えない",
        required=["thread_id"], thread_id=STRING,
    ),
    "review_add": tool(
        review.add_thread, "スレッドを作成する。quote か label のどちらかが要る",
        required=["file", "body"],
        file=STRING, body=STRING, quote=STRING, label=STRING, author=STRING, prefix=STRING, suffix=STRING,
        kind=KIND, blocking=BOOLEAN,
    ),
    "review_reply": tool(
        review.reply_thread, "スレッドへ返信する",
        required=["thread_id", "body"], thread_id=STRING, body=STRING, author=STRING,
        suggestion={"type": "string", "description": "引用文の置き換え案（空文字は削除の提案）"},
    ),
    "review_resolve": tool(review.resolve_thread, "スレッドを解決にする", required=["thread_id"], thread_id=STRING),
}


class RpcError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def check_arguments(schema, arguments):
    if not isinstance(arguments, dict):
        raise ValueError("arguments はオブジェクトにする")
    for key in schema["required"]:
        if key not in arguments:
            raise ValueError("引数が足りない: {}".format(key))
    for key, value in arguments.items():
        spec = schema["properties"].get(key)
        if spec is None:
            raise ValueError("知らない引数: {}".format(key))
        if type(value) is not {"string": str, "integer": int, "boolean": bool}[spec["type"]]:
            raise ValueError("引数の型が違う: {} は {}".format(key, spec["type"]))
        if "enum" in spec and value not in spec["enum"]:
            raise ValueError("引数の値が違う: {} は {}".format(key, ", ".join(spec["enum"])))


def call_tool(project, params):
    name = params.get("name")
    if not isinstance(name, str) or name not in TOOLS:
        raise RpcError(-32602, "知らないツール: {}".format(name))
    func, definition = TOOLS[name]
    arguments = params.get("arguments", {})
    try:
        check_arguments(definition["inputSchema"], arguments)
        text = json.dumps(func(project, **arguments), ensure_ascii=False)
    # CLI の関数は利用者向けのエラーを SystemExit で出す。サーバーは落とさずツールの失敗にする
    except (Exception, SystemExit) as error:
        return {"content": [{"type": "text", "text": str(error)}], "isError": True}
    return {"content": [{"type": "text", "text": text}], "isError": False}


def dispatch(project, method, params):
    if method == "initialize":
        requested = params.get("protocolVersion")
        return {
            "protocolVersion": requested if requested in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "eliss-review", "version": "0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [{"name": name, **definition} for name, (_, definition) in TOOLS.items()]}
    if method == "tools/call":
        return call_tool(project, params)
    raise RpcError(-32601, "知らないメソッド: {}".format(method))


def error_response(id_, code, message):
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}}


def handle(project, line):
    """1行を処理して応答を返す。応答が要らなければ None。"""
    try:
        message = json.loads(line.decode("utf-8"))
    except ValueError:
        return error_response(None, -32700, "Parse error")
    if not isinstance(message, dict) or not isinstance(message.get("method"), str):
        # こちらからは request を出さないので、届いた response は捨てる
        if isinstance(message, dict) and ("result" in message or "error" in message):
            return None
        return error_response(None, -32600, "Invalid Request")
    if "id" not in message:
        return None
    try:
        params = message.get("params", {})
        if not isinstance(params, dict):
            raise RpcError(-32602, "params はオブジェクトにする")
        result = dispatch(project, message["method"], params)
    except RpcError as error:
        return error_response(message["id"], error.code, str(error))
    return {"jsonrpc": "2.0", "id": message["id"], "result": result}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Eliss レビューの stdio MCP サーバー")
    parser.add_argument("--project", default=".", help="プロジェクトのルート（既定はカレントディレクトリ）")
    project = Path(parser.parse_args(argv).project).resolve()
    if not project.is_dir():
        parser.error("プロジェクトが見つからない: {}".format(project))
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        response = handle(project, line)
        if response is not None:
            sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")
            sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
