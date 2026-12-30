# ファイル・Git・配布（Files, Git & Distribution）

保存境界、素材ファイル、最小 3 操作の Git UI、公開デモとライセンス境界、および既存 Open Issue と新設 BDD Issue 候補の対応表を定義します。

## 保存境界

正式な記録は Git リポジトリだけに置き、アプリ内に独自の永続データベースを持ちません。

| 層 | 保存内容 | 性質 |
| --- | --- | --- |
| Git リポジトリ（本文 + `.review/`） | 原稿（`.typ` / `.tex`）、素材ファイル、`.review/threads/*.json`、`.review/authors.json` | 唯一の正式な記録（Stage 2 以降） |
| ブラウザ `localStorage` | ログイン不要エディタの原稿、レイアウト設定（`eliss-web:layout`）、テーマ（`eliss-web:theme`）、ページ上限（`eliss-web:max-pages`） | 端末ローカルの一時状態・設定 |
| ブラウザ IndexedDB | ログイン不要デモおよび GitHub 紐づけ済みプロジェクトのローカル作業コピー（`ProjectRepository` の既定実装 `IndexedDbProjectRepository` が 400ms 自動保存で読み書きする）。GitHub 連携時は `ProjectRecord.remote`（`owner` / `repo` / `branch` / 任意の `rootPath` / `baseCommit` / `baseShas`）を保持する | 端末ローカルの作業コピー。Stage 2 でも差し替えず、明示チェックポイント保存で GitHub へ同期する（[ADR 0008](../adr/0008-github-app-user-token-and-encrypted-cookie.md)） |
| ブラウザ OPFS | LaTeX（retex）キャッシュなど再取得・再生成できる大きなデータ（ADR 0002） | 再生成可能なキャッシュ |
| サーバー側（Cloudflare Workers + Hono） | GitHub App のユーザー認可（PKCE 付き全画面リダイレクト・AES-GCM 暗号化 Cookie セッション）と GitHub REST API の薄い中継（`/api/*` のみ、Stage 2 で導入） | 状態を保持しない中継層（DB レス） |

- プロジェクトのローカル一覧・作成・開く・自動保存・名前変更・削除は `ProjectRepository`（`web/src/project-repository.ts`）の境界を通します。GitHub との同期・チェックポイント保存は別モジュール（`GitHubRemote` 相当）へ分離し、自動保存（400ms）は常に IndexedDB のみに書き込みます。
- チェックポイント保存時に `baseCommit` が先頭と一致しない場合はサーバー側でマージせず `409` を返します。クライアントは開いたときと同じ取り込み処理で GitHub 側の変更を取り込み、変更パスが重ならなければ自動再試行、重なれば「GitHub の版を取り込み、自分の変更は新しいローカルプロジェクトへ退避する」か「キャンセル」の 2 択を提示します。`.review/threads/*.json` と `.review/authors.json` も原稿と同じ 1 つの commit に含めます。
- リモート取り込み時は `ProjectRemote` に次の補助メタデータを保持します。
  - `rootPath`: 複数論文を含むモノレポで紐づけるサブディレクトリ（先頭/末尾スラッシュなし、`..`・`.`・`.git`・絶対パス・バックスラッシュ・制御文字を拒否）。指定時は `rootPath + "/"` で始まるパスだけを相対パスへ変換して読み込み、`rootPath` 外のファイルは `baseShas`・`unloadedPaths`・`delete` の対象に混ぜません。既存ファイルや親パスと衝突する指定および「開く」時の 0 件指定はエラーで拒否します。
  - `unloadedPaths`: tree に存在するが未読み込みのパス（対象外拡張子・5MB 超・非 UTF-8）。ローカルから同名ファイルを追加して保存しようとした場合は上書きを防ぎエラーで止めます。`.pdf` を取り込まない版で開いたプロジェクトのために、5MB 以下の `.pdf` が `unloadedPaths` にある間は、リモートの HEAD が `baseCommit` と同じでも再同期で取り込みます。`.bst` を取り込まない版で開いたプロジェクトも同じで、5MB 以下の `.bst` が `unloadedPaths` にあれば取り込み直します（非 UTF-8 の `.bst` は `unloadedPaths` に残ります）。
  - `crlfPaths`: 元のファイルが純 CRLF のテキストパス。エディタ内部は LF に統一しつつ、SHA 計算と commit 送信時に CRLF へ戻して偽差分を防ぎます。
  - `mixedEolShas`: 改行混在（LF と CRLF が混在する）ファイルの「取り込み時 LF 正規化後 SHA」。未編集の間は元の `baseShas` を維持し、編集・commit したパスは以後の比較から外します。
- 空リポジトリ（コミット 0 件）への初回作成では、`GET /api/repos/:owner/:repo/tree` が `empty: true`・`headCommit: null`・`files: []` を返します（上流 `409` は応答メッセージが空リポを示すときのみ `empty: true` とし、それ以外の `409` はそのままエラーで返します）。`POST /api/repos/:owner/:repo/commits` は `baseCommit: null` の場合のみ Contents API で最初の 1 ファイルを作成してから残りを Git Data API（`force: false`）でコミットします。既に誰かが先に初回 commit を積んでいた場合は上書きせず `409` を返します。ref 確認と最初の PUT の間に先行 commit が入った場合も、PUT 応答の `commit.parents` が空でないことを検知して後続の tree / commit / ref 更新を行わず `409` を返します（このとき最初の 1 ファイルだけは先行 commit の上に残ります）。非空リポジトリへの昇格時は `tree.truncated` なら安全に拒否し、既存パスと内容が衝突したらエラーで止めます（blob SHA が完全一致するファイルは再試行のため衝突から外し、未読み込みの既存ファイルは `baseShas` に含めず `unloadedPaths` として保持します）。
- コンパイルはブラウザ内で閉じ、原稿を外部の組版サーバーへ送りません。
- LaTeX はコンパイル対象のあるディレクトリで実行します（`latexmk -cd` と同じ）。`\input`・`\include`・`\includegraphics`・`\includepdf` の相対パスはそのディレクトリ基準で解決し、リポジトリ直下からの書き方（対象がサブディレクトリにある場合の `\input{projects/.../chapters/a.tex}`）は解決しません。診断のパスはプロジェクトのパスへ戻し、入力補完のパスも同じ基準にします。
- TeX Live スナップショットの配信境界は ADR 0004〜0006 と [`docs/operations/tlnet-mirror.md`](../operations/tlnet-mirror.md) に従います。
- ブラウザ内の LaTeX コンパイルは原稿を信頼しない入力として扱います。ミラーの要求は固定スナップショット配下の英数字と `._-` だけのパスに限り、fetch では Cookie を付けず、リダイレクトを拒否します。同期 XHR のフォールバックは同一 origin の Cookie が付きリダイレクトも追うため、着いた先が許可外なら応答を捨てます。プロジェクトを切り替えると作業領域と `/home` を消し、コンパイル中の原稿は `/cache` の既存ファイルを書き換え・削除・改名できません。例外は retex がパッケージ追加のたびに書き直す索引（`ls-R`、`installed.tsv`、`pdftex.map`、`kpse/*.idx`）だけです。書き込みを拒否した実行が失敗した場合は `/cache` を空にし、次の実行で取り直します。

## 素材ファイル

- 画像（PNG / JPEG / SVG など）や文献データベース（`.bib`）、文献スタイル（`.bst`）は、原稿ファイルと同様にプロジェクト内の相対パスで扱います（[#63](https://github.com/Hyd3-14/eliss/issues/63) で Web 取り込み対応済み）。
- 画像を開いたときはエディタ面（`--surface`）にプレビューとファイル名・サイズを表示します。
- PDF（`.pdf`）は画像と同じくバイナリとして data URL で保持し、`\includepdf` / `\includegraphics` で読めます。GitHub との間は blob として取り込み・コミットします。開いたときは本文を出さず、ファイル名とサイズだけを表示します。
- PDF と画像の上限は 1 ファイル 5MB です。超えるものは追加を拒否し、GitHub からの取り込みでは `unloadedPaths` に残します。取り込み範囲にある 5MB 以下の PDF はすべて取得します。
- バイナリとテキストの間、PDF と画像の間の拡張子の変更はできません。空の `.pdf` は新規作成できません。横断検索の対象にはしません。
- `.review/` 配下はレビュー専用領域とし、素材ファイルやビルド成果物を混ぜません。
- CLI と MCP は `--project` ルート外を指すパス（`..`、絶対パス、ルート外への symlink）を拒否します。

## 最小 3 操作の Git UI

フル機能の Git クライアントは Non-Goal です（[vision-and-non-goals.md](vision-and-non-goals.md)）。学生と先生が迷わず使えるよう、Web UI で提供する Git 操作は次の **3 操作** に限定します。

| 操作 | 役割 | 補足 |
| --- | --- | --- |
| 1. チェックポイント保存 | 現在の原稿・`.review/` を意味のある単位でコミット・保存する | 自動下書き保存とは別に、節の完成や提出時点を残す |
| 2. 前回 / タグとの比較 | 直前のチェックポイントや提出タグとの差分（本文・PDF・解決済みコメント）を確認する | [#64](https://github.com/Hyd3-14/eliss/issues/64) と `report --since` に接続 |
| 3. 共有・提出 | 先生への共有リンク発行、または提出先リポジトリ・提出タグへの送信を行う | [#9](https://github.com/Hyd3-14/eliss/issues/9)・[#12](https://github.com/Hyd3-14/eliss/issues/12) に接続 |

- `rebase`、`cherry-pick`、手動マージ戦略切替、複雑なブランチ管理は Web UI へ持ち込みません。必要な開発者はローカル Git を使います。

## 公開デモとライセンス境界

### 公開デモ（ログイン不要）

- 現行の公開 URL（https://eliss.hyd314.com/）は、Cloudflare Access を置かず、ログイン不要で Typst（および `.tex`）をブラウザ内コンパイルして試せる公開デモとして維持します。
- GitHub 連携（[#9](https://github.com/Hyd3-14/eliss/issues/9)）の導入後も、初回訪問者がスターを付ける前に価値を体験できるよう、ログイン不要のローカル作業コピーと GitHub App による接続を明確に分けます。
- GitHub App 接続の本番設定では Callback URL に `https://eliss.hyd314.com/api/auth/callback` を登録し、Worker の環境変数 `GITHUB_APP_SLUG` に App の slug（`^[A-Za-z0-9-]+$`）を設定すると、`GET /api/session` が `installUrl` を返してプロジェクト一覧画面にリポジトリ追加リンクを表示します。

### OSS / ライセンス境界

- 確定方針（2026-12-27、[#159](https://github.com/Hyd3-14/eliss/issues/159) の `@Hyd3-14` コメントで承認）: ハイブリッドライセンスを採用します。`.review/` 仕様（`docs/review-format.md`）・スキーマ（`schema/`）・共通実装と CLI / MCP サーバー（`packages/review-core/`）・Agent Skills（`skills/`）・サンプル（`examples/`）は他ツールが自由に採用できるよう MIT とし、Web アプリ本体およびサーバー層（`web/` 等）とリポジトリ既定は AGPL-3.0-or-later とします。
- 適用状況（2026-12-29 時点）: ルート `LICENSE`（GNU AGPL v3.0）、`packages/review-core/LICENSE`（MIT）、`NOTICE`（境界一覧）、各 `package.json` の `"license"` フィールド（ルート・`web/` は `AGPL-3.0-or-later`、`packages/review-core/` は `MIT`）、`THIRD_PARTY_LICENSES.md` を整合済みです。
- Copier 更新時の注意: `Hyd3-14/repo-template` の `copier.yml` には 2026-12-29 時点で `_exclude` / `_skip_if_exists` に `LICENSE` が含まれていません（`docs/base-boundary.md` では template 専用と分類済み。追跡: [Hyd3-14/repo-template#111](https://github.com/Hyd3-14/repo-template/issues/111)）。本リポジトリ側では `tests/test_license.py`（`mise run validate` で実行）により、`LICENSE` の MIT への意図しない上書きや `package.json` のライセンス不整合を自動検知します。

## 既存関連 Issue の対応表

2026-12-29 時点の関連 Issue と、各領域 SSoT の対応関係です。

| Issue | タイトル（要約） | 関連 SSoT | 位置づけ・接続 |
| --- | --- | --- | --- |
| [#9](https://github.com/Hyd3-14/eliss/issues/9) | Git 連携（Hono 導入と GitHub App ユーザー認可、repo の読み書き） | `files-git-and-distribution.md` / `ux-and-onboarding.md` | Stage 2 本体。Worker API とエディタ UI 統合は [#186](https://github.com/Hyd3-14/eliss/pull/186)・[#189](https://github.com/Hyd3-14/eliss/pull/189) でマージ済み |
| ~~[#10](https://github.com/Hyd3-14/eliss/issues/10)~~ | ~~Cloudflare Access で eliss-web に認証をかける~~ | `files-git-and-distribution.md` / `ux-and-onboarding.md` | 見送り・Close 済み。本番は Access なし公開デモとし、GitHub App に一本化 |
| [#11](https://github.com/Hyd3-14/eliss/issues/11) | レビュー待ち横断ダッシュボードを作る | `review-and-quality-gate.md` / `docs/roadmap.md` | Stage 4。`.review/` の再計算のみで集計（文字数・コミット数は出さない） |
| [#12](https://github.com/Hyd3-14/eliss/issues/12) | テンプレからの配布・回収の流れを作る | `ux-and-onboarding.md` / `files-git-and-distribution.md` | Stage 3。学生オンボーディングの「テンプレ自動作成」と「共有・提出」 |
| [#13](https://github.com/Hyd3-14/eliss/issues/13) | Typst から LaTeX への書き出し（提出用の片道変換） | `vision-and-non-goals.md` / `docs/roadmap.md` | LaTeX 提出の逃がし道。入力支援・高度な組版追従は Non-Goal のまま |
| [#23](https://github.com/Hyd3-14/eliss/issues/23) | E2E フレームワーク e2e の試行 | `docs/bdd-issue.md` / `docs/README.md` | BDD シナリオと E2E テスト名の対応を検証する基盤候補 |
| ~~[#61](https://github.com/Hyd3-14/eliss/issues/61)~~ | ~~プロジェクト一覧と入り口画面を作る~~ | `ux-and-onboarding.md` / `files-git-and-distribution.md` | Close 済み。学生・先生のプロジェクト一覧とログイン不要デモ・GitHub 接続の分岐 |
| [#64](https://github.com/Hyd3-14/eliss/issues/64) | Git の履歴と差分をブラウザで読めるようにする | `files-git-and-distribution.md` / `review-and-quality-gate.md` | 最小 3 操作のうち「前回 / タグとの比較」を担う（#9 に依存） |
| [#71](https://github.com/Hyd3-14/eliss/issues/71) | ブラウザで LaTeX 原稿（.tex）をコンパイルして PDF プレビューを表示する | `vision-and-non-goals.md` / `docs/roadmap.md` | 子 Issue はマージ済み、親は open。コンパイルおよびテキストアンカーレビューに対応（入力支援・高度な組版追従は対象外） |
| [#81](https://github.com/Hyd3-14/eliss/issues/81) | R2 の無料枠を超えそうになると通知が届き、ミラー配信を止められる | `files-git-and-distribution.md` / `docs/operations/tlnet-mirror.md` | 手動設定が残る運用タスク（ADR 0006） |
| ~~[#175](https://github.com/Hyd3-14/eliss/issues/175)~~ | ~~カスタムテンプレートの保存・管理と JSON 書き出し／読み込み~~ | `files-git-and-distribution.md` / `ux-and-onboarding.md` | Close 済み。ログイン不要で使える端末ローカルのテンプレート機能 |
| ~~[#176](https://github.com/Hyd3-14/eliss/issues/176)~~ | ~~初回レイアウト既定・`.review/` 既定非表示・モバイルヘッダー整理（UI Polish PR1）~~ | `ux-and-onboarding.md` | Close 済み。第一印象と PDF 可読性の改善 |
| ~~[#177](https://github.com/Hyd3-14/eliss/issues/177)~~ | ~~レビュー一覧クリック領域・状態表示・操作ターゲット改善（UI Polish PR2）~~ | `ux-and-onboarding.md` | Close 済み。執筆・添削時の操作性と状態表示の改善 |

## 新設すべき BDD Issue 候補

SSoT で明文化した方針のうち、既存 Open Issue にまだ含まれていない縦切りの候補です。着手前に [`docs/bdd-issue.md`](../bdd-issue.md) の形式で起票します。

| 候補 | 対象 SSoT | 期待する振る舞い（BDD 観点） |
| --- | --- | --- |
| ヘッダー 4 塊への整理と低頻度操作の退避 | `ux-and-onboarding.md` | 常時表示が 4 塊に収まり、退避した操作へパレット／設定／オーバーフローから到達できる |
| コメント展開時のツリー自動収納と PDF 幅死守 | `ux-and-onboarding.md` | コメント欄を開くとファイルツリーが収納され、狭いデスクトップ幅でも PDF の閲覧幅が保たれる |
| ファイルツリーの行全体クリック開閉と右クリックメニュー | `ux-and-onboarding.md` | 行クリックで開閉でき、右クリックから新規・改名・複製・削除・パスコピー・メイン指定が完結する |
| UX モーション・状態遷移と `prefers-reduced-motion` 対応 | `ux-and-onboarding.md` | 開閉・切替・Suggestion 採用の遷移が動き、`reduce` 設定時は移動・透明度遷移が抑えられる |
| アプリ UI の日英 i18n（`en` / `ja` 切替と辞書分離） | `ux-and-onboarding.md` | ブラウザ言語の自動判定と設定モーダルからの切替ができ、ユーザー向け文言に禁止語が残らない |
| 公開面の英語ファースト化（`README.md` / `README.ja.md` / OGP） | `vision-and-non-goals.md` | 適用済み（[#188](https://github.com/Hyd3-14/eliss/pull/188)・[#190](https://github.com/Hyd3-14/eliss/pull/190) で英語版 README・日本語版・英語 OGP・カスタムドメインへ更新） |
| 最小 3 操作 Git UI（「チェックポイント保存」「比較」「共有・提出」） | `files-git-and-distribution.md` | #9・#64 と接続し、非対応の高度な Git 操作を出さずに 3 操作だけで往復できる |
| `preflight` と共通 Linter / 論文 Skill の品質ゲート統合 | `review-and-quality-gate.md` | ページ上限・ブロッカー 0・警告 0 と共通 Linter の結果を CLI / CI / Web から同じ基準で確認できる |
| 学生最速オンボーディング導線（GitHub 連携→作成→コンパイル→共有） | `ux-and-onboarding.md` | 初回利用の学生が途中で迷わず先生への共有リンク発行まで 1 本の導線で完結できる |
| 公開デモと認証済みプロジェクトのライセンス・境界整理 | `files-git-and-distribution.md` | 確定・適用済み（[#159](https://github.com/Hyd3-14/eliss/issues/159) で `.review/`・CLI・MCP = MIT、Web 本体 = AGPL-3.0-or-later を実ファイルへ反映） |
