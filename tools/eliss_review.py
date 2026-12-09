#!/usr/bin/env python3
"""Eliss レビュー CLI（試作 v0）。

repo 内の `.review/threads/<id>.json`（1スレッド1ファイル）を読み書きする。
仕様は docs/review-format.md を正とする。外部依存は持たず、Python 標準
ライブラリだけで動く。全コマンドが --json 出力に対応する。
"""

import argparse
import html
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

FORMAT_VERSION = 1
CONTEXT_LEN = 32
STATUSES = ("open", "resolved", "orphaned")


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value):
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def review_dir(project):
    return Path(project) / ".review" / "threads"


def new_id(prefix):
    return "{}-{}".format(prefix, uuid.uuid4().hex[:12])


def load_threads(project):
    threads = []
    directory = review_dir(project)
    if not directory.is_dir():
        return threads
    for path in sorted(directory.glob("*.json")):
        with path.open(encoding="utf-8") as fh:
            threads.append(json.load(fh))
    return threads


def save_thread(project, thread):
    directory = review_dir(project)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (thread["id"] + ".json")
    with path.open("w", encoding="utf-8") as fh:
        json.dump(thread, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return path


def find_thread(project, thread_id):
    for thread in load_threads(project):
        if thread["id"] == thread_id:
            return thread
    raise SystemExit("スレッドが見つからない: {}".format(thread_id))


def locate(text, anchor):
    """アンカーの引用文を text から探し、(start, end) を返す。

    手順は仕様の再アンカー手順どおり。
    1. 引用文の完全一致が1件だけならそれを採用する。
    2. 複数件あれば prefix + exact + suffix の文脈つき一致で絞る。
    3. 見つからなければ None（孤児）。
    """
    exact = anchor["exact"]
    starts = []
    pos = text.find(exact)
    while pos != -1:
        starts.append(pos)
        pos = text.find(exact, pos + 1)
    if len(starts) == 1:
        return starts[0], starts[0] + len(exact)
    if len(starts) > 1:
        prefix = anchor.get("prefix", "")
        suffix = anchor.get("suffix", "")
        joined = prefix + exact + suffix
        pos = text.find(joined) if joined != exact else -1
        if pos != -1:
            start = pos + len(prefix)
            return start, start + len(exact)
    return None


def make_position(text, start, end):
    return {
        "start": start,
        "end": end,
        "line": text.count("\n", 0, start) + 1,
    }


def build_anchor(text, start, end):
    return {
        "type": "TextQuoteSelector",
        "exact": text[start:end],
        "prefix": text[max(0, start - CONTEXT_LEN):start],
        "suffix": text[end:end + CONTEXT_LEN],
    }


def emit(args, data, human):
    if getattr(args, "json", False):
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        print(human)


def cmd_add(args):
    project = Path(args.project)
    target_path = project / args.file
    text = target_path.read_text(encoding="utf-8")
    anchor_probe = {"exact": args.quote, "prefix": args.prefix or "", "suffix": args.suffix or ""}
    found = locate(text, anchor_probe)
    if found is None:
        raise SystemExit("引用文が対象ファイル内で一意に見つからない: {}".format(args.quote))
    start, end = found
    thread = {
        "version": FORMAT_VERSION,
        "id": new_id("thr"),
        "target": args.file,
        "anchor": build_anchor(text, start, end),
        "position": make_position(text, start, end),
        "status": "open",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "comments": [
            {
                "id": new_id("cmt"),
                "author": args.author,
                "created_at": now_iso(),
                "body": args.body,
            }
        ],
    }
    path = save_thread(project, thread)
    emit(args, thread, "作成した: {} ({})".format(thread["id"], path))
    return 0


def cmd_list(args):
    threads = load_threads(args.project)
    if args.status:
        threads = [t for t in threads if t["status"] == args.status]
    human = "\n".join(
        "{} [{}] {} : {}".format(t["id"], t["status"], t["target"], t["anchor"]["exact"])
        for t in threads
    ) or "スレッドは無い"
    emit(args, threads, human)
    return 0


def cmd_reply(args):
    thread = find_thread(args.project, args.thread)
    thread["comments"].append(
        {
            "id": new_id("cmt"),
            "author": args.author,
            "created_at": now_iso(),
            "body": args.body,
        }
    )
    if thread["status"] == "resolved":
        thread["status"] = "open"
    thread["updated_at"] = now_iso()
    save_thread(args.project, thread)
    emit(args, thread, "返信を追加した: {}".format(thread["id"]))
    return 0


def cmd_resolve(args):
    thread = find_thread(args.project, args.thread)
    thread["status"] = "resolved"
    thread["updated_at"] = now_iso()
    save_thread(args.project, thread)
    emit(args, thread, "解決にした: {}".format(thread["id"]))
    return 0


def cmd_reanchor(args):
    project = Path(args.project)
    results = []
    for thread in load_threads(project):
        target_path = project / thread["target"]
        if not target_path.is_file():
            found = None
        else:
            text = target_path.read_text(encoding="utf-8")
            found = locate(text, thread["anchor"])
        if found is None:
            if thread["status"] != "resolved":
                thread["status"] = "orphaned"
            outcome = "orphaned"
        else:
            start, end = found
            thread["position"] = make_position(text, start, end)
            if thread["status"] == "orphaned":
                thread["status"] = "open"
            outcome = "anchored"
        thread["updated_at"] = now_iso()
        save_thread(project, thread)
        results.append({"id": thread["id"], "result": outcome, "position": thread["position"]})
    human = "\n".join(
        "{}: {} ({}行目)".format(r["id"], r["result"], r["position"]["line"]) for r in results
    ) or "スレッドは無い"
    emit(args, results, human)
    return 0


def project_stats(project, now=None):
    now = now or datetime.now(timezone.utc)
    threads = load_threads(project)
    open_threads = [t for t in threads if t["status"] == "open"]
    by_author = {}
    for thread in threads:
        for comment in thread["comments"]:
            by_author[comment["author"]] = by_author.get(comment["author"], 0) + 1
    oldest_waiting_days = None
    if open_threads:
        oldest = min(parse_iso(t["created_at"]) for t in open_threads)
        oldest_waiting_days = round((now - oldest).total_seconds() / 86400, 1)
    return {
        "project": str(project),
        "threads": len(threads),
        "open": len(open_threads),
        "resolved": sum(1 for t in threads if t["status"] == "resolved"),
        "orphaned": sum(1 for t in threads if t["status"] == "orphaned"),
        "comments": sum(len(t["comments"]) for t in threads),
        "oldest_waiting_days": oldest_waiting_days,
        "by_author": by_author,
    }


def cmd_stats(args):
    stats = project_stats(args.project)
    human = (
        "プロジェクト: {project}\n"
        "スレッド: {threads}（未対応 {open} / 解決 {resolved} / 孤児 {orphaned}）\n"
        "コメント: {comments}\n"
        "最古の未対応の経過日数: {oldest}\n"
        "著者別コメント数: {authors}"
    ).format(
        project=stats["project"],
        threads=stats["threads"],
        open=stats["open"],
        resolved=stats["resolved"],
        orphaned=stats["orphaned"],
        comments=stats["comments"],
        oldest=stats["oldest_waiting_days"] if stats["oldest_waiting_days"] is not None else "-",
        authors=", ".join("{}={}".format(k, v) for k, v in sorted(stats["by_author"].items())) or "-",
    )
    emit(args, stats, human)
    return 0


def cmd_dashboard(args):
    rows = [project_stats(p) for p in args.projects]
    body_rows = "\n".join(
        "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>".format(
            html.escape(Path(r["project"]).name),
            r["threads"],
            r["open"],
            r["resolved"],
            r["orphaned"],
            r["oldest_waiting_days"] if r["oldest_waiting_days"] is not None else "-",
        )
        for r in rows
    )
    page = """<!DOCTYPE html>
<html lang="ja">
<head><meta charset="utf-8"><title>Eliss レビュー状況</title></head>
<body>
<h1>Eliss レビュー状況</h1>
<p>生成日時: {generated}</p>
<table border="1" cellspacing="0" cellpadding="6">
<thead><tr><th>プロジェクト</th><th>スレッド</th><th>未対応</th><th>解決</th><th>孤児</th><th>最古の未対応の経過日数</th></tr></thead>
<tbody>
{rows}
</tbody>
</table>
</body>
</html>
""".format(generated=html.escape(now_iso()), rows=body_rows)
    out = Path(args.out)
    out.write_text(page, encoding="utf-8")
    emit(args, {"out": str(out), "projects": rows}, "生成した: {}".format(out))
    return 0


def build_parser():
    parser = argparse.ArgumentParser(description="Eliss レビュー CLI（試作 v0）")
    parser.add_argument("--project", default=".", help="プロジェクトのルート（既定はカレントディレクトリ）")
    parser.add_argument("--json", action="store_true", help="出力を JSON にする")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("add", help="スレッドを作成する")
    p.add_argument("--file", required=True, help="対象ファイル（プロジェクト相対）")
    p.add_argument("--quote", required=True, help="アンカーにする引用文")
    p.add_argument("--author", required=True)
    p.add_argument("--body", required=True, help="最初のコメント本文")
    p.add_argument("--prefix", help="引用文の直前の文脈（同文が複数ある場合の絞り込み）")
    p.add_argument("--suffix", help="引用文の直後の文脈（同文が複数ある場合の絞り込み）")
    p.set_defaults(func=cmd_add)

    p = sub.add_parser("list", help="スレッドを一覧する")
    p.add_argument("--status", choices=STATUSES)
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("reply", help="スレッドへ返信する")
    p.add_argument("--thread", required=True)
    p.add_argument("--author", required=True)
    p.add_argument("--body", required=True)
    p.set_defaults(func=cmd_reply)

    p = sub.add_parser("resolve", help="スレッドを解決にする")
    p.add_argument("--thread", required=True)
    p.set_defaults(func=cmd_resolve)

    p = sub.add_parser("reanchor", help="原稿の編集後にアンカーを引き直す")
    p.set_defaults(func=cmd_reanchor)

    p = sub.add_parser("stats", help="プロジェクトの集計を出す")
    p.set_defaults(func=cmd_stats)

    p = sub.add_parser("dashboard", help="複数プロジェクトの静的 HTML を生成する")
    p.add_argument("--out", required=True, help="出力先 HTML ファイル")
    p.add_argument("projects", nargs="+", help="プロジェクトのルート（複数可）")
    p.set_defaults(func=cmd_dashboard)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
