from __future__ import annotations

import unittest
from pathlib import Path

from helpers import load_script

check_design_css = load_script("check-design-css")

REPO_ROOT = Path(__file__).resolve().parents[2]
STYLES = REPO_ROOT / "web" / "src" / "styles.css"

# 3テーマ分の最小フィクスチャ。本文色と背景だけを置き、残りの主要ペアは
# コントラスト検査の対象から外すために基準を緩めた検査で確認する。
THEME_FIXTURE = """
:root {
  --text: #000000;
  --bg: #ffffff;
}
:root[data-theme="dark"] {
  --text: #ffffff;
  --bg: #000000;
}
:root[data-theme="navy"] {
  --text: #ffffff;
  --bg: #000000;
}
"""


class ColorLiteralTest(unittest.TestCase):
    def test_テーマブロック内の色は許す(self) -> None:
        css = ":root { --text: #171712; }\nbody { color: var(--text); }\n"
        self.assertEqual(check_design_css.find_color_literals(css), [])

    def test_テーマブロック外の16進色を検出する(self) -> None:
        css = THEME_FIXTURE + ".button { background: #ff0000; }\n"
        violations = check_design_css.find_color_literals(css)
        self.assertTrue(any("#ff0000" in item for item in violations))

    def test_テーマブロック外のrgb関数を検出する(self) -> None:
        css = THEME_FIXTURE + ".panel { color: rgb(1, 2, 3); }\n"
        violations = check_design_css.find_color_literals(css)
        self.assertTrue(any("rgb(" in item for item in violations))

    def test_テーマブロック外の名前色を検出する(self) -> None:
        css = THEME_FIXTURE + ".panel { color: red; }\n"
        violations = check_design_css.find_color_literals(css)
        self.assertTrue(any("red" in item for item in violations))

    def test_transparentは検出しない(self) -> None:
        css = THEME_FIXTURE + ".panel { border-left: 3px solid transparent; }\n"
        self.assertEqual(check_design_css.find_color_literals(css), [])

    def test_コメント内の色は検出しない(self) -> None:
        css = THEME_FIXTURE + "/* color: #ff0000; cursor: pointer; */\n"
        self.assertEqual(check_design_css.find_color_literals(css), [])
        self.assertEqual(check_design_css.find_cursor_pointer(css), [])

    def test_テーマブロック外のカスタムプロパティへの直書きも検出する(self) -> None:
        css = THEME_FIXTURE + ".panel { --local: #00ff00; }\n"
        violations = check_design_css.find_color_literals(css)
        self.assertTrue(any("#00ff00" in item for item in violations))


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


class RealStylesheetTest(unittest.TestCase):
    def test_実ファイルがデザイン基準を満たす(self) -> None:
        self.assertEqual(check_design_css.check(STYLES.read_text(encoding="utf-8")), [])

    def test_3テーマの主要トークンがそろう(self) -> None:
        tokens = check_design_css.parse_tokens(STYLES.read_text(encoding="utf-8"))
        for theme in ("light", "dark", "navy"):
            self.assertIn(theme, tokens)
            for token in ("--text", "--bg", "--surface", "--accent", "--on-accent"):
                self.assertIn(token, tokens[theme])

    def test_主要ペアの実測比が基準以上(self) -> None:
        tokens = check_design_css.parse_tokens(STYLES.read_text(encoding="utf-8"))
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
        # 全トークンを近い色に寄せたフィクスチャでは基準未満として報告される。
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
