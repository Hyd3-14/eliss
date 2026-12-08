# AGENTS

Eliss（Git を正本にした LaTeX 論文の執筆とレビューのためのプラットフォーム）の開発リポジトリ。現在は設計段階で、実装の着手は卒業論文の後を想定する。設計の正本は `docs/2026-12-07-design.md`、段階と完了判定は `docs/roadmap.md`。

- このリポジトリは Hyd3-14/repo-template から Copier で生成した baseline を使う。baseline file の更新は `copier update` で取り込み、`.copier-answers.yml` は手で書き換えない。

- 特別な指定がない限り、Issue、PR、commit本文、docsは日本語で書く。
- 秘密情報、個人情報、認証情報、session、履歴、cacheなどのruntime stateをcommitしない。
- 無関係な変更を混ぜず、所有者不明の既存変更を上書き・削除・stageしない。
- GitHub Actionsは各jobに必要最小限の`permissions`と`timeout-minutes`を明示し、外部Actionはfull SHA、checkoutでは`persist-credentials: false`を使う。
- GitHub contextの値をshellへ渡すときはstep-level `env:`を介し、shell内では環境変数をquoteする。静的なAction inputは`with:`に置く。
- repo固有のbuild、test、release手順は生成先repoのdocsへ追加する。
- PR作成時は、変更内容と関連Issueを確認して`review:*` labelを1つ付ける。迷う場合は上位の分類にし、変更ファイルの種類だけで`review: routine`へ下げない。基準は[`docs/operations/repo-baseline.md`の「レビュー要求label」](docs/operations/repo-baseline.md#レビュー要求label)を参照する。
- 開発toolとtaskはmiseで管理する。変更時は`mise run validate`を実行する。
