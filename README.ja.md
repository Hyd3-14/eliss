<div align="center">
  <a href="https://eliss.hyd314.com/">
    <img src="web/public/favicon.svg" width="72" height="72" alt="Eliss" />
  </a>

  <h1>Eliss</h1>

  <p><strong>論文を Git で書き、PDF の上でそのまま添削する。</strong></p>
  <p>ブラウザ完結の Typst / LaTeX 組版、編集に追従する <code>.review/</code> コメント、GitHub 任意同期、AI エージェント向け CLI / MCP 連携を独自 DB なしで扱う論文執筆・レビュー環境です。</p>

  <p>
    <a href="https://eliss.hyd314.com/"><strong>公開デモを試す（ログイン不要）</strong></a>
    &middot;
    <a href="README.md">English</a>
    &middot;
    <a href="docs/review-format.md"><code>.review/</code> 仕様</a>
    &middot;
    <a href="NOTICE">ライセンス（MIT + AGPL-3.0）</a>
  </p>
</div>

https://github.com/user-attachments/assets/00769a20-d4a3-4f3b-846c-dc428dafdc14

> 当面の主な対応対象は Typst です。`.tex` は `retex` WASM によるブラウザ内コンパイルに加え、テキストアンカーによる PDF コメント、`.review/` スレッド、AI Suggestion の採用に対応しています。複雑な独自マクロ展開や数式内部の厳密な SyncTeX 追従、LaTeX 向けの入力支援は対象外です（[ロードマップ](docs/roadmap.md)の「対象外」を参照してください）。`amsmath`・`graphicx`・`siunitx`・`mhchem`・`tikz` などの科学論文向けパッケージは、同じ origin のミラー（TeX Live の 109 パッケージ）から配信しています。この範囲外のパッケージと、XeTeX 専用（`xeCJK`）や pLaTeX 専用のパッケージは使えません。Typst の `@preview/*` パッケージはブラウザ版では未対応です。

論文（Thesis）をエリート（Elite）のように軽快に書いて回せるようにする、というのが名前の表向きの由来です。本当の由来は「赤ペン → 赤髪のエリス」です。

> [!NOTE]
> **メンテナンス状況**: 1人で開発している個人プロジェクトです。現在は卒業論文の執筆中のため、Issue と PR は時間が取れるときに対応します。返信まで数週間かかることがあります。脆弱性の報告は優先します（[`SECURITY.md`](SECURITY.md)）。公開デモはすぐ試せます。返信を待たずに、[ライセンス](NOTICE)（MIT + AGPL-3.0）の範囲で fork して構いません。

## 特徴

- 正式な記録は Git リポジトリのみ（DB レス）: 原稿・素材・コメント（`.review/threads/*.json`）をリポジトリ内に置きます。独自 DB やサービス側への閉じ込めはありません。
- 組版はブラウザ内: Eliss のサーバーに原稿を保存しません。保存先は自分のブラウザと自分の GitHub リポジトリだけです。Typst（`typst.ts`）と LaTeX（`retex` WASM）をブラウザ内でコンパイルし、右ペインに PDF を表示します。
- 編集に追従するアンカー付きレビュー: エディタまたは PDF 上で範囲選択してコメントできます。引用文と前後文脈のアンカー（`.review/`）で本文編集に追従し、孤児になったスレッドには再アンカー候補を出します。
- AI エージェント連携（CLI + MCP）: チャット UI は内蔵せず、`--json` CLI と stdio MCP サーバー（`packages/review-core/src/mcp.ts`）で Claude Code / Codex / Antigravity などと疎結合に連携します。
- 修正対照表（Rebuttal）と提出前検査: `report --since <tag>` で修正対照表を作り、`preflight` でページ数や容量、しおり・注釈の制約を検査できます。
- 公開デモと GitHub App 任意同期（Stage 2）: [公開デモ（`https://eliss.hyd314.com/`）](https://eliss.hyd314.com/)は Cloudflare Access なしで稼働しており、ログイン不要のままブラウザのローカル保存（IndexedDB / `localStorage`）で試せます。最小権限の GitHub App（1 リポジトリ選択、`Contents: Read and write`・`Metadata: Read-only`）による任意同期も、Worker API（`web/worker/api.ts`、`/api/*`）とエディタ UI（チェックポイント保存・409 衝突退避・ローカル下書き昇格・空リポ初回作成・MCP 設定 1 クリックコピー）まで統合済みです。セルフホストで GitHub 連携を有効にする場合は、環境変数（`GITHUB_CLIENT_ID`・`GITHUB_CLIENT_SECRET`・`SESSION_KEY`、およびリポジトリ追加リンク用の任意変数 `GITHUB_APP_SLUG`）を設定します。

## 現在動く主な機能

| 領域 | 内容 |
| --- | --- |
| エディタ・PDF プレビュー | Typst / LaTeX ブラウザ内コンパイル、PDF.js ビューワ（段落単位の選択・コピー対応）、CodeMirror 5 言語シンタックスハイライト、軽量 Markdown プレビュー、モバイル 1 カラム画面 |
| テンプレート・素材 | 複数ファイル管理、画像（PNG / JPEG / SVG / GIF / WebP）・`.bib` 取り込み、カスタムテンプレート保存・管理と JSON 書き出し／読み込み |
| レビュー形式（`.review/`） | 1 スレッド 1 JSON、返信・解決・再オープン、指摘種別・ブロッカー属性、修正案（Suggestion）の差分表示と 1 クリック採用、孤児コメントの再アンカー候補 |
| CLI・MCP サーバー | ビルド不要の TypeScript（Node.js 22.18+）: `export`、`context --json`、`report --since`、`preflight`、`reanchor`、stdio MCP |
| GitHub App 任意同期（Stage 2） | Worker API・エディタ UI 統合済み（`/api/*`: Hono + GitHub App ユーザー認可 PKCE・AES-GCM 暗号化 Cookie セッション、チェックポイント保存・409 衝突退避・ローカル下書き昇格・空リポ初回作成・MCP 設定コピー）。セルフホスト時は `GITHUB_CLIENT_ID`・`GITHUB_CLIENT_SECRET`・`SESSION_KEY`（およびリポジトリ追加リンク用の任意変数 `GITHUB_APP_SLUG`）を設定します |

## 設計の要点

- コアは仕様と CLI で、Web UI は薄い層にしています。正式な記録はリポジトリだけに置き、独自 DB を持ちません。
- コメントはリポジトリ内の sidecar（`.review/` に 1 スレッド 1 JSON）で持ち、アンカーは対象ファイル・引用文・前後文脈とします。他ツールからも採用できるよう、MIT ライセンスで公開しています。
- 段階（Stage 0〜4）ごとの内容と完了判定は [ロードマップ](docs/roadmap.md) を基準にしています。初期設計メモは [設計メモ（2026-12-07）](docs/2026-12-07-design.md) にありますが、LaTeX 前提の記述は 2026-12-09 の決定で置き換えられています。

## ロードマップ

- 注力: 環境構築なしのブラウザ執筆と PDF レビューです。原稿の保存先は自分のブラウザと GitHub リポジトリで、Eliss のサーバーには保存しません。
- 全員が同じループ: 手元の Vim / VS Code、ブラウザの指導教員と共著者、AI エージェントが Git 経由で `.review/` を共有します。
- エディタ: 広げても Vim / Emacs のキーマップ設定までです。エディタの多機能化は追いません。
- 進捗と残作業: [Milestones](https://github.com/Hyd3-14/eliss/milestones)
- 段階と完了判定: [`docs/roadmap.md`](docs/roadmap.md)

## やらないこと

- 同時編集（リアルタイム同期）の自作
- Agent 実行基盤・チャット UI の内蔵
- 自前のアカウント登録・パスキー・独自 DB によるチーム管理
- フル機能 Git クライアント（UI はチェックポイント保存・比較・共有/提出に絞ります）
- Word（`.docx`）対応
- キーマップ・ショートカット設定を超えるエディタの多機能化
- LaTeX の複雑な独自マクロ展開、数式内部の厳密な SyncTeX 追従、および LaTeX 向けの入力支援

## レビュー形式と CLI

コメントをリポジトリ内の sidecar（`.review/`）に持つ形式の仕様は [レビュー形式の仕様](docs/review-format.md) に置いています。実装は TypeScript の共通パッケージ `packages/review-core` に 1 つだけで、Web エディタ、CLI、MCP サーバーが同じ関数を呼ぶ構成です。サンプル原稿は `examples/` にあります。

CLI と MCP サーバーは Node.js 22.18 以上で、ビルドも追加の依存もなく動きます（Node.js の型除去で `.ts` をそのまま実行します）。別の場所から使うときは、`packages/review-core/src/cli.ts` を絶対パスで指定してください。

```sh
# .review/ から Markdown を書き出す
node packages/review-core/src/cli.ts --project examples/sample-paper export --out REVIEW.md

# 1 スレッドのコメント・本文の前後・他の未対応スレッドを JSON で取得
node packages/review-core/src/cli.ts --project <論文repo> --json context <thread-id> --lines 20

# 基準 commit / タグ以降の修正対照表（Rebuttal）を作る
node packages/review-core/src/cli.ts --project <論文repo> report --since <tag> --format typ

# 提出前検査
node packages/review-core/src/cli.ts --project <論文repo> preflight --max-pages 8
# SCIS: 8ページ以内・1.5MB以内・しおりと注釈なし
node packages/review-core/src/cli.ts --project <論文repo> preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline
```

## AI エージェントからの利用（MCP）

stdio の MCP サーバーは `packages/review-core/src/mcp.ts` で、`--project` に指定した論文リポジトリだけを読み書きします。下の例のパスは絶対パスに置き換えてください。

Claude Code（論文リポジトリの `.mcp.json`）と Antigravity（`~/.gemini/config/mcp_config.json`）は同じ形で書きます。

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

Codex の設定は JSON ではなく TOML（`~/.codex/config.toml`）で書きます。

```toml
[mcp_servers.eliss-review]
command = "node"
args = ["/path/to/eliss/packages/review-core/src/mcp.ts", "--project", "/path/to/paper"]
```

孤児の再アンカー候補は `review_reanchor_candidates` で取得できます（付け直しは CLI の `reanchor` を使います）。返信と追加で `author` を省くと、`git config user.email` を `.review/authors.json` で引きます（[レビュー形式の仕様](docs/review-format.md)）。

## ローカル開発

Web エディタ（`web/`）の構成やデプロイ手順は [`web/README.md`](web/README.md) を参照してください。

```sh
pnpm install
pnpm --dir web dev
```

検証には次のコマンドを実行してください。

```sh
mise run validate
pnpm --dir web check
pnpm --dir web test:mount
pnpm --dir web build
```

## ライセンス

Eliss はハイブリッドライセンスを採用しています。

| 対象 | ライセンス | ファイル |
| --- | --- | --- |
| `packages/review-core/`、`skills/`、`schema/`、`docs/review-format.md`、`examples/` | MIT | [`packages/review-core/LICENSE`](packages/review-core/LICENSE) |
| `web/` およびその他のリポジトリ既定 | AGPL-3.0-or-later | [`LICENSE`](LICENSE) |
| 同梱フォント・アイコン | 各サードパーティライセンス | [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) |

適用境界の詳細は [`NOTICE`](NOTICE) を参照してください。

## Baseline

このリポジトリは [Hyd3-14/repo-template](https://github.com/Hyd3-14/repo-template) の baseline を Copier で取り込んでいます。共通 baseline の変更を取り込む手順は `copier update` です。生成時の回答は `.copier-answers.yml` に記録されています。このファイルは手で書き換えないでください。共通仕様の基準は [`docs/operations/repo-baseline.md`](docs/operations/repo-baseline.md) です。
