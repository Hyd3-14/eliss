from __future__ import annotations

import json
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
        (self.tmp / "web").mkdir()
        for name in calver.VERSION_FILES:
            (self.tmp / name).write_text('{\n  "name": "x",\n  "version": "0.2.0"\n}\n')
        self.changelog = "# Changelog\n\n導入文。\n\n## [0.2.0](u) (2026-12-23)\n\n### Features\n\n* old\n"
        (self.tmp / "CHANGELOG.md").write_text(self.changelog)
        self.run_git("init", "-q")
        self.run_git("-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "--allow-empty", "-m", "feat: 初期")
        self.run_git("tag", "v0.2.0")
        self.run_git("-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "--allow-empty", "-m", "fix: 直す")

    def run_git(self, *args):
        calver.git(*args, cwd=self.tmp)

    def main(self, *args):
        return calver.main(["--root", str(self.tmp), "--date", "2026-12", *args])

    def test_dry_run_changes_nothing(self):
        self.assertEqual(self.main("--dry-run"), 0)
        self.assertEqual(json.loads((self.tmp / "package.json").read_text())["version"], "0.2.0")
        self.assertEqual((self.tmp / "CHANGELOG.md").read_text(), self.changelog)

    def test_apply_updates_versions_and_changelog(self):
        self.assertEqual(self.main("--apply"), 0)
        for name in calver.VERSION_FILES:
            self.assertEqual(json.loads((self.tmp / name).read_text())["version"], "2026.12.0")
        text = (self.tmp / "CHANGELOG.md").read_text()
        self.assertTrue(text.startswith("# Changelog\n\n導入文。\n\n## [2026.12.0]"))
        self.assertIn("compare/v0.2.0...v2026.12.0", text)
        self.assertIn("### Bug Fixes\n\n* 直す", text)
        self.assertNotIn("* 初期", text.split("## [0.2.0]")[0])
        self.assertTrue(text.endswith("* old\n"))

    def test_print_next_and_tag(self):
        import contextlib
        import io

        for flag, want in (("--print-next", "2026.12.0\n"), ("--print-tag", "v2026.12.0\n")):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                self.main(flag)
            self.assertEqual(buf.getvalue(), want)


if __name__ == "__main__":
    unittest.main()
