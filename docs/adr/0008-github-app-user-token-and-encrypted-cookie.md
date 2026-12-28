# GitHub App のユーザーアクセストークンと暗号化 Cookie セッションで Git 連携する

Stage 2 の Git 連携（[#9](https://github.com/Hyd3-14/eliss/issues/9)、2026-12-27 / 2026-12-28 `@Hyd3-14` 承認コメント）では、本番 `eliss-web` を Cloudflare Access なしの公開デモとして運用しつつ、クラウド保存・共有を最小権限の **Public GitHub App**（1 リポジトリ選択、`Contents: Read and write`・`Metadata: Read-only`）へ委譲する。本番公開前には [#159](https://github.com/Hyd3-14/eliss/issues/159) でハイブリッドライセンス境界（`.review/`・CLI・MCP = MIT、Web 本体 = AGPL-3.0-or-later）を適用する。サーバー層（Cloudflare Workers + Hono、`/api/*`）は DB を持たない薄い中継層とし、認証には GitHub App のユーザーアクセストークン（PKCE 付き全画面リダイレクト）と AES-GCM 暗号化 Cookie セッション（`__Host-eliss_session`、`Secure`・`HttpOnly`・`Path=/`・`SameSite=Lax`）を使う。

Web の編集保存は従来どおり IndexedDB のローカル作業コピーに対する 400ms 自動保存に留め、`ProjectRecord.remote` で GitHub リポジトリと紐づけたうえで、利用者が明示したときだけチェックポイント保存（1 commit）を行う。チェックポイント保存時に `baseCommit` が先頭と一致しない場合はサーバー側でマージせず `409` を返し、クライアント側で開いたときと同じ取り込み処理へ流す。

## 却下した選択肢

- **自前のアカウント登録・パスキー＋独自 DB**: Non-Goal「アカウント基盤の自作」「DB レス」に反し、運用負荷と漏洩リスクが増えるため採らない。
- **Installation Access Token による bot 名義 commit**: Worker に App の秘密鍵（RS256 署名用）を置く必要があり、かつインストール先の全リポジトリへ届くため、サーバー側で権限確認を 1 か所でも漏らすと他人のリポジトリへ書けてしまう（confused deputy）。ユーザーアクセストークンなら GitHub 側が利用者と App 双方の権限積集合を保証し、commit も利用者本人名義になるため、MVP では Installation Access Token を発行しない。
- **400ms 自動保存の直接 commit**: GitHub の二次 rate limit（コンテンツ作成系のおおむね 80 回/分・500 回/時）に即座にあたり、意味のある単位で残すチェックポイント保存の方針とも矛盾する。また `contents: write` のみではリポジトリの作成・改名・削除に対応できないため、`ProjectRepository` を `GitHubRepository` へ差し替える案は採らない。
- **popup 方式の OAuth**: 本番は `Cross-Origin-Opener-Policy: same-origin`（[ADR 0005](0005-cross-origin-isolation.md)）を付けており、`github.com` を開いた popup との間で `window.opener` が切断されて `postMessage` で結果を返せない。そのため全画面リダイレクトとし、遷移前に IndexedDB への保存完了を待って下書きを守る。

## 結果とリスク

- **利点**: サーバーに DB や App 秘密鍵を持たず、トークンが届く範囲も対象決定後の `repository_id` 指定により 1 リポジトリへ絞れる。未ログイン時は従来どおり IndexedDB のみで完結する。
- **制約とリスク**: リポジトリ選択は GitHub 側画面での利用者操作であり Eliss から強制できないため、`repository_selection: all` の場合は接続画面で警告案内する。`repository_id` による 1 リポジトリ制限は対象決定後のトークン交換に適用され、リポジトリ一覧取得前のトークンは絞らない。また、ユーザーアクセストークンは 8 時間で失効する（refresh token は並行リクエスト時の競合失効を避けるため MVP では保持せず、期限切れ時は `401` から再接続へ誘導する）。`409` 衝突時は行単位マージエディタを持たず、変更パスが重なる場合のみ「GitHub の版を取り込み、自分の変更は新しいローカルプロジェクトへ退避する」か「キャンセル」の 2 択とする。
