"""tools/eliss_review.py のテスト。

再アンカーの引き継ぎ、stats の集計、スキーマ整合（手書き検証）を確かめる。
実行: python3 -m unittest discover -s tests
"""

import importlib.util
import json
import sys
import tempfile
import unittest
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

    def add_thread(self, quote="対象の文章はここにある。", author="reviewer", body="この文の根拠を示してください", prefix=None):
        class Args:
            pass

        args = Args()
        args.project = str(self.project)
        args.file = "main.typ"
        args.quote = quote
        args.author = author
        args.body = body
        args.prefix = prefix
        args.suffix = None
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
        class Args:
            pass

        args = Args()
        args.project = str(self.project)
        args.json = True
        eliss.cmd_reanchor(args)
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


if __name__ == "__main__":
    unittest.main()
