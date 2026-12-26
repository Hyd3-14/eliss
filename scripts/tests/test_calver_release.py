from __future__ import annotations

import contextlib
import io
import shutil
import tempfile
import unittest
from pathlib import Path

from helpers import load_script

calver = load_script("calver-release")

COMMITS = [
    ("a" * 40, "feat(web): 新機能を追加 (#1)", ""),
    ("b" * 40, "fix: 不具合を直す", ""),
    ("c" * 40, "chore: 掃除", ""),
    ("d" * 40, "refactor!: 形式を変える", ""),
    ("e" * 40, "docs: 説明", "BREAKING CHANGE: 移行が必要"),
]


class NextVersion(unittest.TestCase):
    def test_same_month_increments_micro(self):
        self.assertEqual(calver.next_version(["v2026.12.0"], 2026, 12), "2026.12.1")
        self.assertEqual(calver.next_version(["v2026.12.0", "v2026.12.9"], 2026, 12), "2026.12.10")

    def test_first_release_of_month_is_zero_without_padding(self):
        self.assertEqual(calver.next_version(["v2026.12.3"], 2027, 1), "2027.1.0")

    def test_year_rollover(self):
        self.assertEqual(calver.next_version(["v2026.12.3", "v2027.1.0"], 2027, 1), "2027.1.1")

    def test_legacy_semver_tags_are_ignored(self):
        self.assertEqual(calver.next_version(["v0.1.0", "v0.2.0"], 2026, 12), "2026.12.0")
        self.assertEqual(calver.next_version(["v0.2.0", "v2026.12.0"], 2026, 12), "2026.12.1")

    def test_no_tags(self):
        self.assertEqual(calver.next_version([], 2026, 12), "2026.12.0")

    def test_previous_tag_prefers_calver_then_legacy(self):
        self.assertEqual(calver.previous_tag(["v0.2.0", "v2026.12.1", "v2026.12.0"]), "v2026.12.1")
        self.assertEqual(calver.previous_tag(["v0.1.0", "v0.2.0"]), "v0.2.0")
        self.assertIsNone(calver.previous_tag([]))


class RenderNotes(unittest.TestCase):
    def test_sections_in_order_with_compare_link(self):
        out = calver.render_notes("2026.12.1", "v2026.12.0", COMMITS)
        heads = [l for l in out.splitlines() if l.startswith("### ")]
        self.assertEqual(heads, ["### Breaking Changes", "### Features", "### Bug Fixes", "### Other"])
        self.assertIn("compare/v2026.12.0...v2026.12.1", out)

    def test_first_release_without_previous_tag_has_no_compare_link(self):
        self.assertNotIn("Full Changelog", calver.render_notes("2026.12.0", None, COMMITS))


class Classify(unittest.TestCase):
    def test_sections(self):
        got = calver.classify(COMMITS)
        self.assertEqual(len(got["Breaking Changes"]), 2)
        self.assertEqual(len(got["Features"]), 1)
        self.assertIn("**web:** 新機能を追加", got["Features"][0])
        self.assertEqual(len(got["Bug Fixes"]), 1)
        self.assertEqual(len(got["Other"]), 1)


class Cli(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.run_git("init", "-q")
        self.run_git("-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "--allow-empty", "-m", "feat: 初期")
        self.run_git("tag", "v0.2.0")
        self.run_git("-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "--allow-empty", "-m", "fix: 直す")

    def run_git(self, *args):
        calver.git(*args, cwd=self.tmp)

    def main(self, *args):
        return calver.main(["--root", str(self.tmp), "--date", "2026-12", *args])

    def capture(self, *args):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(self.main(*args), 0)
        return buf.getvalue()

    def test_dry_run_shows_version_and_notes_without_writing(self):
        out = self.capture("--dry-run")
        self.assertTrue(out.startswith("next version: 2026.12.0\ntag: v2026.12.0\nprevious tag: v0.2.0\n"))
        self.assertIn("### Bug Fixes\n\n* 直す", out)
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()), [".git"])

    def test_print_notes_is_release_body_only(self):
        out = self.capture("--print-notes")
        self.assertTrue(out.startswith("### Bug Fixes\n\n* 直す"))
        self.assertNotIn("* 初期", out)
        self.assertNotIn("next version", out)
        self.assertTrue(out.endswith("**Full Changelog**: https://github.com/Hyd3-14/eliss/compare/v0.2.0...v2026.12.0\n"))

    def test_print_next_and_tag(self):
        for flag, want in (("--print-next", "2026.12.0\n"), ("--print-tag", "v2026.12.0\n")):
            self.assertEqual(self.capture(flag), want)


if __name__ == "__main__":
    unittest.main()
