from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from helpers import load_script

check_design_css = load_script("check-design-css")

REPO_ROOT = Path(__file__).resolve().parents[2]
TOKENS = REPO_ROOT / "web" / "src" / "styles" / "tokens.css"
CSS_DIR = REPO_ROOT / "web" / "src"


class CursorPointerTest(unittest.TestCase):
    def test_コントロール部品へのポインターを検出する(self) -> None:
        css = ".button { cursor: pointer; }\n"
        violations = check_design_css.find_cursor_pointer(css)
        self.assertTrue(any(".button" in item for item in violations))

    def test_ボタン要素へのポインターを検出する(self) -> None:
        css = "button { cursor: pointer; }\n"
        violations = check_design_css.find_cursor_pointer(css)
        self.assertEqual(len(violations), 1)

    def test_リンクへのポインターは許す(self) -> None:
        css = "a { cursor: pointer; }\na.button { cursor: pointer; }\n"
        self.assertEqual(check_design_css.find_cursor_pointer(css), [])

    def test_コメント内のポインターは検出しない(self) -> None:
        css = "/* .button { cursor: pointer; } */\n"
        self.assertEqual(check_design_css.find_cursor_pointer(css), [])


class ContrastRatioTest(unittest.TestCase):
    def test_白と黒のコントラスト比は21(self) -> None:
        self.assertAlmostEqual(
            check_design_css.contrast_ratio("#000000", "#ffffff"), 21.0, places=6
        )

    def test_同色のコントラスト比は1(self) -> None:
        self.assertAlmostEqual(
            check_design_css.contrast_ratio("#171712", "#171712"), 1.0, places=6
        )

    def test_順序を入れ替えても同じ比になる(self) -> None:
        forward = check_design_css.contrast_ratio("#c2410c", "#f6f6f0")
        backward = check_design_css.contrast_ratio("#f6f6f0", "#c2410c")
        self.assertAlmostEqual(forward, backward, places=6)


class LineLimitTest(unittest.TestCase):
    def test_上限超過のCSSファイルを検出する(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "component.css"
            target.write_text("/* line */\n" * 601, encoding="utf-8")
            violations = check_design_css.find_line_limit_violations([target], root)
            self.assertEqual(len(violations), 1)
            self.assertIn("component.css", violations[0])

    def test_上限以内なら違反にならない(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "component.css"
            target.write_text("/* line */\n" * 600, encoding="utf-8")
            self.assertEqual(
                check_design_css.find_line_limit_violations([target], root), []
            )


class RealStylesheetTest(unittest.TestCase):
    def test_実ファイル群がデザイン基準を満たす(self) -> None:
        self.assertEqual(check_design_css.check_files(TOKENS, CSS_DIR), [])

    def test_3テーマの主要トークンがそろう(self) -> None:
        tokens = check_design_css.parse_tokens(TOKENS.read_text(encoding="utf-8"))
        for theme in ("light", "dark", "navy"):
            self.assertIn(theme, tokens)
            for token in ("--text", "--bg", "--surface", "--accent", "--on-accent"):
                self.assertIn(token, tokens[theme])

    def test_主要ペアの実測比が基準以上(self) -> None:
        tokens = check_design_css.parse_tokens(TOKENS.read_text(encoding="utf-8"))
        for theme, values in tokens.items():
            for foreground, background, minimum in check_design_css.CONTRAST_PAIRS:
                ratio = check_design_css.contrast_ratio(
                    values[foreground], values[background]
                )
                self.assertGreaterEqual(
                    ratio, minimum, f"{theme}: {foreground} on {background}"
                )


class ContrastViolationTest(unittest.TestCase):
    def test_基準未満の組み合わせを検出する(self) -> None:
        names = {
            token
            for pair in check_design_css.CONTRAST_PAIRS
            for token in pair[:2]
        }
        declarations = "\n".join(f"  {name}: #808080;" for name in sorted(names))
        theme = [":root {\n" + declarations + "\n}\n"]
        for suffix in ("dark", "navy"):
            theme.append(
                f':root[data-theme="{suffix}"] {{\n' + declarations + "\n}\n"
            )
        violations = check_design_css.find_contrast_violations("".join(theme))
        self.assertTrue(any("基準" in item for item in violations))


if __name__ == "__main__":
    unittest.main()
