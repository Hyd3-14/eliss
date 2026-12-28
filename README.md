# Eliss

正式な記録を Git に置く Typst 論文の執筆とレビューのためのプラットフォーム。当面の主な対応対象は Typst で、`.tex` はブラウザ内でのコンパイルに対応する。LaTeX 向けのレビュー対応と入力支援は対象外とする（[ロードマップ](docs/roadmap.md)の「対象外」を参照）。

論文（Thesis）を、エリート（Elite）のようにサクサク書いて回せるようにする、が名前の表向きの由来。本当の由来は「赤ペン → 赤髪のエリス」である。

## 解きたい問題

- Overleaf の公式 Git 連携はファイルの出入り口にすぎず、Git 側から取り込むとコメントや変更履歴が消えたり位置がずれたりする恐れがある。ブランチも使えない。
- Git 完全対応、LaTeX プレビュー、レビュー、AI エージェント対応を全部満たす既存ツールは無い。
- 研究室では、指導教員が学生全員分のレビュー状況を1か所で見る手段が無い。

## ゴール

自分の論文 repo を、正式な記録は Git に置いたまま、ブラウザのプレビューとアンカー付きコメントで先生と往復できて、CLI と AI エージェントからも同じ repo を触れる状態にする。

成功の判定:

- 先生との添削ラウンドが1往復、コメントを壊さずに回る。
- 本文を編集しても、コメントが引用文アンカーで追従する。
- エージェントが CLI でコンパイルとコメント取得をできる。

やらないこと:

- 同時編集（リアルタイム同期）の自作。
- 自前のアカウント登録・パスキー・独自 DB によるチーム管理（クラウド保存・共有は最小権限の GitHub App に委譲する）。
- Word 対応。

## 設計の要点

- コアは CLI、UI は薄い皮。正式な記録は repo だけに置き、DB を持たない。
- コメントは repo 内の sidecar（`.review/` に1スレッド1 JSON）で持ち、アンカーは対象ファイル、引用文、前後文脈とする。仕様として公開し、他のツールの対応を許すことを狙う。
- コアの機能は全部 CLI サブコマンドと `--json` 出力で揃える。MCP はその薄い変換層として後から被せる。
- 機能は3層に分ける。配布（プロジェクト作成、テンプレ配布、メンバー編成）、執筆とレビュー、ダッシュボード（レビュー状況が主役。文字数やコミット数は出さない）。

設計の背景は [設計メモ（2026-12-07）](docs/2026-12-07-design.md) にある。メモは当時の記録で、LaTeX 前提の記述は 2026-12-09 の決定で置き換えられている。現行の前提と段階は [ロードマップ](docs/roadmap.md) を正とする。

## 段階

段階（Stage 0〜4）ごとの内容と完了判定は [ロードマップ](docs/roadmap.md) にある。この README には複製しない。

## 状態

実装に着手済みで、次の2つが動く。段階の進み具合と次の一手は [ロードマップ](docs/roadmap.md) の「現在地」「次の一手」を見る。

- Web エディタ v0（`web/`）: 公開済み（https://eliss-web.hyd3-14.workers.dev/）
- レビュー形式 v0 の共通実装と CLI・MCP サーバー（`packages/review-core`）

## Web エディタ

ブラウザで動く Typst エディタ（`.tex` のコンパイルにも対応）が `web/` にある。左で原稿を編集すると、ブラウザ内でコンパイルして右に PDF プレビューを出す。開発とデプロイの手順は `web/README.md` を参照する。

## レビュー形式と CLI

コメントを repo 内の sidecar（`.review/`）に持つ形式の仕様は [レビュー形式の仕様](docs/review-format.md) に置く。実装は TypeScript の共通パッケージ `packages/review-core` に1つだけあり、Web エディタ、CLI、MCP サーバーが同じ関数を呼ぶ。サンプル原稿は `examples/` にある。

CLI と MCP サーバーは Node.js 22.18 以上で、ビルドも追加の依存もなく動く（Node.js の型除去で `.ts` をそのまま実行する）。下の例は Eliss の repo の直下で実行する。別の場所から使うときは、`packages/review-core/src/cli.ts` を絶対パスで指定する。

コメントをまとめて読むには、`.review/` から Markdown を書き出して GitHub の画面で開く。

```sh
node packages/review-core/src/cli.ts --project examples/sample-paper export --out REVIEW.md
```

投稿や提出の前には、基準にする commit かタグより後の修正対照表を作り、提出前検査を通す。

```sh
node packages/review-core/src/cli.ts --project <論文repo> report --since <tag> --format typ
node packages/review-core/src/cli.ts --project <論文repo> preflight --max-pages 8
# SCIS: 8ページ以内・1.5MB以内・しおりと注釈なし
node packages/review-core/src/cli.ts --project <論文repo> preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline
```

## AI エージェントからの利用（MCP）

`context` は、1スレッドのコメント、本文の前後、同じファイルの他の未対応スレッドをまとめて返す。

```sh
node packages/review-core/src/cli.ts --project <論文repo> --json context <thread-id> --lines 20
```

stdio の MCP サーバーは `packages/review-core/src/mcp.ts` で、`--project` に指定した論文 repo だけを読み書きする。Node.js 22.18 以上が必要で、追加の依存は無い。下の例のパスは絶対パスに置き換える。

Claude Code（論文 repo の `.mcp.json`）と Antigravity（`~/.gemini/config/mcp_config.json`）は同じ形で書く。

```json
{
  "mcpServers": {
    "eliss-review": {
      "command": "node",
      "args": ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
    }
  }
}
```

Codex の設定は JSON ではなく TOML（`~/.codex/config.toml`）で書く。

```toml
[mcp_servers.eliss-review]
command = "node"
args = ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
```

孤児の再アンカー候補は `review_reanchor_candidates` で取得できる（付け直しは CLI の `reanchor`）。返信と追加の `author` を省くと、`git config user.email` を `.review/authors.json` で引く（[レビュー形式の仕様](docs/review-format.md)）。

## Baseline

このリポジトリは [Hyd3-14/repo-template](https://github.com/Hyd3-14/repo-template) の baseline を Copier で取り込んでいる。共通 baseline の変更は `copier update` で取り込む。生成時の回答は `.copier-answers.yml` に記録されている（手で書き換えないこと）。共通仕様は `docs/operations/repo-baseline.md` を基準にし、リポジトリ固有の手順はこの README と `docs/` へ追記する。
