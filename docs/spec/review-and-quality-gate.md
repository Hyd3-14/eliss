# レビューと品質ゲート（Review & Quality Gate）

`.review/` を使った疎結合 AI ループ、Suggestion / Rebuttal の運用、提出前検査（`preflight`）と共通 Linter / 論文 Skill による品質ゲートを定義します。

データ構造・再アンカー手順・CLI オプションの詳細は管理元である [`docs/review-format.md`](../review-format.md) と [`schema/review.schema.json`](../../schema/review.schema.json) を参照してください。この文書では重複定義を避け、プロダクトとしての流れと品質ゲートの方針を定めます。

## `.review/` 疎結合 AI ループ

Eliss は Agent 実行機能を持たず、次のループで人間と外部 AI Agent をつなぎます。

```
PDF 上でコメント・Suggestion 作成（先生 / 共著者）
  → .review/threads/<id>.json に保存（Git 記録）
  → 外部 Agent が CLI --json / MCP で context を取得
  → Agent が本文修正案または reply --suggestion を返す
  → 学生が Web UI で差分を確認して 1 クリック採用（または却下・返信）
  → preflight と report --since で提出前確認
```

### 実装済みの土台（2026-12-25 時点）

- 1 スレッド 1 JSON のサイドカー形式（`.review/threads/thr-*.json`）、引用文アンカー（`TextQuoteSelector`）＋任意ラベルアンカー（`label`）
- LaTeX（`.tex`）でもテキストアンカーによる PDF コメント・`.review/` スレッド・AI Suggestion 採用に対応（複雑な独自マクロ展開や数式内部の厳密な SyncTeX 追従は対象外）
- 孤児コメントの再アンカー候補提示（人が選んで付け直す。自動付け直しはしない）
- 指摘種別（`kind`: `typo` / `phrasing` / `logic` / `citation` / `question`）とブロッカー属性（`blocking`）
- 修正案（`suggestion`）の 1 クリック採用（Web UI および CLI）
- `context --json` と stdio MCP サーバー（`packages/review-core/src/mcp.ts`）
- `.review/` の読み書き・アンカー解決・再アンカー・修正案の採用・preflight 判定を TypeScript の共通パッケージ `packages/review-core` に集約し、Web・CLI・MCP サーバーが同じ実装を呼ぶ（[#157](https://github.com/Hyd3-14/eliss/issues/157)）
- `export`（`REVIEW.md` 書き出し）、`report --since`（修正対照表）、`preflight`（提出前検査）

## Suggestion（修正案）

- 先生・共著者・AI Agent のいずれも、対象スレッドに `suggestion`（引用文 `anchor.exact` の置換案、空文字は削除案）を付けられます。
- 学生は Web UI 上で変更前（`−`）と変更後（`+`）を色以外の手がかり（打ち消し線と記号）でも区別したうえで、1 クリックで採用できます。
- 採用時は本文の引用文を置換し、スレッドを `resolved` へ進め、`position` を更新します。元の指摘意図を残すため `anchor` は書き換えません。
- 引用文を一意に指せないとき（`orphaned`、ラベルアンカーで引用文位置が一意でない、`suggestion_for` が現在の `anchor.exact` と異なる）は採用ボタンを無効化し、理由を示します。

## Rebuttal（修正対照表とやり取り）

- 査読や先生の添削に対する応答（Rebuttal）は、スレッドの返信と `report --since <commit|tag>` の修正対照表で組み立てます。
- 解決済みスレッドへ返信が追加された場合は、状態を自動で `open` に戻し、見落としを防ぎます。
- 修正対照表は `md` / `typ` / `tex` / `json` 形式で書き出せ、基準点以降に作成または解決・追記されたスレッドの指摘内容・対応内容・対象ファイル・差分行をまとめます。
- 提出時の確認物として再生成できる控えであり、記録の管理元は常に `.review/` のままにします。

## Preflight × 共通 Linter / Skill 品質ゲート

先生へ提出する前に、最低限の品質を自動で保証する二層構成のゲートを方針とします。

### 第 1 層: 構造・提出要件ゲート（`preflight`・実装済み）

`node packages/review-core/src/cli.ts --project <dir> preflight --max-pages <N>` が次を検査し、1 件でも NG なら終了コード `1` を返します（`.review/` は書き換えません）。

- 未対応コメント（`blocking` 件数つき）
- 孤児コメント
- 未解決参照（参照とラベル・文献キーの突き合わせ、本文の `??`、LaTeX `.log`）
- ページ上限（`--max-pages` 指定時）
- PDF 容量の上限（`--max-size-mb <MB>` 指定時。1MB は 1,000,000 バイト。SCIS の 1.5MB など）
- しおり（アウトライン）・注釈（リンク等）の禁止（`--forbid-outline` 指定時。どちらかが PDF にあれば NG）

※現状の `preflight` はコンパイルを行わず、`open` / `orphaned` / `references` / `pages` / `size` / `outline` のみを検査します（ページ数・容量・しおり・注釈は `--pdf`、既定 `main.pdf` から読み取ります）。ビルド警告 0 の判定連携は未実装です。Web UI の提出前チェック（`PreflightDialog`）は、ページ上限に加えて PDF 容量の上限を入力して確認できます（しおり・注釈の検査は CLI のみ）。

### 提出テンプレート

新規プロジェクトの作成時に、提出先の体裁に合わせた Typst テンプレートを選べます（Web の `web/src/templates/`）。体裁の寸法は暫定値を含むため、提出前に最新の投稿案内と照合します。

| テンプレート | 体裁 | 提出前検査 |
| --- | --- | --- |
| CSS | A4・余白（上 22mm / 下 25mm / 左右 17mm）・2段組・ヘッダ／フッタなし・和英題目と和英あらまし・本文 8 ページ＋付録 5 ページ | `--max-pages 13` |
| SCIS | A4・2段組・8 ページ以内・PDF 1.5MB 以内・しおり／注釈なし | `--max-pages 8 --max-size-mb 1.5 --forbid-outline` |

> Typst は `@ラベル` の参照・`@キー` の引用・`#link`・`#footnote` が PDF のリンク注釈を作り、`show` ルールでは消せません。SCIS のように注釈を禁じる提出では、これらを使わずに書きます。見出しのしおりは `#set heading(bookmarked: false)` で止められます。

### 第 2 層: 文章・論文品質ゲート（共通 Linter / Skill・方針）

Eliss 専用に検査ルールを抱え込まず、既存の共通基盤を再利用できる設計にします。

- **再利用先**: `Hyd3-14/lint-configs` の設定や共通論文 Skill のルール群
- **主な検査観点**:
  - `textlint`（日本語・英語の文体・読みやすさ）
  - 表記ゆれ・用語統一
  - 未参照図表・参照切れ
  - 参考文献（`.bib`）の整合（未引用キー、欠落キー、書式）
- **共通利用の実行面**: 同じルールセット・設定を次の 3 か所から呼べるようにします。
  1. ローカル CLI（執筆者・外部 Agent の事前確認）
  2. CI（GitHub Actions での提出・PR ゲート）
  3. Web UI（提出前チェックの結果表示・該当箇所へのジャンプ）

> 未決定事項: Web 側（ブラウザ WASM 内）でどこまで `textlint` 等を直接実行し、どこからを CI / ローカル CLI 実行の結果表示に委ねるかは、バンドルサイズと応答速度を測って後続の Feature Issue で決めます。
