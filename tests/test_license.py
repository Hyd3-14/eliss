import json
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent


class LicenseBoundaryTest(unittest.TestCase):
    def test_root_license_is_agpl_v3(self) -> None:
        text = (REPO_ROOT / "LICENSE").read_text(encoding="utf-8")
        self.assertIn("GNU AFFERO GENERAL PUBLIC LICENSE", text)
        self.assertIn("Version 3, 19 November 2007", text)
        self.assertNotIn("MIT License", text)

    def test_review_core_license_is_mit(self) -> None:
        text = (REPO_ROOT / "packages" / "review-core" / "LICENSE").read_text(encoding="utf-8")
        self.assertIn("MIT License", text)

    def test_package_json_license_fields(self) -> None:
        expected = {
            REPO_ROOT / "package.json": "AGPL-3.0-or-later",
            REPO_ROOT / "web" / "package.json": "AGPL-3.0-or-later",
            REPO_ROOT / "packages" / "review-core" / "package.json": "MIT",
        }
        for path, license_id in expected.items():
            with self.subTest(path=str(path.relative_to(REPO_ROOT))):
                data = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(data.get("license"), license_id)

    def test_notice_lists_skills_under_mit(self) -> None:
        text = (REPO_ROOT / "NOTICE").read_text(encoding="utf-8")
        mit_section = text.split("MIT License", 1)[1].split("GNU Affero", 1)[0]
        self.assertIn("`skills/`", mit_section)
        for rel in (
            "CONTRIBUTING.md",
            "README.md",
            "README.ja.md",
            "docs/spec/files-git-and-distribution.md",
        ):
            with self.subTest(path=rel):
                doc = (REPO_ROOT / rel).read_text(encoding="utf-8")
                self.assertIn("`skills/`", doc)


if __name__ == "__main__":
    unittest.main()
