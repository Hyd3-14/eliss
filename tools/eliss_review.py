#!/usr/bin/env python3
"""Eliss レビュー CLI（試作 v0）。

repo 内の `.review/threads/<id>.json`（1スレッド1ファイル）を読み書きする。
仕様は docs/review-format.md を正とする。外部依存は持たず、Python 標準
ライブラリだけで動く。全コマンドが --json 出力に対応する。
"""

import argparse
import html
import json
import re
import subprocess
import sys
import uuid
import zlib
from datetime import datetime, timezone
from pathlib import Path

FORMAT_VERSION = 1
CONTEXT_LEN = 32
CONTEXT_LINES = 20
SUMMARY_LEN = 80
STATUSES = ("open", "resolved", "orphaned")
KINDS = ("typo", "phrasing", "logic", "citation", "question")
# 再アンカー候補の定数。web/src/review.ts と揃える
CANDIDATE_LIMIT = 3
CANDIDATE_POOL = 10
CANDIDATE_MIN_SIMILARITY = 0.6
CANDIDATE_MIN_QUOTE = 4
# 版を上げたときに、旧版 N のスレッドを版 N+1 へ書き換える関数を置く（今は v1 だけなので空）
MIGRATIONS = {}
# Typst のラベル名（山括弧を除いた部分）。空白と山括弧は使えない
LABEL_RE = re.compile(r"[^\s<>]+")


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value):
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def review_dir(project):
    return Path(project) / ".review" / "threads"


def new_id(prefix):
    return "{}-{}".format(prefix, uuid.uuid4().hex[:12])


def authors_path(project):
    return Path(project) / ".review" / "authors.json"


def inside_project(project, relative):
    """プロジェクトルートからの相対パスを解決する。`..`、絶対パス、symlink でのルート外は拒否する。"""
    root = Path(project).resolve()
    path = (root / relative).resolve()
    if Path(relative).is_absolute() or not path.is_relative_to(root):
        raise SystemExit("プロジェクトルートの外は扱えない: {}".format(relative))
    return path


def read_target(project, relative):
    path = inside_project(project, relative)
    if not path.is_file():
        raise SystemExit("対象ファイルが見つからない: {}".format(relative))
    return path.read_text(encoding="utf-8")


def load_threads(project, check_version=True):
    """スレッドを読む。知らない version は拒否する（check_version=False は migrate 専用）。

    未知のフィールドは辞書にそのまま残るので、書き戻しでも消えない。
    """
    threads = []
    directory = review_dir(project)
    if not directory.is_dir():
        return threads
    for path in sorted(directory.glob("*.json")):
        inside_project(project, path.relative_to(project))
        with path.open(encoding="utf-8") as fh:
            thread = json.load(fh)
        version = thread.get("version")
        if check_version and (type(version) is not int or version != FORMAT_VERSION):
            raise SystemExit(
                "知らない version のスレッドは扱わない: {} (version={!r}。対応は {}。"
                "旧版なら migrate を使う)".format(path, version, FORMAT_VERSION)
            )
        threads.append(thread)
    return threads


def save_thread(project, thread):
    directory = review_dir(project)
    path = directory / (thread["id"] + ".json")
    resolved_dir = inside_project(project, directory.relative_to(project))
    if inside_project(project, path.relative_to(project)).parent != resolved_dir:
        raise SystemExit("スレッド ID が不正: {}".format(thread["id"]))
    directory.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(thread, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return path


def find_thread(project, thread_id):
    for thread in load_threads(project):
        if thread["id"] == thread_id:
            return thread
    raise SystemExit("スレッドが見つからない: {}".format(thread_id))


def label_token(label):
    return "<{}>".format(label)


def locate(text, anchor, position=None):
    """アンカーを text から探し、(start, end) を返す。

    手順は仕様の再アンカー手順どおり。
    0. label があり、`<label>` が1件だけあれば、その位置を採用する。
    1. 引用文の完全一致が1件だけならそれを採用する。
    2. 複数件あれば prefix + exact + suffix の文脈つき一致が1件に絞れればそれを採用する。
    3. なお複数なら、position（前回の位置）に一番近い候補を採る。同じ距離で並ぶ場合、
       position が無い場合は決めずに None とする。
    4. 見つからなければ None（孤児）。
    """
    label = anchor.get("label")
    if label:
        token = label_token(label)
        if text.count(token) == 1:
            start = text.find(token)
            return start, start + len(token)
    exact = anchor["exact"]
    starts = []
    pos = text.find(exact)
    while pos != -1:
        starts.append(pos)
        pos = text.find(exact, pos + 1)
    if not starts:
        return None
    if len(starts) == 1:
        return starts[0], starts[0] + len(exact)
    prefix = anchor.get("prefix", "")
    suffix = anchor.get("suffix", "")
    in_context = [
        s
        for s in starts
        if text[max(0, s - len(prefix)):s] == prefix
        and text[s + len(exact):s + len(exact) + len(suffix)] == suffix
    ]
    if len(in_context) == 1:
        return in_context[0], in_context[0] + len(exact)
    pool = in_context or starts
    if position is None:
        return None
    ranked = sorted(abs(s - position["start"]) for s in pool)
    if len(ranked) > 1 and ranked[0] == ranked[1]:
        return None
    best = min(pool, key=lambda s: abs(s - position["start"]))
    return best, best + len(exact)


def nearest_to_label(text, quote, label_start):
    """引用文が重複するときの候補を、ラベルから選ぶ。

    Typst のラベルは直前の要素に付くので、ラベルより前で一番近い候補を採る。
    前に候補が無ければ、後ろで一番近い候補を採る。
    """
    starts = []
    pos = text.find(quote)
    while pos != -1:
        starts.append(pos)
        pos = text.find(quote, pos + 1)
    before = [s for s in starts if s + len(quote) <= label_start]
    if before:
        best = max(before)
    elif starts:
        best = min(starts, key=lambda s: abs(s - label_start))
    else:
        return None
    return best, best + len(quote)


def make_position(text, start, end):
    return {
        "start": start,
        "end": end,
        "line": text.count("\n", 0, start) + 1,
    }


def build_anchor(text, start, end, label=None):
    anchor = {
        "type": "TextQuoteSelector",
        "exact": text[start:end],
        "prefix": text[max(0, start - CONTEXT_LEN):start],
        "suffix": text[end:end + CONTEXT_LEN],
    }
    if label:
        anchor["label"] = label
    return anchor


def approximate_matches(text, pattern):
    """text の終了位置ごとに、pattern との編集距離が最小の部分文字列を (距離, start, end) で返す。"""
    # shortcut: O(len(text) * len(pattern))。長い引用文で遅くなったら、完全一致する断片の周辺に絞る
    size = len(pattern)
    cost = list(range(size + 1))
    start = [0] * (size + 1)
    for end, char in enumerate(text, 1):
        diag, diag_start = cost[0], start[0]
        start[0] = end
        for i in range(1, size + 1):
            best, best_start = diag + (pattern[i - 1] != char), diag_start
            if cost[i] + 1 < best:
                best, best_start = cost[i] + 1, start[i]
            if cost[i - 1] + 1 < best:
                best, best_start = cost[i - 1] + 1, start[i - 1]
            diag, diag_start = cost[i], start[i]
            cost[i], start[i] = best, best_start
        yield cost[size], start[size], end


def similarity(a, b):
    """編集距離を長いほうの長さで割って、0〜1 の類似度にする。"""
    if not (a or b):
        return 1.0
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        diag, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            diag, row[j] = row[j], min(diag + (x != y), row[j] + 1, row[j - 1] + 1)
    return 1 - row[-1] / max(len(a), len(b))


def reanchor_candidates(text, anchor, position=None):
    """孤児の引用文に似た箇所を、良い順に最大3件返す。妥当な候補が無ければ空。"""
    exact = anchor["exact"]
    if len(exact.strip()) < CANDIDATE_MIN_QUOTE:
        return []
    hits = []
    for distance, start, end in approximate_matches(text, exact):
        while start < end and text[start].isspace():
            start += 1
        while end > start and text[end - 1].isspace():
            end -= 1
        if start == end:
            continue
        score = 1 - distance / max(len(exact), end - start)
        if score >= CANDIDATE_MIN_SIMILARITY:
            hits.append((score, start, end))
    pool = []
    for score, start, end in sorted(hits, key=lambda h: (-h[0], h[1], h[2])):
        if all(end <= s or start >= e for _, s, e in pool):
            pool.append((score, start, end))
            if len(pool) == CANDIDATE_POOL:
                break
    prefix = anchor.get("prefix", "")
    suffix = anchor.get("suffix", "")
    origin = position["start"] if position else 0
    ranked = []
    for score, start, end in pool:
        context = (
            similarity(prefix, text[max(0, start - len(prefix)):start])
            + similarity(suffix, text[end:end + len(suffix)])
        ) / 2
        ranked.append((0.8 * score + 0.2 * context, abs(start - origin), start, end))
    ranked.sort(key=lambda r: (-r[0], r[1], r[2]))
    return [
        {**make_position(text, start, end), "text": text[start:end], "score": round(score, 3)}
        for score, _, start, end in ranked[:CANDIDATE_LIMIT]
    ]


def orphaned_text(project, thread):
    """解決済みでなく、現在の本文にアンカーを引き直せないスレッドなら本文を返す。それ以外は None。"""
    if thread["status"] == "resolved" or not inside_project(project, thread["target"]).is_file():
        return None
    text = read_target(project, thread["target"])
    return None if locate(text, thread["anchor"], thread.get("position")) else text


def suggest_anchors(project, thread_id):
    """孤児スレッドの再アンカー候補を返す。孤児でなければ候補は空。`.review/` は書き換えない。"""
    thread = find_thread(project, thread_id)
    text = orphaned_text(project, thread)
    candidates = [] if text is None else reanchor_candidates(text, thread["anchor"], thread.get("position"))
    return {"id": thread_id, "exact": thread["anchor"]["exact"], "candidates": candidates}


def reanchor_thread(project, thread_id, candidate=None, start=None, end=None):
    """孤児スレッドを、候補の番号（1始まり）か文字オフセットで指定した範囲へ付け直す。"""
    thread = find_thread(project, thread_id)
    text = orphaned_text(project, thread)
    if text is None:
        raise SystemExit("孤児でないスレッドは付け直せない: {}".format(thread_id))
    if candidate is not None:
        found = reanchor_candidates(text, thread["anchor"], thread.get("position"))
        if not 1 <= candidate <= len(found):
            raise SystemExit("候補 {} は無い（候補は {} 件）".format(candidate, len(found)))
        start, end = found[candidate - 1]["start"], found[candidate - 1]["end"]
    if start is None or end is None or not 0 <= start < end <= len(text) or not text[start:end].strip():
        raise SystemExit("範囲が不正: start={} end={}".format(start, end))
    old = thread["anchor"]["exact"]
    # 修正案は元の引用文への案なので、付け直した先へは採用させない
    for comment in thread["comments"]:
        if "suggestion" in comment:
            comment.setdefault("suggestion_for", old)
    anchor = {**thread["anchor"], **build_anchor(text, start, end)}
    anchor.pop("label", None)
    thread["anchor"] = anchor
    thread["position"] = make_position(text, start, end)
    thread["status"] = "open"
    thread["updated_at"] = now_iso()
    save_thread(project, thread)
    return thread


def git_email(project):
    """git config user.email を返す。設定が無い、または git が無ければ None。"""
    try:
        result = subprocess.run(
            ["git", "-C", str(project), "config", "user.email"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return None
    return result.stdout.strip() or None


def resolve_author(project, explicit):
    """--author があればそれを、無ければ git のメールを authors.json で引いた ID を返す。"""
    if explicit:
        return explicit
    path = authors_path(project)
    inside_project(project, path.relative_to(project))
    email = git_email(project)
    if email and path.is_file():
        try:
            with path.open(encoding="utf-8") as fh:
                table = json.load(fh)
            ids = [
                author_id
                for author_id, entry in table.items()
                if email.lower() in [e.lower() for e in entry.get("emails", [])]
            ]
        except (ValueError, AttributeError, TypeError):
            raise SystemExit(
                "{} の形が不正: ID をキーにした辞書で、値に emails の配列を持たせる".format(path)
            )
        if len(ids) == 1:
            return ids[0]
        if len(ids) > 1:
            raise SystemExit("メール {} が複数の ID に対応している: {}".format(email, ", ".join(ids)))
    raise SystemExit(
        "author を決められない。--author を指定するか、.review/authors.json に"
        "git config user.email のメールを登録する"
    )


def emit(args, data, human):
    if getattr(args, "json", False):
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        print(human)


def add_thread(project, file, body, quote=None, label=None, author=None, prefix=None, suffix=None,
               kind=None, blocking=False):
    if kind and kind not in KINDS:
        raise SystemExit("kind は {} のどれかにする: {}".format(", ".join(KINDS), kind))
    text = read_target(project, file)
    if label and not LABEL_RE.fullmatch(label):
        raise SystemExit("ラベル名に空白と山括弧は使えない: {}".format(label))
    if not (quote or label):
        raise SystemExit("--quote か --label のどちらかが要る")
    label_range = None
    if label:
        label_range = locate(text, {"exact": label_token(label), "prefix": "", "suffix": ""})
        if label_range is None:
            raise SystemExit("ラベルが対象ファイル内で一意に見つからない: {}".format(label_token(label)))
    if quote:
        probe = {"exact": quote, "prefix": prefix or "", "suffix": suffix or ""}
        quote_range = locate(text, probe)
        if quote_range is None and label_range:
            quote_range = nearest_to_label(text, quote, label_range[0])
        if quote_range is None:
            raise SystemExit("引用文が対象ファイル内で一意に見つからない: {}".format(quote))
    else:
        quote_range = label_range
    start, end = label_range or quote_range
    author = resolve_author(project, author)
    thread = {
        "version": FORMAT_VERSION,
        "id": new_id("thr"),
        "target": file,
        "anchor": build_anchor(text, *quote_range, label=label),
        "position": make_position(text, start, end),
        "status": "open",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "comments": [
            {
                "id": new_id("cmt"),
                "author": author,
                "created_at": now_iso(),
                "body": body,
            }
        ],
    }
    if kind:
        thread["kind"] = kind
    if blocking:
        thread["blocking"] = True
    save_thread(project, thread)
    return thread


def list_threads(project, status=None, kind=None, blocking=None):
    threads = load_threads(project)
    if status:
        threads = [t for t in threads if t["status"] == status]
    if kind:
        threads = [t for t in threads if t.get("kind") == kind]
    if blocking is not None:
        threads = [t for t in threads if (t.get("blocking") is True) == blocking]
    return threads


def reply_thread(project, thread_id, body, author=None, suggestion=None):
    thread = find_thread(project, thread_id)
    comment = {
        "id": new_id("cmt"),
        "author": resolve_author(project, author),
        "created_at": now_iso(),
        "body": body,
    }
    if suggestion is not None:
        comment["suggestion"] = suggestion
    thread["comments"].append(comment)
    if thread["status"] == "resolved":
        thread["status"] = "open"
    thread["updated_at"] = now_iso()
    save_thread(project, thread)
    return thread


def resolve_thread(project, thread_id):
    thread = find_thread(project, thread_id)
    thread["status"] = "resolved"
    thread["updated_at"] = now_iso()
    save_thread(project, thread)
    return thread


def context_pack(project, thread_id, lines=CONTEXT_LINES):
    """1スレッドに対応するために要る情報をまとめる。`.review/` は書き換えない。

    抜粋と行番号は現在の本文にアンカーを引き直した位置が基準。引き直せなければ
    current_position を None にして、保存済みの position の行を使う。
    """
    if lines < 0:
        raise SystemExit("lines は 0 以上にする: {}".format(lines))
    threads = load_threads(project)
    thread = next((t for t in threads if t["id"] == thread_id), None)
    if thread is None:
        raise SystemExit("スレッドが見つからない: {}".format(thread_id))
    target = inside_project(project, thread["target"])
    text = read_target(project, thread["target"])
    body = text.split("\n")
    if body[-1] == "":
        body.pop()

    def current(t):
        found = locate(text, t["anchor"], t.get("position"))
        return make_position(text, *found) if found else None

    position = current(thread)
    first = last = (position or thread["position"])["line"]
    if position:
        last += text[position["start"]:position["end"]].rstrip("\n").count("\n")
    begin = max(1, min(first, len(body)) - lines)
    end = min(len(body), last + lines)
    excerpt = body[begin - 1:end]

    others = []
    for other in threads:
        if other["id"] == thread_id or other["status"] != "open":
            continue
        if inside_project(project, other["target"]) != target:
            continue
        comment = other["comments"][0]
        summary = " ".join(comment["body"].split())
        others.append(
            {
                "id": other["id"],
                "line": (current(other) or other["position"])["line"],
                "exact": other["anchor"]["exact"],
                "author": comment["author"],
                "summary": summary if len(summary) <= SUMMARY_LEN else summary[:SUMMARY_LEN] + "…",
                "comment_count": len(other["comments"]),
            }
        )
    return {
        "thread": thread,
        "current_position": position,
        "excerpt": {
            "start_line": begin,
            "end_line": end,
            "lines": [{"line": n, "text": line} for n, line in enumerate(excerpt, begin)],
            "text": "\n".join(excerpt),
        },
        "other_open_threads": sorted(others, key=lambda o: (o["line"], o["id"])),
    }


def render_context(pack):
    thread = pack["thread"]
    position = pack["current_position"]
    if position:
        where = "{}行目".format(position["line"])
    else:
        where = "現在の本文に見つからない（以前は{}行目）".format(thread["position"]["line"])
    out = [
        "{} [{}] {} {}".format(thread["id"], thread["status"], thread["target"], where),
        "引用: {}".format(thread["anchor"]["exact"]),
        "",
        "## コメント",
    ]
    for comment in thread["comments"]:
        out.append("- {} ({}): {}".format(comment["author"], comment["created_at"], comment["body"]))
        if "suggestion" in comment:
            out.append("  修正案: {}".format(comment["suggestion"] or "（削除）"))
    excerpt = pack["excerpt"]
    out += ["", "## 本文（{}〜{}行目）".format(excerpt["start_line"], excerpt["end_line"])]
    out += ["{:>5} | {}".format(row["line"], row["text"]) for row in excerpt["lines"]]
    out += ["", "## 同じファイルの他の未対応スレッド"]
    out += [
        "- {id} {line}行目「{exact}」{author}: {summary}".format(**o) for o in pack["other_open_threads"]
    ] or ["なし"]
    return "\n".join(out)


def cmd_add(args):
    thread = add_thread(
        args.project, args.file, args.body, quote=args.quote, label=args.label,
        author=args.author, prefix=args.prefix, suffix=args.suffix,
        kind=args.kind, blocking=args.blocking,
    )
    path = review_dir(args.project) / (thread["id"] + ".json")
    emit(args, thread, "作成した: {} ({})".format(thread["id"], path))
    return 0


def cmd_context(args):
    pack = context_pack(args.project, args.thread, args.lines)
    emit(args, pack, render_context(pack))
    return 0


def cmd_list(args):
    threads = list_threads(args.project, args.status, args.kind, args.blocking)
    human = "\n".join(
        "{} [{}] {} : {}".format(t["id"], t["status"], t["target"], t["anchor"]["exact"])
        for t in threads
    ) or "スレッドは無い"
    emit(args, threads, human)
    return 0


def cmd_reply(args):
    thread = reply_thread(
        args.project, args.thread, args.body, author=args.author, suggestion=args.suggestion,
    )
    emit(args, thread, "返信を追加した: {}".format(thread["id"]))
    return 0


def cmd_resolve(args):
    thread = resolve_thread(args.project, args.thread)
    emit(args, thread, "解決にした: {}".format(thread["id"]))
    return 0


def cmd_reanchor(args):
    project = Path(args.project)
    by_range = args.start is not None or args.end is not None
    applies = args.candidate is not None or by_range
    if args.suggest_candidates:
        if applies:
            raise SystemExit("--suggest-candidates は --candidate、--start、--end と併用できない")
        ids = [args.thread] if args.thread else [
            t["id"] for t in load_threads(project) if orphaned_text(project, t) is not None
        ]
        results = [suggest_anchors(project, i) for i in ids]
        human = "\n".join(
            "{}: {}".format(r["id"], r["exact"]) + ("".join(
                "\n  {}. {}行目 {}〜{} (類似度 {}): {}".format(
                    n, c["line"], c["start"], c["end"], c["score"], c["text"])
                for n, c in enumerate(r["candidates"], 1)
            ) or "\n  候補なし")
            for r in results
        ) or "孤児のスレッドは無い"
        emit(args, results, human)
        return 0
    if applies or args.thread:
        if not (args.thread and applies) or (args.candidate is not None and by_range):
            raise SystemExit("付け直しは --thread と、--candidate か --start/--end のどちらかで指定する")
        thread = reanchor_thread(project, args.thread, args.candidate, args.start, args.end)
        emit(args, thread, "付け直した: {} ({}行目)".format(thread["id"], thread["position"]["line"]))
        return 0
    results = []
    for thread in load_threads(project):
        target_path = inside_project(project, thread["target"])
        if not target_path.is_file():
            found = None
        else:
            text = target_path.read_text(encoding="utf-8")
            found = locate(text, thread["anchor"], thread.get("position"))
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


def cmd_migrate(args):
    """旧版のスレッドを現行の版へ一括で書き換える。1 commit にする運用は仕様に従う。

    混在期間を作らないため、全件を移行できると確かめてから書く。
    """
    project = Path(args.project)
    updated = []
    for thread in load_threads(project, check_version=False):
        version = thread.get("version")
        if type(version) is not int or version > FORMAT_VERSION:
            raise SystemExit("知らない version のスレッドがある: {} (version={!r})".format(thread.get("id"), version))
        if version == FORMAT_VERSION:
            continue
        migrated = thread
        while migrated["version"] < FORMAT_VERSION:
            step = MIGRATIONS.get(migrated["version"])
            if step is None:
                raise SystemExit("version {} からの移行手順が無い: {}".format(migrated["version"], thread.get("id")))
            before = migrated["version"]
            migrated = step(migrated)
            if migrated["version"] <= before:
                raise SystemExit("移行手順が version を上げない: version {} ({})".format(before, thread.get("id")))
        updated.append(migrated)
    for thread in updated:
        save_thread(project, thread)
    ids = [t["id"] for t in updated]
    emit(args, {"version": FORMAT_VERSION, "migrated": ids}, "移行した: {} 件".format(len(ids)))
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


STATUS_LABELS = {
    "open": "🔴 未対応",
    "resolved": "✅ 解決済み",
    "orphaned": "⚠️ 孤児（引用文が原稿に見つからない）",
}


def escape_markdown(text):
    """プレーンテキストを、GitHub で書いたとおりに見える Markdown にする（改行も保つ）。"""
    lines = []
    for line in text.strip("\n").splitlines():
        body = line.lstrip(" \t")
        indent = "&nbsp;" * len(line[: len(line) - len(body)].expandtabs(4))
        body = re.sub(r"([\\`*_\[\]<>#|~&$])", r"\\\1", body.rstrip())
        body = re.sub(r"^([-+=])", r"\\\1", body)
        body = re.sub(r"^(\d+)([.)])", r"\1\\\2", body)
        lines.append(indent + body if body else "")
    for i in range(len(lines) - 1):
        if lines[i] and lines[i + 1]:
            lines[i] += "\\"
    return "\n".join(lines)


def render_markdown(threads):
    counts = {s: sum(1 for t in threads if t["status"] == s) for s in STATUSES}
    blocks = ["# レビューコメント"]
    if not threads:
        blocks.append("コメントはありません。")
    else:
        blocks.append(
            "未対応 {open} 件 / 解決済み {resolved} 件 / 孤児 {orphaned} 件".format(**counts)
        )
    target = None
    for thread in sorted(
        threads, key=lambda t: (t["target"], t["position"]["start"], t["created_at"], t["id"])
    ):
        if thread["target"] != target:
            target = thread["target"]
            blocks.append("## " + escape_markdown(target))
        line = "{}行目".format(thread["position"]["line"])
        if thread["status"] == "orphaned":
            line = "以前は" + line
        blocks.append("### {}（{}）".format(STATUS_LABELS[thread["status"]], line))
        quote = escape_markdown(thread["anchor"]["exact"])
        blocks.append("\n".join(("> " + q).rstrip() for q in quote.split("\n")))
        for comment in thread["comments"]:
            date = comment["created_at"].replace("T", " ").replace("Z", " UTC")
            blocks.append("**{}** — {}".format(escape_markdown(comment["author"]), date))
            blocks.append(escape_markdown(comment["body"]))
            if "suggestion" in comment:
                text = comment["suggestion"]
                blocks.append("修正案:\n\n" + escape_markdown(text) if text else "修正案: 削除")
    return "\n\n".join(blocks) + "\n"


def cmd_export(args):
    markdown = render_markdown(load_threads(args.project))
    if args.out:
        Path(args.out).write_text(markdown, encoding="utf-8")
    human = "生成した: {}".format(args.out) if args.out else markdown.rstrip("\n")
    emit(args, {"out": args.out, "markdown": markdown}, human)
    return 0


def git(project, *args):
    """git の標準出力を返す。失敗したら None。外部 diff などの設定は使わない。"""
    try:
        result = subprocess.run(
            ["git", "-C", str(project), *args],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            check=False,
        )
    except OSError:
        return None
    return result.stdout.decode("utf-8", "replace") if result.returncode == 0 else None


HEADING_RE = {
    ".typ": re.compile(r"^\s*=+\s+(.*?)(?:\s*<[^<>\s]+>)?\s*$"),
    ".tex": re.compile(r"^[^%]*\\(?:chapter|(?:sub)*section)\*?(?:\[[^\]]*\])?\{([^}]*)\}"),
}
DIFF_LINES = 6


def section_of(text, line, suffix):
    """line 行目を含む節の見出し。無ければ空文字。"""
    pattern = HEADING_RE.get(suffix)
    if pattern:
        for row in reversed(text.split("\n")[:line]):
            found = pattern.match(row)
            if found:
                return found.group(1)
    return ""


def line_span(text, anchor, position):
    """アンカーが text で占める (最初の行, 最後の行)。引き直せなければ None。"""
    found = locate(text, anchor, position)
    if not found:
        return None
    first = make_position(text, *found)["line"]
    return first, first + text[found[0]:found[1]].rstrip("\n").count("\n")


def hunks_touching(diff, span, side):
    """`git diff -U0` のうち、side（0 は旧、1 は新）の行範囲が span に重なる hunk の行を返す。"""
    changed, keep, in_hunk = [], False, False
    for row in diff.split("\n"):
        header = re.match(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", row)
        if header:
            start = int(header.group(1 + side * 2))
            count = int(header.group(2 + side * 2) or 1)
            # 行数 0 は「この行の直後への挿入・削除」
            end = start + count - 1 if count else start + 1
            keep, in_hunk = start <= span[1] and end >= span[0], True
        elif in_hunk and keep and row[:1] in ("-", "+"):
            body = row[1:].strip()
            if body:
                if len(body) > SUMMARY_LEN:
                    body = body[:SUMMARY_LEN] + "…"
                changed.append("{} {}".format(row[0], body))
    return changed


def rebuttal_rows(project, since):
    """基準点 since より後に解決されたスレッドの、修正対照表の行を返す。

    「後に解決された」は、since の時点のスレッドが未作成か未解決であること。
    since の時点で解決済みでも、コメントが増えていれば開き直して解決し直したとみなす。
    """
    commit = git(project, "rev-parse", "--verify", "--quiet", "--end-of-options", since + "^{commit}")
    if commit is None:
        raise SystemExit("基準点が Git の commit として解決できない: {}".format(since))
    commit = commit.strip()
    rows = []
    for thread in load_threads(project):
        if thread["status"] != "resolved":
            continue
        before = git(project, "show", "{}:./.review/threads/{}.json".format(commit, thread["id"]))
        if before is not None:
            before = json.loads(before)
            if before["status"] == "resolved" and len(before["comments"]) == len(thread["comments"]):
                continue
        target = thread["target"]
        path = inside_project(project, target)
        text = path.read_text(encoding="utf-8") if path.is_file() else ""
        relative = "./" + path.relative_to(Path(project).resolve()).as_posix()
        old = git(project, "show", "{}:{}".format(commit, relative))
        diff = git(project, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "-U0",
                   commit, "--", relative) or ""
        position = thread["position"]
        old_span = old is not None and line_span(old, thread["anchor"], position)
        new_span = line_span(text, thread["anchor"], position)
        if old_span:
            changed = hunks_touching(diff, old_span, 0)
        else:
            changed = hunks_touching(diff, new_span or (position["line"], position["line"]), 1)
        line = new_span[0] if new_span else position["line"]
        section = section_of(text, line, path.suffix)
        if not section and old_span:
            section = section_of(old, old_span[0], path.suffix)
        first, *replies = thread["comments"]
        rows.append(
            {
                "id": thread["id"],
                "target": target,
                "section": section,
                "line": line,
                "start": position["start"],
                "quote": thread["anchor"]["exact"],
                "comment": first["body"],
                "author": first["author"],
                "replies": [{"author": c["author"], "body": c["body"]} for c in replies],
                "changes": changed[:DIFF_LINES],
                "omitted_changes": max(0, len(changed) - DIFF_LINES),
            }
        )
    return sorted(rows, key=lambda r: (r["target"], r["start"], r["id"]))


REPORT_HEAD = ("指摘内容", "対応・修正内容", "対象ファイル・節")


def report_cells(row):
    """1行分の3列。各列は文字列の行のリスト。"""
    issue = row["comment"].strip().splitlines() + ["引用: " + " ".join(row["quote"].split())]
    action = [line for r in row["replies"] for line in r["body"].strip().splitlines()]
    action += row["changes"] or ["該当箇所の差分なし"]
    if row["omitted_changes"]:
        action.append("ほか {} 行の変更".format(row["omitted_changes"]))
    where = [row["target"]]
    if row["section"]:
        where.append(row["section"])
    where.append("{}行目".format(row["line"]))
    return issue, action, where


def typst_string(text):
    return json.dumps(re.sub(r"[\x00-\x1f]", " ", text), ensure_ascii=False)


LATEX_SPECIAL = {
    "\\": r"\textbackslash{}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}",
    **{c: "\\" + c for c in "&%$#_{}"},
}


def escape_latex(text):
    # 行頭の - や + は \newline 直後でも文字のまま出る
    return "".join(LATEX_SPECIAL.get(c, c) for c in text)


def render_report(rows, fmt, since):
    title = "修正対照表（{} 以降）".format(since)
    table = [report_cells(row) for row in rows]
    empty = "基準点以降に解決されたコメントはありません。"
    if fmt == "md":
        out = ["# " + escape_markdown(title), ""]
        if not table:
            return "\n".join(out + [empty]) + "\n"
        out += ["| " + " | ".join(REPORT_HEAD) + " |", "| --- | --- | --- |"]
        for cells in table:
            out.append("| " + " | ".join(
                "<br>".join(escape_markdown(line) for line in cell) for cell in cells) + " |")
    elif fmt == "typ":
        out = ["#heading({})".format(typst_string(title)), ""]
        if not table:
            return "\n".join(out + [empty]) + "\n"
        out += ["#table(", "  columns: (2fr, 3fr, 1fr),",
                "  table.header({}),".format(", ".join("[*{}*]".format(h) for h in REPORT_HEAD))]
        for cells in table:
            out.append("  " + " ".join(
                "[{}],".format(" \\ ".join("#" + typst_string(line) for line in cell))
                for cell in cells))
        out.append(")")
    else:
        out = ["% \\usepackage{longtable} が必要", "\\section*{{{}}}".format(escape_latex(title))]
        if not table:
            return "\n".join(out + [empty]) + "\n"
        out += [r"\begin{longtable}{|p{0.32\linewidth}|p{0.40\linewidth}|p{0.18\linewidth}|}", r"\hline",
                " & ".join(REPORT_HEAD) + r" \\ \hline \endhead"]
        for cells in table:
            out.append(" & ".join(
                r" \newline ".join(escape_latex(line) for line in cell) for cell in cells)
                + r" \\ \hline")
        out.append(r"\end{longtable}")
    return "\n".join(out) + "\n"


def cmd_report(args):
    rows = rebuttal_rows(args.project, args.since)
    fmt = "json" if args.json else args.format
    if fmt == "json":
        print(json.dumps({"since": args.since, "rows": rows}, ensure_ascii=False, indent=2))
    else:
        print(render_report(rows, fmt, args.since), end="")
    return 0


def source_files(project, *suffixes):
    """プロジェクト内の原稿など。隠しディレクトリとルート外への symlink は見ない。"""
    root = Path(project).resolve()
    for path in sorted(root.rglob("*")):
        parts = path.relative_to(root).parts
        if any(p.startswith(".") or p == "node_modules" for p in parts) or path.suffix not in suffixes:
            continue
        if path.is_file() and path.resolve().is_relative_to(root):
            yield path.relative_to(root).as_posix(), path.read_text(encoding="utf-8", errors="replace")


def blank(match):
    """行番号がずれないよう、改行だけを残して消す。"""
    return "\n" * match.group(0).count("\n")


def unresolved_references(project):
    """コンパイルせずに分かる未解決参照。原稿の参照とラベル・文献キーの突き合わせと、LaTeX の log を見る。"""
    # shortcut: 静的な突き合わせなので、マクロが作るラベルは知らない。誤検知が出るならコンパイラの診断に切り替える
    keys = set()
    for _, text in source_files(project, ".bib"):
        keys.update(re.findall(r"@\w+\s*\{\s*([^,\s]+)\s*,", text))
    for _, text in source_files(project, ".yml", ".yaml"):
        keys.update(re.findall(r"^([\w.:-]+):\s*$", text, re.M))
    typst, latex = [], []
    typst_labels, latex_labels = set(keys), set()
    for name, text in source_files(project, ".typ", ".tex"):
        if name.endswith(".typ"):
            text = re.sub(r"```.*?```|`[^`\n]*`|/\*.*?\*/|(?<!:)//[^\n]*", blank, text, flags=re.S)
            typst_labels.update(re.findall(r"<([\w.:-]+)>", text))
            typst.append((name, text))
        else:
            text = re.sub(r"\\begin\{(verbatim|lstlisting)\}.*?\\end\{\1\}", blank, text, flags=re.S)
            text = re.sub(r"(?<!\\)%[^\n]*", "", text)
            latex_labels.update(re.findall(r"\\label\{([^}]*)\}", text))
            keys.update(re.findall(r"\\bibitem(?:\[[^\]]*\])?\{([^}]*)\}", text))
            latex.append((name, text))

    found = []

    def add(name, text, start, what):
        found.append({"file": name, "line": text.count("\n", 0, start) + 1, "reference": what})

    for name, text in typst:
        for m in re.finditer(r'(?<![A-Za-z0-9_\\@/."])@(\w[\w.:-]*)', text):
            if m.group(1).rstrip(".:") not in typst_labels:
                add(name, text, m.start(), "@" + m.group(1).rstrip(".:"))
    for name, text in latex:
        for m in re.finditer(r"\\((?:eq|auto|page|c|C)?ref|[a-z]*cite[a-z]*)\*?(?:\[[^\]]*\])*\{([^}#]*)\}", text):
            known = keys if "cite" in m.group(1) else latex_labels
            for key in (k.strip() for k in m.group(2).split(",")):
                if key and key != "*" and key not in known:
                    add(name, text, m.start(), "\\{}{{{}}}".format(m.group(1), key))
    for name, text in typst + latex:
        for m in re.finditer(r"\?\?", text):
            add(name, text, m.start(), "??")
    stems = {name[:-4] for name, _ in latex}
    for name, text in source_files(project, ".log"):
        if name[:-4] in stems:
            for m in re.finditer(r"(?:Reference|Citation) [`']([^']+)' [^\n]*?undefined", text):
                add(name, text, m.start(), m.group(0))
    return found


PDF_MB = 1_000_000


def pdf_page_count(data):
    """PDF のページ数。圧縮されたオブジェクトストリームも展開して数える。数えられなければ 0。"""
    # shortcut: 追記保存や暗号化された PDF は正しく数えられない。必要になったら PDF ライブラリを使う
    return sum(len(re.findall(rb"/Type\s*/Page(?![A-Za-z])", chunk)) for chunk in pdf_chunks(data))


def pdf_chunks(data):
    """PDF 本体と、展開したストリームの中身。圧縮されたオブジェクトも検査対象に含める。"""
    chunks = [data]
    for stream in re.findall(rb"stream\r?\n(.*?)endstream", data, re.S):
        try:
            chunks.append(zlib.decompressobj().decompress(stream, 10_000_000))
        except zlib.error:
            pass
    return chunks


def pdf_outline_and_annotations(data):
    """PDF にしおり（アウトライン）と注釈（リンク等）があるかを (しおり, 注釈) で返す。"""
    # shortcut: 暗号化された PDF は検出できない。必要になったら PDF ライブラリを使う
    chunks = pdf_chunks(data)
    outline = any(re.search(rb"/Type\s*/Outlines(?![A-Za-z])|/Outlines\s+\d+\s+\d+\s+R", c) for c in chunks)
    annotations = any(re.search(rb"/Annots(?![A-Za-z])", c) for c in chunks)
    return outline, annotations


def preflight(project, max_pages=None, pdf=None, max_size_mb=None, forbid_outline=False):
    threads = load_threads(project)
    orphaned, open_threads = [], []
    for thread in threads:
        if thread["status"] == "resolved":
            continue
        missing = not inside_project(project, thread["target"]).is_file()
        lost = missing or thread["status"] == "orphaned" or orphaned_text(project, thread) is not None
        (orphaned if lost else open_threads).append(thread)

    def described(t):
        return "{} {}:{}{} {}".format(
            t["id"], t["target"], t["position"]["line"],
            " [ブロッカー]" if t.get("blocking") is True else "", t["anchor"]["exact"])

    checks = []

    def check(ident, label, ok, detail, items=()):
        checks.append({"id": ident, "label": label, "ok": ok, "detail": detail, "items": list(items)})

    blocking = sum(1 for t in open_threads if t.get("blocking") is True)
    check("open", "未対応コメント", not open_threads,
          "{}件（ブロッカー {}件）".format(len(open_threads), blocking),
          [described(t) for t in open_threads])
    check("orphaned", "孤児コメント", not orphaned, "{}件".format(len(orphaned)),
          [described(t) for t in orphaned])
    refs = unresolved_references(project)
    check("references", "未解決参照", not refs, "{}件".format(len(refs)),
          ["{}:{} {}".format(r["file"], r["line"], r["reference"]) for r in refs])
    if max_pages is not None or max_size_mb is not None or forbid_outline:
        path = Path(pdf) if pdf else Path(project) / "main.pdf"
        data = path.read_bytes() if path.is_file() else b""
    if max_pages is not None:
        pages = pdf_page_count(data)
        if pages:
            check("pages", "ページ数", pages <= max_pages,
                  "{}ページ（上限 {}、{}）".format(pages, max_pages, path.name))
        else:
            check("pages", "ページ数", False, "PDF のページ数を確認できない（--pdf で指定する）")
    if max_size_mb is not None:
        if data:
            size_mb = len(data) / PDF_MB
            check("size", "PDF 容量", size_mb <= max_size_mb,
                  "{:.2f}MB（上限 {:g}MB、{}）".format(size_mb, max_size_mb, path.name))
        else:
            check("size", "PDF 容量", False, "PDF の容量を確認できない（--pdf で指定する）")
    if forbid_outline:
        if data:
            outline, annotations = pdf_outline_and_annotations(data)
            found = [name for name, hit in (("しおり", outline), ("注釈", annotations)) if hit]
            check("outline", "しおり・注釈", not found,
                  "{}あり（{}）".format("・".join(found), path.name) if found else "なし（{}）".format(path.name))
        else:
            check("outline", "しおり・注釈", False, "PDF のしおり・注釈を確認できない（--pdf で指定する）")
    return {"ok": all(c["ok"] for c in checks), "checks": checks}


def cmd_preflight(args):
    result = preflight(args.project, args.max_pages, args.pdf, args.max_size_mb, args.forbid_outline)
    human = "\n".join(
        "{} {}: {}".format("OK" if c["ok"] else "NG", c["label"], c["detail"])
        + "".join("\n  - " + item for item in c["items"])
        for c in result["checks"]
    )
    emit(args, result, human)
    return 0 if result["ok"] else 1


def positive_float(text):
    try:
        value = float(text)
    except ValueError:
        value = 0.0
    if not value > 0 or value == float("inf"):
        raise argparse.ArgumentTypeError("正の数で指定する: {}".format(text))
    return value


def build_parser():
    parser = argparse.ArgumentParser(description="Eliss レビュー CLI（試作 v0）")
    parser.add_argument("--project", default=".", help="プロジェクトのルート（既定はカレントディレクトリ）")
    parser.add_argument("--json", action="store_true", help="出力を JSON にする")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("add", help="スレッドを作成する")
    p.add_argument("--file", required=True, help="対象ファイル（プロジェクト相対）")
    p.add_argument("--quote", help="アンカーにする引用文（--label があれば省ける）")
    p.add_argument("--label", help="アンカーにする Typst のラベル名（山括弧なし。例 tab:results）。引用文より優先する")
    p.add_argument("--author", help="著者の ID（省くと git config user.email を .review/authors.json で引く）")
    p.add_argument("--body", required=True, help="最初のコメント本文")
    p.add_argument("--prefix", help="引用文の直前の文脈（同文が複数ある場合の絞り込み）")
    p.add_argument("--suffix", help="引用文の直後の文脈（同文が複数ある場合の絞り込み）")
    p.add_argument("--kind", choices=KINDS, help="指摘の種別（任意）")
    p.add_argument("--blocking", action="store_true", help="ブロッカーにする")
    p.set_defaults(func=cmd_add)

    p = sub.add_parser("list", help="スレッドを一覧する")
    p.add_argument("--status", choices=STATUSES)
    p.add_argument("--kind", choices=KINDS, help="この種別だけ")
    p.add_argument("--blocking", action="store_true", default=None, help="ブロッカーだけ")
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("context", help="1スレッドの対応に要る文脈をまとめて出す")
    p.add_argument("thread", help="スレッド ID")
    p.add_argument("--lines", type=int, default=CONTEXT_LINES, help="対象行の前後に含める行数（既定 20）")
    p.set_defaults(func=cmd_context)

    p = sub.add_parser("reply",help="スレッドへ返信する")
    p.add_argument("--thread", required=True)
    p.add_argument("--author", help="著者の ID（省くと git config user.email を .review/authors.json で引く）")
    p.add_argument("--body", required=True)
    p.add_argument("--suggestion", help="引用文の置き換え案（空文字は削除の提案）")
    p.set_defaults(func=cmd_reply)

    p = sub.add_parser("resolve", help="スレッドを解決にする")
    p.add_argument("--thread", required=True)
    p.set_defaults(func=cmd_resolve)

    p = sub.add_parser("reanchor", help="原稿の編集後にアンカーを引き直す")
    p.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="出力を JSON にする")
    p.add_argument("--thread", help="対象を1スレッドに絞る")
    p.add_argument("--suggest-candidates", action="store_true", help="孤児の再アンカー候補を出す（書き換えない）")
    p.add_argument("--candidate", type=int, help="この番号の候補へ付け直す（1始まり）")
    p.add_argument("--start", type=int, help="付け直す範囲の開始（文字オフセット）")
    p.add_argument("--end", type=int, help="付け直す範囲の終了（文字オフセット）")
    p.set_defaults(func=cmd_reanchor)

    p = sub.add_parser("migrate", help="旧版のスレッドを現行の版へ一括で書き換える")
    p.set_defaults(func=cmd_migrate)

    p = sub.add_parser("stats", help="プロジェクトの集計を出す")
    p.set_defaults(func=cmd_stats)

    p = sub.add_parser("export", help="レビューを読む用の Markdown に書き出す")
    p.add_argument("--out", help="出力先（例 REVIEW.md。省くと標準出力）")
    p.set_defaults(func=cmd_export)

    p = sub.add_parser("report", help="基準点以降に解決したコメントの修正対照表を作る")
    p.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="--format json と同じ")
    p.add_argument("--since", required=True, help="基準点の commit かタグ")
    p.add_argument("--format", choices=("md", "typ", "tex", "json"), default="md")
    p.set_defaults(func=cmd_report)

    p = sub.add_parser("preflight", help="提出前検査。NG があれば終了コード 1")
    p.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="出力を JSON にする")
    p.add_argument("--max-pages", type=int, help="ページ数の上限")
    p.add_argument("--max-size-mb", type=positive_float, help="PDF 容量の上限（MB。1MB は 1,000,000 バイト）")
    p.add_argument("--forbid-outline", action="store_true", help="PDF にしおり（アウトライン）か注釈があれば NG にする")
    p.add_argument("--pdf", help="検査する PDF（既定はプロジェクトの main.pdf）")
    p.set_defaults(func=cmd_preflight)

    p = sub.add_parser("dashboard",help="複数プロジェクトの静的 HTML を生成する")
    p.add_argument("--out", required=True, help="出力先 HTML ファイル")
    p.add_argument("projects", nargs="+", help="プロジェクトのルート（複数可）")
    p.set_defaults(func=cmd_dashboard)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
