"""tools/eliss_review.py のテスト。

再アンカーの引き継ぎ、stats の集計、スキーマ整合（手書き検証）を確かめる。
実行: python3 -m unittest discover -s tests
"""

import contextlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("eliss_review", ROOT / "tools" / "eliss_review.py")
eliss = importlib.util.module_from_spec(SPEC)
sys.modules["eliss_review"] = eliss
SPEC.loader.exec_module(eliss)

SCHEMA = json.loads((ROOT / "schema" / "review.schema.json").read_text(encoding="utf-8"))

PAPER = """= 論文

== 序論

対象の文章はここにある。
次の行は別の内容である。

== 結論

まとめの文章。
"""


MINIMAL_PDF = (
    b"%PDF-1.4\n"
    b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"
    b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n"
    b"trailer\n<< /Root 1 0 R >>\n%%EOF\n"
)


def validate_against_schema(thread):
    """jsonschema を使わず、スキーマの要点だけを手書きで検証する。"""
    errors = []
    for key in SCHEMA["required"]:
        if key not in thread:
            errors.append("必須項目が無い: {}".format(key))
    if thread.get("version") != 1:
        errors.append("version が 1 でない")
    if thread.get("status") not in SCHEMA["properties"]["status"]["enum"]:
        errors.append("status が enum の外: {}".format(thread.get("status")))
    anchor = thread.get("anchor", {})
    for key in SCHEMA["properties"]["anchor"]["required"]:
        if key not in anchor:
            errors.append("anchor の必須項目が無い: {}".format(key))
    if anchor.get("type") != "TextQuoteSelector":
        errors.append("anchor.type が TextQuoteSelector でない")
    if not thread.get("comments"):
        errors.append("comments が空")
    for comment in thread.get("comments", []):
        for key in ("id", "author", "created_at", "body"):
            if key not in comment:
                errors.append("comment の必須項目が無い: {}".format(key))
    return errors


class ProjectCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name)
        (self.project / "main.typ").write_text(PAPER, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def add_thread(self, quote="対象の文章はここにある。", author="reviewer", body="この文の根拠を示してください", prefix=None, label=None):
        class Args:
            pass

        args = Args()
        args.project = str(self.project)
        args.file = "main.typ"
        args.quote = quote
        args.kind = None
        args.blocking = False
        args.author = author
        args.body = body
        args.prefix = prefix
        args.suffix = None
        args.label = label
        args.json = True
        before = {t["id"] for t in eliss.load_threads(self.project)}
        eliss.cmd_add(args)
        created = [t for t in eliss.load_threads(self.project) if t["id"] not in before]
        self.assertEqual(len(created), 1)
        return created[0]


class TestAddAndSchema(ProjectCase):
    def test_add_creates_schema_valid_thread(self):
        thread = self.add_thread()
        self.assertEqual(validate_against_schema(thread), [])
        self.assertEqual(thread["status"], "open")
        self.assertEqual(thread["anchor"]["exact"], "対象の文章はここにある。")
        self.assertEqual(thread["position"]["line"], 5)
        saved = Path(eliss.review_dir(self.project)) / (thread["id"] + ".json")
        self.assertTrue(saved.is_file())


class TestReanchor(ProjectCase):
    def reanchor(self):
        eliss.cmd_reanchor(
            eliss.build_parser().parse_args(["--project", str(self.project), "--json", "reanchor"]))
        return eliss.load_threads(self.project)[0]

    def test_follows_inserted_lines(self):
        thread = self.add_thread()
        before_line = thread["position"]["line"]
        text = (self.project / "main.typ").read_text(encoding="utf-8")
        edited = text.replace("== 序論\n", "== 序論\n\n挿入した行。\nもう一行挿入した。\n")
        (self.project / "main.typ").write_text(edited, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        self.assertGreater(updated["position"]["line"], before_line)
        start = updated["position"]["start"]
        self.assertEqual(edited[start:updated["position"]["end"]], "対象の文章はここにある。")

    def test_orphaned_when_quote_removed(self):
        self.add_thread()
        text = (self.project / "main.typ").read_text(encoding="utf-8")
        (self.project / "main.typ").write_text(text.replace("対象の文章はここにある。", "書き換えた文章。"), encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "orphaned")

    def test_duplicate_quote_disambiguated_by_context(self):
        (self.project / "main.typ").write_text(
            "同じ文。\n前の文脈がある同じ文。\n", encoding="utf-8"
        )
        thread = self.add_thread(quote="同じ文。", prefix="前の文脈がある")
        self.assertEqual(thread["position"]["line"], 2)
        text = "先頭に挿入した。\n" + (self.project / "main.typ").read_text(encoding="utf-8")
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        self.assertTrue(text[updated["position"]["start"]:].startswith("同じ文。"))


class TestKindAndBlocking(ProjectCase):
    def cli(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            eliss.main(["--project", str(self.project), "--json", *argv])
        return json.loads(out.getvalue())

    def add(self, quote, *extra):
        return self.cli("add", "--file", "main.typ", "--quote", quote, "--author", "a", "--body", "b", *extra)

    def test_filters_new_and_legacy_threads(self):
        typo = self.add("対象の文章はここにある。", "--kind", "typo")
        logic = self.add("次の行は別の内容である。", "--kind", "logic", "--blocking")
        legacy = self.add("まとめの文章。")
        self.assertNotIn("kind", legacy)
        self.assertNotIn("blocking", legacy)

        def ids(*argv):
            return {t["id"] for t in self.cli("list", *argv)}

        self.assertEqual(ids("--status", "open", "--kind", "typo"), {typo["id"]})
        self.assertEqual(ids("--blocking"), {logic["id"]})
        self.assertEqual(ids(), {typo["id"], logic["id"], legacy["id"]})
        self.assertEqual({t["id"] for t in eliss.list_threads(self.project, blocking=False)}, {typo["id"], legacy["id"]})

    def test_schema_lists_the_same_kinds(self):
        self.assertEqual(SCHEMA["properties"]["kind"]["enum"], list(eliss.KINDS))
        self.assertEqual(SCHEMA["properties"]["blocking"]["type"], "boolean")

    def test_unknown_kind_is_rejected(self):
        with self.assertRaises(SystemExit):
            eliss.add_thread(self.project, "main.typ", "b", quote="まとめの文章。", author="a", kind="nit")


class TestStats(ProjectCase):
    def test_stats_counts(self):
        first = self.add_thread()
        self.add_thread(quote="まとめの文章。", author="author", body="了解しました")
        class Args:
            pass

        args = Args()
        args.project = str(self.project)
        args.thread = first["id"]
        args.json = True
        eliss.cmd_resolve(args)
        stats = eliss.project_stats(self.project)
        self.assertEqual(stats["threads"], 2)
        self.assertEqual(stats["open"], 1)
        self.assertEqual(stats["resolved"], 1)
        self.assertEqual(stats["orphaned"], 0)
        self.assertEqual(stats["comments"], 2)
        self.assertEqual(stats["by_author"], {"reviewer": 1, "author": 1})
        self.assertIsNotNone(stats["oldest_waiting_days"])


class TestDashboard(ProjectCase):
    def test_dashboard_generates_html(self):
        self.add_thread()
        out = self.project / "dashboard.html"
        class Args:
            pass

        args = Args()
        args.out = str(out)
        args.projects = [str(self.project)]
        args.json = True
        eliss.cmd_dashboard(args)
        page = out.read_text(encoding="utf-8")
        self.assertIn("<table", page)
        self.assertIn("未対応", page)


class Args:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class TestVersion(ProjectCase):
    def write_raw(self, thread):
        directory = eliss.review_dir(self.project)
        directory.mkdir(parents=True, exist_ok=True)
        (directory / (thread["id"] + ".json")).write_text(json.dumps(thread, ensure_ascii=False), encoding="utf-8")

    def test_unknown_version_is_rejected(self):
        thread = self.add_thread()
        thread["version"] = 2
        self.write_raw(thread)
        with self.assertRaises(SystemExit):
            eliss.load_threads(self.project)

    def test_non_integer_version_is_rejected(self):
        thread = self.add_thread()
        thread["version"] = True
        self.write_raw(thread)
        with self.assertRaises(SystemExit):
            eliss.load_threads(self.project)

    def test_unknown_fields_survive_write_back(self):
        thread = self.add_thread()
        thread["x_tool"] = {"score": 0.9}
        thread["anchor"]["x_hint"] = "keep"
        thread["comments"][0]["x_note"] = "keep"
        self.write_raw(thread)
        eliss.cmd_resolve(Args(project=str(self.project), thread=thread["id"], json=True))
        saved = eliss.load_threads(self.project)[0]
        self.assertEqual(saved["x_tool"], {"score": 0.9})
        self.assertEqual(saved["anchor"]["x_hint"], "keep")
        self.assertEqual(saved["comments"][0]["x_note"], "keep")
        self.assertEqual(saved["status"], "resolved")

    def test_schema_allows_unknown_fields(self):
        self.assertNotIn("additionalProperties", SCHEMA)
        self.assertNotIn("additionalProperties", SCHEMA["properties"]["anchor"])
        self.assertNotIn("additionalProperties", SCHEMA["properties"]["comments"]["items"])

    def test_migrate_is_a_no_op_for_current_version(self):
        thread = self.add_thread()
        before = (eliss.review_dir(self.project) / (thread["id"] + ".json")).read_text(encoding="utf-8")
        eliss.cmd_migrate(Args(project=str(self.project), json=True))
        after = (eliss.review_dir(self.project) / (thread["id"] + ".json")).read_text(encoding="utf-8")
        self.assertEqual(before, after)

    def test_migrate_rejects_newer_version(self):
        thread = self.add_thread()
        thread["version"] = 2
        self.write_raw(thread)
        with self.assertRaises(SystemExit):
            eliss.cmd_migrate(Args(project=str(self.project), json=True))

    def test_migrate_rewrites_old_version_with_registered_step(self):
        thread = self.add_thread()
        thread["version"] = 0
        self.write_raw(thread)

        def step(t):
            t["version"] = 1
            return t

        eliss.MIGRATIONS[0] = step
        try:
            eliss.cmd_migrate(Args(project=str(self.project), json=True))
        finally:
            del eliss.MIGRATIONS[0]
        self.assertEqual(eliss.load_threads(self.project)[0]["version"], 1)


    def test_migrate_writes_nothing_when_one_thread_cannot_migrate(self):
        old = self.add_thread()
        newer = self.add_thread(quote="まとめの文章。")
        old["version"] = 0
        self.write_raw(old)
        newer["version"] = 2
        self.write_raw(newer)
        eliss.MIGRATIONS[0] = lambda t: dict(t, version=1)
        try:
            with self.assertRaises(SystemExit):
                eliss.cmd_migrate(Args(project=str(self.project), json=True))
        finally:
            del eliss.MIGRATIONS[0]
        saved = json.loads((eliss.review_dir(self.project) / (old["id"] + ".json")).read_text(encoding="utf-8"))
        self.assertEqual(saved["version"], 0)

    def test_migrate_rejects_step_that_does_not_raise_version(self):
        old = self.add_thread()
        old["version"] = 0
        self.write_raw(old)
        eliss.MIGRATIONS[0] = lambda t: t
        try:
            with self.assertRaises(SystemExit):
                eliss.cmd_migrate(Args(project=str(self.project), json=True))
        finally:
            del eliss.MIGRATIONS[0]


class TestAnchorResolution(ProjectCase):
    def reanchor(self):
        eliss.cmd_reanchor(
            eliss.build_parser().parse_args(["--project", str(self.project), "--json", "reanchor"]))
        return eliss.load_threads(self.project)[0]

    def test_locate_picks_closest_to_position(self):
        text = "AAA x BBB x CCC x"
        anchor = {"exact": "x", "prefix": "", "suffix": ""}
        found = eliss.locate(text, anchor, {"start": 10, "end": 11, "line": 1})
        self.assertEqual(found, (10, 11))

    def test_locate_prefers_context_match_over_nearest(self):
        text = "a x b x c"
        anchor = {"exact": "x", "prefix": "b ", "suffix": " c"}
        # position は左の x に近いが、文脈が一致するのは右の x
        found = eliss.locate(text, anchor, {"start": 2, "end": 3, "line": 1})
        self.assertEqual(found, (6, 7))

    def test_locate_tie_is_ambiguous(self):
        text = "x . x"
        anchor = {"exact": "x", "prefix": "", "suffix": ""}
        self.assertIsNone(eliss.locate(text, anchor, {"start": 2, "end": 3, "line": 1}))

    def test_locate_without_position_stays_ambiguous(self):
        text = "x . x"
        anchor = {"exact": "x", "prefix": "", "suffix": ""}
        self.assertIsNone(eliss.locate(text, anchor))

    def test_reanchor_uses_position_for_repeated_quote(self):
        (self.project / "main.typ").write_text("重複\n間\n重複\n", encoding="utf-8")
        thread = self.add_thread(quote="重複", prefix="間\n")
        self.assertEqual(thread["position"]["line"], 3)
        text = (self.project / "main.typ").read_text(encoding="utf-8")
        (self.project / "main.typ").write_text("挿入\n" + text, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        self.assertEqual(updated["position"]["line"], 4)


class TestLabelAnchor(ProjectCase):
    TABLE = "表の説明。\n#figure(table([a]), caption: [結果]) <tab:results>\n\n結果の文。\n"

    def setUp(self):
        super().setUp()
        (self.project / "main.typ").write_text(self.TABLE, encoding="utf-8")

    def reanchor(self):
        eliss.cmd_reanchor(
            eliss.build_parser().parse_args(["--project", str(self.project), "--json", "reanchor"]))
        return eliss.load_threads(self.project)[0]

    def test_label_anchor_is_stored_and_schema_valid(self):
        thread = self.add_thread(quote="結果の文。", label="tab:results")
        self.assertEqual(thread["anchor"]["label"], "tab:results")
        self.assertEqual(thread["anchor"]["exact"], "結果の文。")
        self.assertEqual(validate_against_schema(thread), [])
        start = thread["position"]["start"]
        self.assertTrue(self.TABLE[start:].startswith("<tab:results>"))

    def test_label_only_uses_label_token_as_quote(self):
        thread = self.add_thread(quote=None, label="tab:results")
        self.assertEqual(thread["anchor"]["exact"], "<tab:results>")

    def test_label_takes_priority_when_quote_moves(self):
        thread = self.add_thread(quote="結果の文。", label="tab:results")
        text = self.TABLE.replace("結果の文。", "書き換えた文。")
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        self.assertTrue(text[updated["position"]["start"]:].startswith("<tab:results>"))

    def test_falls_back_to_quote_when_label_missing(self):
        self.add_thread(quote="結果の文。", label="tab:results")
        text = self.TABLE.replace(" <tab:results>", "")
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        self.assertTrue(text[updated["position"]["start"]:].startswith("結果の文。"))

    def test_orphaned_when_label_and_quote_both_missing(self):
        self.add_thread(quote="結果の文。", label="tab:results")
        (self.project / "main.typ").write_text("何も無い。\n", encoding="utf-8")
        self.assertEqual(self.reanchor()["status"], "orphaned")

    def test_add_with_label_accepts_duplicate_quote(self):
        text = "[a]\n[a]\n#figure(table([a]), caption: [結果]) <tab:results>\n[a]\n"
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        with self.assertRaises(SystemExit):
            self.add_thread(quote="[a]")
        thread = self.add_thread(quote="[a]", label="tab:results")
        self.assertEqual(thread["anchor"]["exact"], "[a]")
        self.assertEqual(thread["anchor"]["label"], "tab:results")
        self.assertTrue(text[thread["position"]["start"]:].startswith("<tab:results>"))
        self.assertEqual(validate_against_schema(thread), [])

    def test_duplicate_quote_takes_candidate_before_label(self):
        # ラベルの後ろの [a] のほうが近いが、ラベルは直前の要素に付くので、前の [a] を取る
        text = "[a]\n[x] 前の文脈 [a]<tab:results>[a] 後の文脈\n"
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        thread = self.add_thread(quote="[a]", label="tab:results")
        self.assertTrue(thread["anchor"]["prefix"].endswith("前の文脈 "))
        self.assertTrue(thread["anchor"]["suffix"].startswith("<tab:results>[a] 後の文脈"))

    def test_duplicate_quote_falls_back_to_after_label_when_none_before(self):
        text = "#figure(x) <tab:results>\n[a]\n[a]\n"
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        thread = self.add_thread(quote="[a]", label="tab:results")
        self.assertTrue(thread["anchor"]["prefix"].endswith("<tab:results>\n"))

    def test_reanchor_keeps_label_thread_with_duplicate_quote(self):
        text = "[a]\n[a]\n#figure(table([a]), caption: [結果]) <tab:results>\n"
        (self.project / "main.typ").write_text(text, encoding="utf-8")
        self.add_thread(quote="[a]", label="tab:results")
        (self.project / "main.typ").write_text("先頭に挿入。\n" + text, encoding="utf-8")
        updated = self.reanchor()
        self.assertEqual(updated["status"], "open")
        moved = "先頭に挿入。\n" + text
        self.assertTrue(moved[updated["position"]["start"]:].startswith("<tab:results>"))

    def test_missing_label_and_ambiguous_quote_is_not_resolved(self):
        text = "[a]\n[a]\n"
        anchor = {"exact": "[a]", "prefix": "", "suffix": "", "label": "tab:missing"}
        self.assertIsNone(eliss.locate(text, anchor))
        self.assertIsNone(eliss.locate(text, anchor, {"start": 2, "end": 5, "line": 1}))

    def test_add_rejects_label_with_trailing_newline(self):
        with self.assertRaises(SystemExit):
            self.add_thread(quote="結果の文。", label="tab:results\n")

    def test_add_rejects_unknown_label(self):
        with self.assertRaises(SystemExit):
            self.add_thread(quote="結果の文。", label="tab:missing")


class TestAuthor(ProjectCase):
    def write_authors(self, table):
        path = eliss.authors_path(self.project)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(table, ensure_ascii=False), encoding="utf-8")

    def with_email(self, email):
        original = eliss.git_email
        eliss.git_email = lambda project: email
        self.addCleanup(setattr, eliss, "git_email", original)

    def test_explicit_author_wins(self):
        self.with_email("a@example.com")
        self.assertEqual(eliss.resolve_author(self.project, "alice"), "alice")

    def test_default_author_from_git_email(self):
        self.write_authors({"alice": {"name": "山田 太郎", "emails": ["Alice@Example.com"]}})
        self.with_email("alice@example.com")
        self.assertEqual(eliss.resolve_author(self.project, None), "alice")

    def test_add_uses_default_author(self):
        self.write_authors({"alice": {"name": "山田 太郎", "emails": ["alice@example.com"]}})
        self.with_email("alice@example.com")
        thread = self.add_thread(author=None)
        self.assertEqual(thread["comments"][0]["author"], "alice")

    def test_unregistered_email_is_an_error(self):
        self.write_authors({"alice": {"emails": ["alice@example.com"]}})
        self.with_email("other@example.com")
        with self.assertRaises(SystemExit):
            eliss.resolve_author(self.project, None)

    def test_no_authors_file_is_an_error(self):
        self.with_email("alice@example.com")
        with self.assertRaises(SystemExit):
            eliss.resolve_author(self.project, None)

    def test_malformed_authors_file_is_an_error(self):
        for raw in ("{壊れた", "[]", '{"a": "x"}'):
            path = eliss.authors_path(self.project)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(raw, encoding="utf-8")
            self.with_email("alice@example.com")
            with self.assertRaises(SystemExit):
                eliss.resolve_author(self.project, None)

    def test_email_shared_by_two_ids_is_an_error(self):
        self.write_authors({"a": {"emails": ["x@example.com"]}, "b": {"emails": ["x@example.com"]}})
        self.with_email("x@example.com")
        with self.assertRaises(SystemExit):
            eliss.resolve_author(self.project, None)


class TestContext(ProjectCase):
    def pack(self, thread_id, *extra):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            eliss.main(["--project", str(self.project), "--json", "context", thread_id, *extra])
        return json.loads(out.getvalue())

    def test_pack_has_thread_excerpt_and_other_open_threads(self):
        first = self.add_thread()
        eliss.reply_thread(self.project, first["id"], "追記します", author="author")
        other = self.add_thread(quote="まとめの文章。", body="結論が\n弱い")
        done = self.add_thread(quote="次の行は別の内容である。")
        eliss.resolve_thread(self.project, done["id"])
        (self.project / "main.typ").write_text("挿入\n" + PAPER, encoding="utf-8")

        pack = self.pack(first["id"], "--lines", "1")

        self.assertEqual([c["body"] for c in pack["thread"]["comments"]], ["この文の根拠を示してください", "追記します"])
        self.assertEqual(pack["thread"]["position"]["line"], 5)
        self.assertEqual(pack["current_position"]["line"], 6)
        excerpt = pack["excerpt"]
        self.assertEqual((excerpt["start_line"], excerpt["end_line"]), (5, 7))
        self.assertEqual(excerpt["text"], "\n対象の文章はここにある。\n次の行は別の内容である。")
        self.assertEqual(excerpt["lines"][1], {"line": 6, "text": "対象の文章はここにある。"})
        self.assertEqual(
            [(o["id"], o["line"], o["summary"]) for o in pack["other_open_threads"]],
            [(other["id"], 11, "結論が 弱い")],
        )

    def test_orphaned_quote_is_reported_without_current_position(self):
        thread = self.add_thread()
        (self.project / "main.typ").write_text("書き換えた。\n", encoding="utf-8")
        pack = self.pack(thread["id"])
        self.assertIsNone(pack["current_position"])
        self.assertEqual(pack["excerpt"]["text"], "書き換えた。")

    def test_errors(self):
        thread = self.add_thread()
        for argv in (["thr-000000000000"], [thread["id"], "--lines", "-1"]):
            with self.assertRaises(SystemExit):
                self.pack(*argv)
        (self.project / "main.typ").unlink()
        with self.assertRaisesRegex(SystemExit, "対象ファイルが見つからない"):
            self.pack(thread["id"])


class TestProjectBoundary(ProjectCase):
    def setUp(self):
        super().setUp()
        outside = tempfile.TemporaryDirectory()
        self.addCleanup(outside.cleanup)
        self.outside = Path(outside.name)
        self.secret = self.outside / "secret.typ"
        self.secret.write_text("対象の文章はここにある。\n", encoding="utf-8")

    def test_paths_outside_project_are_rejected(self):
        (self.project / "link.typ").symlink_to(self.secret)
        relative = "../{}/secret.typ".format(self.outside.name)
        for file in (relative, str(self.secret), "link.typ"):
            with self.assertRaisesRegex(SystemExit, "プロジェクトルートの外"):
                eliss.add_thread(self.project, file, "本文", quote="対象の文章", author="a")

    def test_tampered_thread_cannot_read_or_write_outside(self):
        thread = self.add_thread()
        path = eliss.review_dir(self.project) / (thread["id"] + ".json")
        path.write_text(json.dumps(dict(thread, target=str(self.secret))), encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "プロジェクトルートの外"):
            eliss.context_pack(self.project, thread["id"])
        path.write_text(json.dumps(dict(thread, id="../../escaped")), encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "スレッド ID が不正"):
            eliss.resolve_thread(self.project, "../../escaped")
        self.assertFalse((self.project / "escaped.json").exists())

    def test_review_directory_symlinked_outside_is_rejected(self):
        (self.project / ".review").symlink_to(self.outside, target_is_directory=True)
        with self.assertRaisesRegex(SystemExit, "プロジェクトルートの外"):
            eliss.add_thread(self.project, "main.typ", "本文", quote="まとめの文章。", author="a")
        self.assertFalse((self.outside / "threads").exists())


class TestMcpServer(ProjectCase):
    def rpc(self, *messages):
        """サーバーを子プロセスで起動し、改行区切り JSON-RPC を流して応答を返す。"""
        lines = [m if isinstance(m, str) else json.dumps(m, ensure_ascii=False) for m in messages]
        result = subprocess.run(
            [sys.executable, str(ROOT / "tools" / "eliss_review_mcp.py"), "--project", str(self.project)],
            input="".join(line + "\n" for line in lines).encode("utf-8"),
            capture_output=True,
            timeout=30,
            check=True,
        )
        return [json.loads(line) for line in result.stdout.decode("utf-8").splitlines()]

    def request(self, id_, method, **params):
        return {"jsonrpc": "2.0", "id": id_, "method": method, "params": params}

    def call(self, id_, tool, **arguments):
        return self.request(id_, "tools/call", name=tool, arguments=arguments)

    def test_session(self):
        tid = self.add_thread()["id"]
        responses = self.rpc(
            self.request(1, "initialize", protocolVersion="2025-06-18", capabilities={}, clientInfo={}),
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            self.request(2, "tools/list"),
            self.call(3, "review_list", status="open"),
            self.call(4, "review_context", thread_id=tid, lines=1),
            self.call(5, "review_reply", thread_id=tid, body="直しました", author="agent", suggestion="直した文。"),
            self.call(6, "review_resolve", thread_id=tid),
            self.call(7, "review_add", file="main.typ", quote="まとめの文章。", body="弱い", author="agent",
                      kind="logic", blocking=True),
            self.call(8, "review_list", kind="logic", blocking=True),
        )
        self.assertEqual([r["id"] for r in responses], [1, 2, 3, 4, 5, 6, 7, 8])
        self.assertEqual(responses[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(
            [t["name"] for t in responses[1]["result"]["tools"]],
            ["review_list", "review_context", "review_reanchor_candidates", "review_add",
             "review_reply", "review_resolve"],
        )
        results = [r["result"] for r in responses[2:]]
        self.assertFalse(any(r["isError"] for r in results))
        data = [json.loads(r["content"][0]["text"]) for r in results]
        self.assertEqual(data[0][0]["id"], tid)
        self.assertEqual(data[1]["excerpt"]["start_line"], 4)
        self.assertEqual(data[2]["comments"][-1]["body"], "直しました")
        self.assertEqual(data[2]["comments"][-1]["suggestion"], "直した文。")
        self.assertEqual(data[3]["status"], "resolved")
        self.assertEqual([t["id"] for t in data[5]], [data[4]["id"]])
        self.assertEqual(len(eliss.load_threads(self.project)), 2)

    def test_errors_do_not_stop_the_server(self):
        responses = self.rpc(
            self.call(1, "review_add", file="../x.typ", quote="x", body="b", author="a"),
            self.call(2, "review_add", file="/etc/hostname", quote="x", body="b", author="a"),
            self.call(3, "review_context", thread_id="thr-000000000000"),
            self.call(4, "review_context", thread_id="x", lines="3"),
            self.call(5, "unknown"),
            self.request(6, "unknown/method"),
            "{broken",
            self.request(7, "ping"),
        )
        for response in responses[:2]:
            self.assertTrue(response["result"]["isError"])
            self.assertIn("プロジェクトルートの外", response["result"]["content"][0]["text"])
        self.assertTrue(responses[2]["result"]["isError"])
        self.assertTrue(responses[3]["result"]["isError"])
        self.assertEqual([r["error"]["code"] for r in responses[4:7]], [-32602, -32601, -32700])
        self.assertEqual(responses[7]["result"], {})


class TestSuggestion(ProjectCase):
    def cli(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            eliss.main(["--project", str(self.project), *argv])
        return out.getvalue()

    def test_reply_stores_suggestion_and_legacy_comment_stays(self):
        tid = self.add_thread()["id"]
        data = json.loads(self.cli(
            "--json", "reply", "--thread", tid, "--author", "a", "--body", "案", "--suggestion", "直した文。",
        ))
        self.assertNotIn("suggestion", data["comments"][0])
        self.assertEqual(data["comments"][1]["suggestion"], "直した文。")
        self.assertEqual(data, eliss.find_thread(self.project, tid))
        self.assertEqual(validate_against_schema(data), [])
        items = SCHEMA["properties"]["comments"]["items"]
        self.assertEqual(items["properties"]["suggestion"]["type"], "string")
        self.assertNotIn("suggestion", items["required"])
        self.assertIn("修正案: 直した文。", self.cli("context", tid))
        self.assertIn("修正案:\n\n直した文。", self.cli("export"))

    def test_empty_suggestion_means_delete(self):
        tid = self.add_thread()["id"]
        self.cli("reply", "--thread", tid, "--author", "a", "--body", "削除", "--suggestion", "")
        self.assertEqual(eliss.find_thread(self.project, tid)["comments"][1]["suggestion"], "")
        self.assertIn("修正案: 削除", self.cli("export"))


class TestReanchorCandidates(ProjectCase):
    QUOTE = "対象の文章はここにある。"
    REWRITTEN = "対象の文章はそこに在る。"

    def orphan(self):
        thread = eliss.add_thread(
            str(self.project), "main.typ", "直して", quote=self.QUOTE, author="reviewer")
        eliss.reply_thread(str(self.project), thread["id"], "案", author="a", suggestion="新しい文。")
        path = self.project / "main.typ"
        path.write_text(PAPER.replace(self.QUOTE, self.REWRITTEN), encoding="utf-8")
        return thread["id"]

    def run_cli(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            eliss.main(["--project", str(self.project), *argv])
        return json.loads(out.getvalue())

    def test_suggests_the_rewritten_sentence_without_writing(self):
        thread_id = self.orphan()
        before = eliss.find_thread(str(self.project), thread_id)
        [result] = self.run_cli("reanchor", "--suggest-candidates", "--json")
        self.assertEqual(result["candidates"][0]["text"], self.REWRITTEN)
        self.assertLessEqual(len(result["candidates"]), 3)
        self.assertEqual(eliss.find_thread(str(self.project), thread_id), before)

    def test_no_candidate_below_threshold_or_for_short_quote(self):
        anchor = {"exact": "全く無関係な実験条件の記述", "prefix": "", "suffix": ""}
        self.assertEqual(eliss.reanchor_candidates(PAPER, anchor), [])
        self.assertEqual(eliss.reanchor_candidates(PAPER, {**anchor, "exact": "文章"}), [])

    def test_reanchor_by_candidate_reopens_and_keeps_old_suggestion_apart(self):
        thread_id = self.orphan()
        thread = self.run_cli("--json", "reanchor", "--thread", thread_id, "--candidate", "1")
        self.assertEqual(thread["status"], "open")
        self.assertEqual(thread["anchor"]["exact"], self.REWRITTEN)
        self.assertEqual(thread["comments"][1]["suggestion_for"], self.QUOTE)
        self.assertEqual(validate_against_schema(thread), [])

    def test_reanchor_by_range_and_rejects_bad_input(self):
        thread_id = self.orphan()
        for argv in (["--candidate", "9"], ["--start", "5", "--end", "5"], []):
            with self.assertRaises(SystemExit):
                self.run_cli("reanchor", "--thread", thread_id, *argv)
        thread = self.run_cli("--json", "reanchor", "--thread", thread_id, "--start", "0", "--end", "4")
        self.assertEqual(thread["anchor"]["exact"], PAPER[0:4])
        with self.assertRaises(SystemExit):
            self.run_cli("reanchor", "--thread", thread_id, "--candidate", "1")


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name)
        (self.project / "main.typ").write_text(PAPER, encoding="utf-8")
        (self.project / "appendix.typ").write_text("付録の文章。\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def run_cli(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            eliss.main(["--project", str(self.project), *argv])
        return out.getvalue()

    def add(self, file, quote, author, body):
        return json.loads(self.run_cli(
            "--json", "add", "--file", file, "--quote", quote, "--author", author, "--body", body
        ))

    def add_three(self):
        self.add("main.typ", "まとめの文章。", "alice", "結論が弱いです")
        first = self.add("main.typ", "対象の文章はここにある。", "bob", "根拠を示してください")
        self.add("appendix.typ", "付録の文章。", "alice", "表を足してください")
        self.run_cli("reply", "--thread", first["id"], "--author", "carol", "--body", "追記しました")
        self.run_cli("resolve", "--thread", first["id"])
        return first

    def test_exports_all_threads_grouped_by_file_in_document_order(self):
        first = self.add_three()
        text = self.run_cli("export")
        order = ["## appendix.typ", "> 付録の文章。", "表を足してください",
                 "## main.typ", "> 対象の文章はここにある。", "根拠を示してください", "追記しました",
                 "> まとめの文章。", "結論が弱いです"]
        positions = [text.index(part) for part in order]
        self.assertEqual(positions, sorted(positions))
        date = first["comments"][0]["created_at"].replace("T", " ").replace("Z", " UTC")
        self.assertIn("**bob** — " + date, text)
        self.assertIn("**carol** — ", text)

    def test_status_is_shown_per_thread(self):
        self.add_three()
        headings = [l for l in self.run_cli("export").splitlines() if l.startswith("### ")]
        self.assertEqual(["未対応" in h for h in headings], [True, False, True])
        self.assertIn("解決済み", headings[1])

    def test_empty_review_says_there_are_no_comments(self):
        self.assertIn("コメントはありません", self.run_cli("export"))

    def test_out_writes_file(self):
        out = self.project / "REVIEW.md"
        self.run_cli("export", "--out", str(out))
        self.assertIn("コメントはありません", out.read_text(encoding="utf-8"))

    def test_plain_text_body_is_not_interpreted_as_markdown(self):
        self.add("main.typ", "まとめの文章。", "alice",
                 "# 見出しではない\n- 箇条書きではない <b>x</b>\n1. 番号ではない\n\n    字下げ")
        text = self.run_cli("export")
        self.assertIn(
            "\\# 見出しではない\\\n\\- 箇条書きではない \\<b\\>x\\</b\\>\\\n1\\. 番号ではない\n\n"
            "&nbsp;&nbsp;&nbsp;&nbsp;字下げ",
            text,
        )


class RebuttalAndPreflightTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name)
        self.main = self.project / "main.typ"
        self.main.write_text(PAPER, encoding="utf-8")
        self.git("init", "-q")

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        subprocess.run(
            ["git", "-C", str(self.project), "-c", "user.name=t", "-c", "user.email=t@example.com",
             "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args],
            check=True, capture_output=True,
        )

    def commit(self, tag):
        self.git("add", ".")
        self.git("commit", "-q", "-m", tag)
        self.git("tag", tag)

    def add(self, quote, body="根拠を示す | 必要", **kwargs):
        return eliss.add_thread(self.project, "main.typ", body, quote=quote, author="sensei", **kwargs)

    def cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = eliss.main(["--project", str(self.project), *args])
        return code, out.getvalue()

    def test_report_lists_threads_resolved_after_the_base_with_the_diff(self):
        old = self.add("次の行は別の内容である。")
        eliss.resolve_thread(self.project, old["id"])
        fixed = self.add("対象の文章はここにある。")
        self.add("まとめの文章。")
        self.commit("v1")
        self.main.write_text(PAPER.replace("対象の文章はここにある。", "根拠は表1にある。"), encoding="utf-8")
        eliss.reply_thread(self.project, fixed["id"], "根拠を追記した", author="student")
        eliss.resolve_thread(self.project, fixed["id"])

        rows = json.loads(self.cli("report", "--since", "v1", "--format", "json")[1])["rows"]

        self.assertEqual([r["id"] for r in rows], [fixed["id"]])
        self.assertEqual(rows[0]["section"], "序論")
        self.assertEqual(rows[0]["changes"], ["- 対象の文章はここにある。", "+ 根拠は表1にある。"])
        md = self.cli("report", "--since", "v1")[1]
        self.assertIn("| 指摘内容 | 対応・修正内容 | 対象ファイル・節 |", md)
        self.assertIn("根拠を示す \\| 必要", md)
        self.assertIn("根拠を追記した", md)
        self.assertIn('#"根拠を追記した"', self.cli("report", "--since", "v1", "--format", "typ")[1])
        self.assertIn(r"\begin{longtable}", self.cli("report", "--since", "v1", "--format", "tex")[1])

    def test_report_includes_a_thread_resolved_again_after_reopening(self):
        thread = self.add("まとめの文章。")
        eliss.resolve_thread(self.project, thread["id"])
        self.commit("v1")
        eliss.reply_thread(self.project, thread["id"], "まだ弱い", author="sensei")
        eliss.resolve_thread(self.project, thread["id"])
        rows = eliss.rebuttal_rows(self.project, "v1")
        self.assertEqual([r["id"] for r in rows], [thread["id"]])

    def test_report_rejects_an_unknown_base(self):
        with self.assertRaises(SystemExit):
            eliss.rebuttal_rows(self.project, "--output=x")

    def test_preflight_passes_a_clean_project(self):
        code, out = self.cli("preflight")
        self.assertEqual(code, 0, out)

    def test_preflight_reports_open_orphaned_and_unresolved_references(self):
        self.add("まとめの文章。", blocking=True)
        self.add("対象の文章はここにある。")
        self.main.write_text(
            PAPER.replace("対象の文章はここにある。", "詳細は@tab:none を参照。mail@example.com と `@raw` は除く。")
            + "\n== 表 <tab:ok>\n\n@tab:ok. と @smith を参照。// @comment\n",
            encoding="utf-8",
        )
        (self.project / "refs.bib").write_text("@article{smith, title={x}}", encoding="utf-8")

        code, out = self.cli("preflight", "--json")

        self.assertEqual(code, 1)
        checks = {c["id"]: c for c in json.loads(out)["checks"]}
        self.assertEqual(checks["open"]["detail"], "1件（ブロッカー 1件）")
        self.assertEqual(checks["orphaned"]["detail"], "1件")
        self.assertEqual(checks["references"]["items"], ["main.typ:5 @tab:none"])

    def test_preflight_checks_latex_references_and_log(self):
        (self.project / "main.tex").write_text(
            "\\label{a}\\ref{a} \\ref{b} \\cite{k} % \\ref{c}\n", encoding="utf-8")
        (self.project / "main.log").write_text(
            "LaTeX Warning: Reference `z' on page 1 undefined on input line 3.\n", encoding="utf-8")
        refs = [r["reference"] for r in eliss.unresolved_references(self.project)]
        self.assertEqual(refs[:2], ["\\ref{b}", "\\cite{k}"])
        self.assertIn("`z'", refs[2])

    def test_preflight_counts_pages_including_compressed_objects(self):
        pdf = self.project / "main.pdf"
        body = zlib.compress(b"<< /Type /Pages >> << /Type /Page >> << /Type/Page >>")
        pdf.write_bytes(b"%PDF-1.7\n1 0 obj\nstream\n" + body + b"\nendstream\n")
        self.assertEqual(self.cli("preflight", "--max-pages", "2")[0], 0)
        self.assertEqual(self.cli("preflight", "--max-pages", "1")[0], 1)
        pdf.unlink()
        self.assertEqual(self.cli("preflight", "--max-pages", "9")[0], 1)

    def checks(self, *args):
        code, out = self.cli("preflight", "--json", *args)
        return code, {c["id"]: c for c in json.loads(out)["checks"]}

    def test_preflight_max_size_mb_compares_the_pdf_size_in_decimal_megabytes(self):
        pdf = self.project / "main.pdf"
        pdf.write_bytes(MINIMAL_PDF + b"\n%" + b"x" * (1_400_000 - len(MINIMAL_PDF) - 2))
        code, checks = self.checks("--max-size-mb", "1.5")
        self.assertEqual((code, checks["size"]["ok"]), (0, True))
        self.assertEqual(checks["size"]["detail"], "1.40MB（上限 1.5MB、main.pdf）")
        code, checks = self.checks("--max-size-mb", "1.39")
        self.assertEqual((code, checks["size"]["ok"]), (1, False))
        self.assertEqual(self.checks("--max-size-mb", "1.4")[0], 0)

    def test_preflight_max_size_mb_fails_when_the_pdf_is_missing_or_the_limit_is_invalid(self):
        self.assertEqual(self.cli("preflight", "--max-size-mb", "1.5")[0], 1)
        for bad in ("0", "-1", "abc", "nan", "inf"):
            with self.subTest(bad), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.cli("preflight", "--max-size-mb", bad)

    def test_preflight_forbid_outline_detects_bookmarks_and_annotations(self):
        pdf = self.project / "main.pdf"
        for name, data, found in (
            ("plain", MINIMAL_PDF, ""),
            ("outline", MINIMAL_PDF + b"1 0 obj\n<< /Type /Catalog /Outlines 9 0 R >>\nendobj\n", "しおり"),
            ("annots", MINIMAL_PDF + b"2 0 obj\n<< /Type /Page /Annots [8 0 R] >>\nendobj\n", "注釈"),
            ("compressed", b"%PDF-1.7\n1 0 obj\nstream\n" + zlib.compress(
                b"<< /Type /Outlines /Count 0 >> << /Type /Page /Annots [] >>") + b"\nendstream\n", "しおり・注釈"),
        ):
            with self.subTest(name):
                pdf.write_bytes(data)
                code, checks = self.checks("--forbid-outline")
                self.assertEqual((code, checks["outline"]["ok"]), (1 if found else 0, not found))
                if found:
                    self.assertIn(found + "あり", checks["outline"]["detail"])
        pdf.unlink()
        self.assertEqual(self.cli("preflight", "--forbid-outline")[0], 1)

    def test_preflight_does_not_check_the_pdf_unless_asked(self):
        self.assertEqual(self.checks()[1].keys() & {"size", "outline", "pages"}, set())

    def test_preflight_pdf_option_selects_the_file_for_size_and_outline(self):
        other = self.project / "paper.pdf"
        other.write_bytes(MINIMAL_PDF)
        code, checks = self.checks("--pdf", str(other), "--max-size-mb", "1", "--forbid-outline", "--max-pages", "1")
        self.assertEqual((code, [c["ok"] for c in checks.values() if c["id"] in ("size", "outline", "pages")]),
                         (0, [True, True, True]))


if __name__ == "__main__":
    unittest.main()
