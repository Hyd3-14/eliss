# DESIGN.md

eliss のデザインの入口と、画面横断の判断の記録です。トークンと部品のカタログそのものは [docs/design-system.md](docs/design-system.md) に置き、この文書はそこへの誘導と、採用した基準・外した選択肢・横断ルールを集めます。実体の CSS は `web/src/styles.css` で、この文書・カタログと styles.css が食い違ったら、どちらが正かを確認して両方を直します。

## トーンと境界の原則

- 現行 3 テーマ（ライト／ダーク／紺）のトーンを維持します。テーマは `data-theme` 属性1か所で切り替え、色は全テーマで同じ名前の変数を使います。テーマごとに変数を増やしません。
- 枠線や罫線での区切りは最小限にし、背景・面の色のコントラスト差で UI の境界を分けます。ペイン・パネル・診断面の罫は外して面色差で分ける形で適用済みです（一覧項目の左罫など状態を示す線と、入力欄・フォーカスの境界は残します。詳細は [docs/design-system.md](docs/design-system.md) の「境界設計」）。

## 横断ルール

### 色はトークンにだけ書く

色リテラル（16進数、`rgb()` 等の関数、名前色）はテーマ定義ブロック（`:root` / `:root[data-theme="dark"]` / `:root[data-theme="navy"]`）の中にだけ置きます。部品の規則は `var(--…)` で参照します。`transparent` と `currentColor` は色の指定ではないため例外です。

### カーソルはリンクだけ

ポインターカーソルはハイパーリンクだけに使います。コントロール部品（ボタンなど）には `cursor: pointer` を付けません。リンクはブラウザの既定でポインターになるため、明示する必要もありません（PR #74 で確立）。

### モーション

適度なアニメーションを入れる前提です。UI・CSS・モーション実装時は `modern-web-guidance`（`motion` / `animate-element-entry-exit` / `natural-interactions`）を先に参照し、compositor 優先（`transform` / `opacity` など）と `prefers-reduced-motion` 対応を必須とします（2026-12-23 tantan 決定）。

## 採用した基準と外した選択肢

| 判断 | 採用した案 | 外した選択肢と理由 |
|---|---|---|
| CSS lint の方式 | Python スクリプト `scripts/check-design-css` ＋ `unittest`（`scripts/tests/test_check_design_css.py`） | stylelint の導入。npm 依存が増え、`vp check` は TS 側だけが対象で既存流儀からも外れるため。検査は色リテラル直書きとカーソル基準の2件に絞れる |
| コントラスト基準 | 主要ペアに WCAG AA（通常文字 4.5:1、本文基調の組み合わせは 7.0:1）を適用 | 全ペアへの AAA（7.0:1）一律適用。補助テキストやアクセント色まで 7.0 を課すと現行トーンの変更が前提になり、本 Issue の「見た目は変えない」に反するため |
| 対象ペアの範囲 | 読む文字色とその背景（本文／補助／アクセント／状態色の面など） | `--border` の罫線と `rgba()` ハイライト。罫線は文字ではなく装飾で、境界は面色のコントラスト差で分ける原則（下記）とも重なる。ハイライトは背景との合成で見え方が決まり単独の比が定まらないため対象外。選択色 `--review-*` 等の状態の判別は色以外の手がかり（線種・バッジの文字）と合わせて docs/design-system.md の検証記録で担保する |
| カーソル検査の範囲 | `cursor: pointer` は `a` 要素を基点とするセレクタでのみ許す | コントロール部品の一覧を手で列挙する方式。部品が増えるたびに一覧の更新漏れが起き、リンクだけ許可という基準を直接表せないため |

## 検証

- `scripts/check-design-css` が、テーマブロック外の色リテラル直書き、リンク以外への `cursor: pointer`、主要ペアのコントラスト比不足を検出します。フィクスチャを使った unittest（`scripts/tests/test_check_design_css.py`）で検出できることを証明しています。
- lint とテストは `mise run design:check` と `mise run test` から実行され、どちらも `mise run validate`（CI と同じ入口）に配線されています。

新しい色や部品を足すときは、まず docs/design-system.md のトークン表と部品表へ足し、値の変更後 `mise run validate` が通ることを確認してください。
