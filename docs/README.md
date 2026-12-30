# ドキュメント索引（SSoT）

Eliss の設計と仕様の索引です。領域別 SSoT（Single Source of Truth）を `docs/spec/` に置き、既存の詳細仕様・ロードマップ・ADR と役割を分けて管理します。

## 領域別 SSoT 一覧

| 領域 | ファイル | 主な内容 |
| --- | --- | --- |
| ビジョン・非目標 | [spec/vision-and-non-goals.md](spec/vision-and-non-goals.md) | North Star、ADE / GitHub PR レビューとの差別化、Non-Goals、公開面の英語ファースト方針、疎結合境界 |
| UX・オンボーディング | [spec/ux-and-onboarding.md](spec/ux-and-onboarding.md) | ヘッダー 4 塊化、コメント × PDF 幅死守、ファイルツリー操作、モーション方針、日英 i18n、学生・先生最速オンボーディング |
| レビュー・品質ゲート | [spec/review-and-quality-gate.md](spec/review-and-quality-gate.md) | `.review/` 疎結合 AI ループ、Suggestion 採用、Rebuttal（修正対照表）、`preflight` と共通 Linter / Skill の品質ゲート |
| ファイル・Git・配布 | [spec/files-git-and-distribution.md](spec/files-git-and-distribution.md) | 保存境界、素材ファイル、最小 3 操作 Git UI、公開デモとライセンス境界、関連 Issue と新設 BDD Issue 候補の対応表 |

## SSoT 駆動・BDD 駆動の 3 ルール

機能追加・UI 改善・仕様変更のすべてで、次の 3 ルールを守ります。背景となる運用方針は SSoT 駆動開発の知見（単一巨大文書を避け、領域別 SSoT と索引で保守する）に基づきます。

1. 着手前の突き合わせ: 実装や Issue 細分化の前に、対象領域の `docs/spec/*.md` と既存 Issue・現状コードを突き合わせます。食い違いがある場合は実装へ進まず、どちらを正とするかを先に決めます。
2. 設計変更時は SSoT 先行更新: 仕様や振る舞いを変えるときは、コードより先に該当する `docs/spec/*.md`（必要に応じて `DESIGN.md`、`docs/design-system.md`、`docs/review-format.md`）を更新します。SSoT にない決定は実装へ持ち込みません。
3. BDD シナリオと E2E テスト名の対応: Feature Issue は [`docs/bdd-issue.md`](bdd-issue.md) の形式で振る舞い（Given / When / Then）を定義し、E2E テスト名にシナリオ名をそのまま使います。PR 本文にはどのシナリオをどのテストで検証したかを記録します。

## 既存ドキュメントとの役割分担

同じ規則を複数文書へ全文複製せず、管理元を 1 つに定めます。

| 文書 | 役割（管理元） |
| --- | --- |
| [`docs/README.md`](README.md)（この文書） | 領域別 SSoT の索引、SSoT 駆動・BDD 駆動の 3 ルール |
| [`docs/roadmap.md`](roadmap.md) | 開発段階（Stage 0〜4）、バージョン管理、完了判定、現在地（残作業と進捗は [GitHub Milestones](https://github.com/Hyd3-14/eliss/milestones)） |
| [`docs/review-format.md`](review-format.md) | `.review/` サイドカーのデータモデル、再アンカー手順、CLI / MCP の取り決め |
| [`DESIGN.md`](../DESIGN.md) | デザイン方針の概要、画面横断の判断、採用した基準と外した選択肢 |
| [`docs/design-system.md`](design-system.md) | デザイントークン、部品カタログ、境界設計、モーション確認枠、ブランドアイコン |
| [`docs/bdd-issue.md`](bdd-issue.md) | Feature Issue の BDD シナリオ作成手順と実装・検証への渡し方 |
| [`docs/2026-12-07-design.md`](2026-12-07-design.md) | 初期設計メモ（2026-12-07 時点の記録。現行の前提は `docs/roadmap.md` と `docs/spec/`） |
| `docs/adr/` | 個別の技術決定記録（ADR 0001〜0008） |
| [`GLOSSARY.md`](../GLOSSARY.md) | プロジェクト用語集（ホスト、TeX Live スナップショット、プリアンブルイメージ、ミラー、診断） |
| [`docs/operations/repo-baseline.md`](operations/repo-baseline.md) | `Hyd3-14/repo-template` 由来の共通運用 baseline と `review:*` ラベル基準 |
| [`docs/operations/tlnet-mirror.md`](operations/tlnet-mirror.md) | TeX Live スナップショットミラーの運用手順 |
| [`docs/operations/manual-tasks.md`](operations/manual-tasks.md) | baseline の手動設定項目 |
| [`docs/base-boundary.md`](base-boundary.md) | `repo-template` の base / overlay 境界の記録 |
| [`NOTICE`](../NOTICE) | ハイブリッドライセンス境界（MIT と AGPL-3.0-or-later の適用範囲。`skills/` も MIT 対象） |
| [`skills/eliss-review/SKILL.md`](../skills/eliss-review/SKILL.md) | Agent Skills 共通規格の Eliss レビュー手順（CLI / MCP 連携） |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | 外部コントリビュータ向けの貢献方針、ライセンス境界、ローカル開発手順（英語） |
| [`SECURITY.md`](../SECURITY.md) | 脆弱性の非公開報告手順（GitHub Security Advisories、英語） |

## 更新の進め方

- 新しい設計判断や UI 改善を行うときは、該当する `docs/spec/*.md` の該当節を更新し、`現状`・`方針`・`未決定事項` を分けて記録します。
- `docs/spec/` の構成を増やすときは、この索引表にも 1 行追加します。
