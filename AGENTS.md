# AGENTS

Eliss（正式な記録を Git に置く Typst 論文の執筆とレビューのためのプラットフォーム）の開発リポジトリ。当面の主な対応対象は Typst で、`.tex` はブラウザ内コンパイルに加え、テキストアンカーによる PDF コメント・`.review/` スレッド・AI Suggestion 採用に対応する（複雑な独自マクロ展開・数式内部の厳密な SyncTeX 追従・LaTeX 向けの入力支援は対象外）。Web エディタ v0（`web/`）は公開済み、レビュー形式 v0 の共通実装と CLI・MCP サーバー（`packages/review-core`）もある。設計と仕様の索引は [`docs/README.md`](docs/README.md)（領域別 SSoT は `docs/spec/`）、現行の前提、段階、完了判定は [`docs/roadmap.md`](docs/roadmap.md)、残作業と進捗は [GitHub Milestones](https://github.com/Hyd3-14/eliss/milestones) を基準とする。設計の背景は `docs/2026-12-07-design.md` にあるが、2026-12-07 時点の記録で、LaTeX 前提の記述は 2026-12-09 の決定で置き換えられている。

- 開発は SSoT 駆動・BDD 駆動の 3 ルール（着手前突き合わせ・設計変更時の SSoT 先行更新・BDD シナリオと E2E テスト名の対応）に従う。管理元は [`docs/README.md`](docs/README.md)。

- このリポジトリは Hyd3-14/repo-template から Copier で生成した baseline を使う。baseline file の更新は `copier update` で取り込み、`.copier-answers.yml` は手で書き換えない。

- 特別な指定がない限り、Issue、PR、commit本文、docsは日本語で書く。
- 秘密情報、個人情報、認証情報、session、履歴、cacheなどのruntime stateをcommitしない。
- 無関係な変更を混ぜず、所有者不明の既存変更を上書き・削除・stageしない。
- GitHub Actionsは各jobに必要最小限の`permissions`と`timeout-minutes`を明示し、外部Actionはfull SHA、checkoutでは`persist-credentials: false`を使う。
- GitHub contextの値をshellへ渡すときはstep-level `env:`を介し、shell内では環境変数をquoteする。静的なAction inputは`with:`に置く。
- repo固有のbuild、test、release手順は生成先repoのdocsへ追加する。
- `.github/`配下のIssue Form（`bug_report.yml`、`feature_request.yml`、`config.yml`）と`pull_request_template.md`は、外部コントリビュータ向けの英語テンプレートとして配置する。`Hyd3-14`がローカルの`repo-pr` / `repo-issue`で日本語規約チェックを通すときは、`repo-pr --template ~/.agents/templates/github/pull_request_template.md`および`repo-issue --template-dir /nonexistent`（`Hyd3-14/ci`の既定フォームへフォールバック）を指定する。`pr-writing-check.yml`（`only_actor: Hyd3-14`・`template_path: .ci-writing-checkers/.github/pull_request_template.md`）と`issue-writing-check.yml`（`only_actor: Hyd3-14`・`if: github.event.issue.user.login == 'Hyd3-14'`・`template_dir: .ci-writing-checkers/.github/ISSUE_TEMPLATE`）は適用済み。
- PR作成時は、変更内容と関連Issueを確認して`review:*` labelを1つ付ける。迷う場合は上位の分類にし、変更ファイルの種類だけで`review: routine`へ下げない。基準は[`docs/operations/repo-baseline.md`の「レビュー要求label」](docs/operations/repo-baseline.md#レビュー要求label)を参照する。
- 開発toolとtaskはmiseで管理する。変更時は`mise run validate`を実行する（`packages/review-core`の型検査とテストを含むため、初回はrepo直下で`pnpm install`を実行しておく）。
