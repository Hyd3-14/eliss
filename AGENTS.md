# AGENTS

Eliss（正式な記録を Git に置く Typst 論文の執筆とレビューのためのプラットフォーム）の開発リポジトリ。当面の主な対応対象は Typst で、`.tex` はコンパイルのみ対応する（LaTeX 向けのレビュー対応と入力支援は対象外）。Web エディタ v0（`web/`）は公開済み、レビュー形式 v0 と CLI の試作（`tools/`）もある。設計と仕様の索引は [`docs/README.md`](docs/README.md)（領域別 SSoT は `docs/spec/`）、現行の前提、段階、完了判定、次の一手は [`docs/roadmap.md`](docs/roadmap.md) を基準とする。設計の背景は `docs/2026-12-07-design.md` にあるが、2026-12-07 時点の記録で、LaTeX 前提の記述は 2026-12-09 の決定で置き換えられている。

- SSoT 駆動・BDD 駆動の 3 ルール（詳細は [`docs/README.md`](docs/README.md)）:
  1. 着手前に、対象領域の `docs/spec/*.md` と既存 Issue・現状コードを突き合わせる（食い違いがあれば実装前に解消する）。
  2. 設計や仕様を変えるときは、コードより先に該当する `docs/spec/*.md`（必要に応じて `DESIGN.md`、`docs/design-system.md`、`docs/review-format.md`）を更新する。
  3. Feature Issue の BDD シナリオ（[`docs/bdd-issue.md`](docs/bdd-issue.md)）と E2E テスト名をそのまま対応させる。

- このリポジトリは Hyd3-14/repo-template から Copier で生成した baseline を使う。baseline file の更新は `copier update` で取り込み、`.copier-answers.yml` は手で書き換えない。

- 特別な指定がない限り、Issue、PR、commit本文、docsは日本語で書く。
- 秘密情報、個人情報、認証情報、session、履歴、cacheなどのruntime stateをcommitしない。
- 無関係な変更を混ぜず、所有者不明の既存変更を上書き・削除・stageしない。
- GitHub Actionsは各jobに必要最小限の`permissions`と`timeout-minutes`を明示し、外部Actionはfull SHA、checkoutでは`persist-credentials: false`を使う。
- GitHub contextの値をshellへ渡すときはstep-level `env:`を介し、shell内では環境変数をquoteする。静的なAction inputは`with:`に置く。
- repo固有のbuild、test、release手順は生成先repoのdocsへ追加する。
- Issue・PRを作成するときは`scripts/repo-issue` / `scripts/repo-pr`で本文を組み立て、`scripts/check-issue-body` / `scripts/check-pr-body` / `scripts/check-pr-title`の事前lintを通す（`## 変更点`のファイルツリーは`scripts/repo-pr tree`で生成する）。
- 画面のスクリーンショットなどの視覚証跡はPR本文へ添付せず、`scripts/repo-pr-screenshots`でPull Request Artifacts（`gh pr-artifact publish`）へ集約する。
- PR作成時は、変更内容と関連Issueを確認して`review:*` labelを1つ付ける。迷う場合は上位の分類にし、変更ファイルの種類だけで`review: routine`へ下げない。基準は[`docs/operations/repo-baseline.md`の「レビュー要求label」](docs/operations/repo-baseline.md#レビュー要求label)を参照する。
- 開発toolとtaskはmiseで管理する。変更時は`mise run validate`を実行する。
