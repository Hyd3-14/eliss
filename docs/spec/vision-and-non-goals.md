# ビジョンと非目標（Vision & Non-Goals）

Eliss の存在意義、他ツールとの差別化、明確にやらないこと（Non-Goals）、日英グローバル公開の前提を定義します。

## North Star

> GitHub で世界からスターを集めつつ、自分の研究室で主流になって論文執筆も先生の添削も圧倒的に楽にする。

この目標を同時に成立させるため、「仕様の公開と軽量な体験による外部からの採用しやすさ」と「自分の研究室で毎週回る実用性」の両方を設計判断の軸にします。

## ポジショニング

Eliss は組版 PDF を見ながら執筆・選択コメント・AI の Suggestion の 1 クリック採用まで行える、論文専用の執筆・添削環境です。正式な記録は Git リポジトリ（本文と `.review/`）だけに置き、アプリ側に独自のデータベースを持ちません。

### 隣接ツールとの差別化

| 対象 | 得意領域 | Eliss との違い |
| --- | --- | --- |
| ADE（Orca / T3Code / Rex など） | Agent の起動・並列実行、ターミナル・worktree 管理、コード編集 | Eliss は Agent を内蔵せず、組版 PDF と論文レビュー体験に集中します。Agent とは `.review/` + CLI + MCP で疎結合につながります |
| GitHub PR レビュー | ソースコードの行差分レビュー、CI、マージ管理 | 論文の査読・添削では行差分だけでなく組版 PDF 上の図表・数式・段落を見て指摘する必要があります。Eliss は PDF 選択コメントと引用文アンカーで編集に追従します |
| Overleaf / typst.app | ブラウザ執筆とリアルタイム同時編集 | サービス内にレビュー履歴が閉じず、Git のブランチ・履歴・CI・外部 AI Agent と同じリポジトリをそのまま扱えます |

## Non-Goals（明確にやらないこと）

範囲の膨張を防ぎ、論文コックピットとしての軽さと信頼性を保つため、次を Non-Goal とします。

1. Agent 実行機能の内蔵: チャット UI や Agent の実行基盤は重く、ADE の領域です。Eliss は Agent を内蔵せず、`.review/` 形式・CLI（`packages/review-core/src/cli.ts`）・stdio MCP サーバー（`packages/review-core/src/mcp.ts`）による疎結合連携に徹します。
2. フル機能 Git クライアント: `rebase`、`cherry-pick`、複雑なブランチグラフ操作、コンフリクトの細粒度エディタは持ちません。UI で扱う Git 操作は最小 3 操作に絞ります（詳細は [files-git-and-distribution.md](files-git-and-distribution.md)）。
3. リアルタイム同時編集（CRDT / OT）の自作: 個人開発の範囲を超えるため、同期編集の自作は行いません。
4. アカウント基盤の自作: 自前のアカウント登録・パスキー・独自 DB によるチーム管理は持たず、クラウド保存・共有は最小権限の GitHub App に委譲します。
5. Word 対応: `.docx` の編集・組版・レビューは対象外とします。
6. LaTeX 向けの入力支援と高度な組版追従: 主対象は Typst です。`.tex` は retex WASM によるブラウザ内コンパイルに加え、テキストアンカーによる PDF コメント・`.review/` スレッド・AI Suggestion 採用にも対応します。一方で、LaTeX 向けの入力支援や、複雑な独自マクロ展開・数式内部の厳密な SyncTeX 追従は対象外とします（現状と経緯は [`docs/roadmap.md`](../roadmap.md)）。
7. キーマップ・ショートカット設定を超えるエディタの多機能化: エディタは最小限に保ち、機能の数では競いません。広げるとしても Vim / Emacs のキーマップ設定までです。

## 疎結合アーキテクチャの境界

- コアは仕様と CLI、Web UI は薄い皮: 正式な記録は Git リポジトリ内の原稿と `.review/` に置きます。
- Agent との接続面: 外部の Agent（Claude Code、Codex、Antigravity など）は CLI `--json` または MCP 経由で `.review/` の読み書き・文脈取得（`context`）・再アンカー候補取得・提出前検査（`preflight`）を行います。
- 勝ち筋の置き場: アプリ機能そのものではなく、W3C Web Annotation の `TextQuoteSelector` に寄せた `.review/` 仕様と CLI 仕様を外部へ公開できる形に保ちます。

## 日英グローバル対応（公開面）

GitHub で世界から使われることを前提に、公開面の言語方針を次のとおり定めます。

- 公開面は英語ファースト: GitHub の `README.md`、OGP、ログイン不要の公開デモ、`.review/` 仕様の対外向け文書は英語を既定とし、日本語版は `README.ja.md` などで併設します。
- リポジトリ内の開発運用: 既存の `AGENTS.md` のとおり、Issue・PR・commit 本文・開発用 `docs/` は日本語で運用します。
- ユーザー向け文言の制約: ユーザーに見せる UI 文言・ヘルプ・案内文では「正本」という語を使いません（代わりに「元の記録」「Git 上の記録」「管理元」など平易な言葉を選びます）。

> 現状（2026-12-29 時点）: `README.md` は英語ファーストへ刷新済みで、`README.ja.md` と相互リンクしています。`web/index.html` の `<title>` / `description` / OGP メタ情報および英語 OGP 画像（`web/public/og.png`）も更新し、`https://eliss.hyd314.com/` で公開デモを稼働させています（UI 側の i18n は [ux-and-onboarding.md](ux-and-onboarding.md) を参照）。
