import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
loader = SourceFileLoader("r2_quota_check", str(SCRIPTS / "r2-quota-check"))
module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(module)


def payload(storage_bytes=43_000_000, operations=()):
    def point(bucket, when, size):
        return {
            "max": {"payloadSize": size, "metadataSize": 0},
            "dimensions": {"bucketName": bucket, "datetime": when},
        }

    return {
        "data": {"viewer": {"accounts": [{
            "storage": [
                point("eliss-tlnet", "2026-12-24T01:00:00Z", storage_bytes),
                point("eliss-tlnet", "2026-12-24T00:00:00Z", storage_bytes),
            ],
            "operations": [
                {"sum": {"requests": count}, "dimensions": {"actionType": action}}
                for action, count in operations
            ],
        }]}},
        "errors": None,
    }


class Recorder:
    def __init__(self, issues=(), disable_fails=False):
        self.calls = []
        self.issues = list(issues)
        self.disable_fails = disable_fails

    def __call__(self, args):
        self.calls.append(args)
        if "disable" in args and self.disable_fails:
            raise subprocess.CalledProcessError(1, args)
        return json.dumps(self.issues) if args[:3] == ["gh", "issue", "list"] else ""


class QuotaGuardTest(unittest.TestCase):
    def guard(self, data, run, dry_run=False):
        return module.guard(module.usage_ratios(data), 0.8, dry_run, run)

    def test_below_threshold_does_nothing(self):
        run = Recorder()
        data = payload(7_900_000_000, [("GetObject", 7_900_000), ("PutObject", 100)])
        self.assertFalse(self.guard(data, run))
        self.assertEqual(run.calls, [])

    def test_each_metric_over_threshold_disables_and_notifies(self):
        cases = {
            "storage": payload(8_000_000_000),
            "class A": payload(operations=[("ListObjects", 800_000)]),
            "class B": payload(operations=[("GetObject", 4_000_000), ("HeadObject", 4_000_000)]),
        }
        for name, data in cases.items():
            with self.subTest(name):
                run = Recorder()
                self.assertTrue(self.guard(data, run))
                self.assertEqual(run.calls[0][1], "disable")
                self.assertEqual(run.calls[-1][:3], ["gh", "issue", "create"])

    def test_free_operations_are_not_counted(self):
        self.assertFalse(self.guard(payload(operations=[("DeleteObject", 10**8)]), Recorder()))

    def test_open_issue_gets_comment_instead_of_duplicate(self):
        run = Recorder(issues=[{"number": 7, "title": module.ISSUE_TITLE}])
        self.guard(payload(9_000_000_000), run)
        self.assertEqual(run.calls[-1][:4], ["gh", "issue", "comment", "7"])

    def test_disable_failure_still_notifies_and_raises(self):
        run = Recorder(disable_fails=True)
        with self.assertRaises(subprocess.CalledProcessError):
            self.guard(payload(9_000_000_000), run)
        self.assertEqual(run.calls[-1][:3], ["gh", "issue", "create"])

    def test_dry_run_neither_disables_nor_notifies(self):
        run = Recorder()
        self.guard(payload(9_000_000_000), run, dry_run=True)
        self.assertEqual(len(run.calls), 1)
        self.assertIn("--dry-run", run.calls[0])

    def test_unreadable_usage_is_an_error_not_zero(self):
        for data in (
            {"data": None, "errors": [{"message": "denied"}]},
            {"data": {"viewer": {"accounts": []}}},
        ):
            with self.assertRaises(RuntimeError):
                module.usage_ratios(data)


# cf の代わりに、停止フラグの有無をファイルで持つスタブ。
STUB = """#!/usr/bin/env bash
case "$3" in
  put) [[ -n "${STUB_PUT_LOST:-}" ]] || touch "$STUB_FLAG" ;;
  delete) rm -f "$STUB_FLAG" ;;
  list) if [[ -e "$STUB_FLAG" ]]; then echo '[{"key": "_control/disabled.json"}]'; else echo '[]'; fi ;;
esac
"""


class MirrorSwitchTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        stub = Path(directory.name) / "cf"
        stub.write_text(STUB)
        stub.chmod(0o755)
        self.flag = Path(directory.name) / "flag"
        self.env = {**os.environ, "CF_BIN": str(stub), "STUB_FLAG": str(self.flag)}

    def mirror(self, *args, **env):
        return subprocess.run(
            [str(SCRIPTS / "tlnet-mirror"), *args],
            env={**self.env, **env}, text=True, capture_output=True,
        )

    def test_disable_status_enable(self):
        self.assertIn("配信中", self.mirror("status").stdout)
        self.assertEqual(self.mirror("disable").returncode, 0)
        self.assertIn("停止中", self.mirror("status").stdout)
        self.assertEqual(self.mirror("enable").returncode, 0)
        self.assertIn("配信中", self.mirror("status").stdout)

    def test_dry_run_changes_nothing(self):
        result = self.mirror("disable", "--dry-run")
        self.assertIn("r2 objects put _control/disabled.json", result.stdout)
        self.assertFalse(self.flag.exists())

    def test_disable_fails_when_flag_is_not_visible_after_write(self):
        self.assertNotEqual(self.mirror("disable", STUB_PUT_LOST="1").returncode, 0)


if __name__ == "__main__":
    unittest.main()
