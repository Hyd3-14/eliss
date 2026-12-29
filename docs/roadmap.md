# ロードマップ

Eliss の開発の段階分けと、各段階の完了判定をまとめる。設計の背景と根拠は [設計メモ（2026-12-07）](2026-12-07-design.md)、領域別の仕様・非目標・UX・品質ゲート・配布方針の索引は [ドキュメント索引（SSoT）](README.md) を参照する。この文書は順番と判定だけを持つ。

設計メモは 2026-12-07 時点の記録として残す。設計メモの LaTeX 前提の記述（対象エンジン、GitLaTeX の検証、Monaco の想定）は、2026-12-09 の「当面は Typst のみ対応」の決定で置き換えられた。現行の前提はこの文書を正とする。

## 現在地

2026-12-29 時点。

- Stage 0（Web エディタ）は完成し、公開デモとして稼働している（https://eliss.hyd314.com/）。コンパイルはブラウザ内で閉じ、原稿はサーバーへ送らない。
- Stage 1（ブラウザ内レビュー表示と複数ファイル）の完了判定はすべて満たした。レビュー形式 v0（[#19](https://github.com/Hyd3-14/eliss/issues/19)）の表示と追加はブラウザに接続済みである（[#52](https://github.com/Hyd3-14/eliss/issues/52)）。
- Stage 2（Git 連携）は Worker API（`/api/*`）およびエディタ UI 統合（GitHub App 認可・チェックポイント保存・409 衝突退避・ローカル下書き昇格・空リポ初回作成・MCP 設定コピー、[#186](https://github.com/Hyd3-14/eliss/pull/186)・[#189](https://github.com/Hyd3-14/eliss/pull/189)）まで main にマージ済みである。公開面も英語ファースト化・ハイブリッドライセンス境界確定・カスタムドメインと英語 OGP 切替を反映した（[#188](https://github.com/Hyd3-14/eliss/pull/188)・[#190](https://github.com/Hyd3-14/eliss/pull/190)）。
- 直近のリリースは `v0.2.0` である。それ以降の変更は main にマージ済みで、未リリースである。
- main で使える主な機能は次のとおり。
  - コンパイル: Typst と LaTeX（retex、[#77](https://github.com/Hyd3-14/eliss/issues/77), [#79](https://github.com/Hyd3-14/eliss/issues/79), [#80](https://github.com/Hyd3-14/eliss/issues/80), [#82](https://github.com/Hyd3-14/eliss/issues/82), [#83](https://github.com/Hyd3-14/eliss/issues/83), [#84](https://github.com/Hyd3-14/eliss/issues/84)）、コンパイル対象の切替とエンジン状態の表示（[#98](https://github.com/Hyd3-14/eliss/issues/98)）、ファイル単体のプレビュー（[#37](https://github.com/Hyd3-14/eliss/issues/37)）
  - レビュー: 返信・解決・絞り込み（[#59](https://github.com/Hyd3-14/eliss/issues/59)）、その場コメント入力と未対応の巡回（[#60](https://github.com/Hyd3-14/eliss/issues/60)）、保存状態と未対応件数の常設表示（[#67](https://github.com/Hyd3-14/eliss/issues/67)）、指摘種別とブロッカー属性（[#105](https://github.com/Hyd3-14/eliss/issues/105)）、修正案の採用（[#103](https://github.com/Hyd3-14/eliss/issues/103)）、孤児コメントの再アンカー支援（[#104](https://github.com/Hyd3-14/eliss/issues/104)）、修正対照表の生成と提出前検査（[#107](https://github.com/Hyd3-14/eliss/issues/107)）、PDF 上の選択からのコメント作成（[#102](https://github.com/Hyd3-14/eliss/issues/102)）
  - 画面: デザイン基盤（[#58](https://github.com/Hyd3-14/eliss/issues/58), [#75](https://github.com/Hyd3-14/eliss/issues/75), [#86](https://github.com/Hyd3-14/eliss/issues/86), [#93](https://github.com/Hyd3-14/eliss/issues/93)）、ペイン配置の切替（[#66](https://github.com/Hyd3-14/eliss/issues/66)）、専用 PDF.js ビューワ（[#94](https://github.com/Hyd3-14/eliss/issues/94)）、モバイル向けの1カラム画面（[#57](https://github.com/Hyd3-14/eliss/issues/57)）、PDF の段落単位の選択とコピー（[#88](https://github.com/Hyd3-14/eliss/issues/88)）、目的別モード切替（[#109](https://github.com/Hyd3-14/eliss/issues/109)）、プロジェクト一覧（[#61](https://github.com/Hyd3-14/eliss/issues/61)）、カスタムテンプレート（[#175](https://github.com/Hyd3-14/eliss/issues/175)）、執筆・添削時の操作性改善（[#187](https://github.com/Hyd3-14/eliss/pull/187)）
  - 編集: ファイルツリー操作（[#97](https://github.com/Hyd3-14/eliss/issues/97)）、画像と `.bib` の素材（[#63](https://github.com/Hyd3-14/eliss/issues/63)）、補完・アウトライン・横断検索置換・VS Code 互換ショートカット（[#62](https://github.com/Hyd3-14/eliss/issues/62)）
  - CLI と連携: `REVIEW.md` の書き出し（[#65](https://github.com/Hyd3-14/eliss/issues/65)）、AI エージェント向けの `context --json` と stdio MCP サーバー（[#106](https://github.com/Hyd3-14/eliss/issues/106)）、Web・CLI・MCP サーバーのレビュー処理を TypeScript の共通パッケージ `packages/review-core` に一本化（[#157](https://github.com/Hyd3-14/eliss/issues/157)）
  - CI: Web の e2e は web に影響する変更のときだけ実行する（[#27](https://github.com/Hyd3-14/eliss/issues/27)）

## ゴール

自分の論文 repo を、正式な記録は Git に置いたまま、ブラウザのプレビューとアンカー付きコメントで先生と往復できて、CLI と AI エージェントからも同じ repo を触れる状態にする。

## 前提の転換: 当面は Typst のみ対応（2026-12-09 決定）

- LaTeX のコンパイル基盤（TeX Live、latexmk の複数周実行、他人の .tex の隔離実行）は無料ホストでは成立しにくい。Typst は単一バイナリで軽く、ブラウザ内コンパイルが可能で、エラー表示と linter が設計上きちんと機能する。
- そのため当面の対応対象は Typst のみとする。LaTeX は「提出時だけの片道書き出し」の逃がし道としてのみ扱い、コンパイルとレビューの対象にはしない。
- 上の決定のあと、retex の WebAssembly 版で `.tex` をブラウザ内でコンパイルできるようになり（[#71](https://github.com/Hyd3-14/eliss/issues/71)）、テキストアンカーによる PDF コメント・`.review/` スレッド・AI Suggestion 採用にも対応した。LaTeX のコンパイルとテキストアンカーレビューについては、上の節の記述は現状と異なる（複雑な独自マクロ展開・数式内部の厳密な SyncTeX 追従・LaTeX 向け入力支援は対象外）。
- エディタのスタックは Solid 2.0、Vite+、Cloudflare CLI（cf）、pnpm、typst.ts（ブラウザ内コンパイル）に確定した。UI は Monaco ではなく CodeMirror を使う。


## バージョン管理（2026-12-12 開始）

段階の呼び方とリリースバージョンの表記が混ざらないよう、段階は Stage で呼び、リリースバージョンの番号はリリース専用とする（2026-12-12 に決定。それまでの段階表記 `v0`〜`v4` は Stage 0〜4 と読み替える）。

2026-12-27 に、リリースバージョンの表記を SemVer（release-please による自動化）から CalVer へ移行した。`v0.1.0`・`v0.2.0` は旧 SemVer のタグとして履歴に残し、新しい番号の算出では無視する。

- リリースバージョンは Calendar Versioning（`YYYY.M.MICRO`）で付ける。`YYYY.M` は日本標準時（JST、`Asia/Tokyo`）のリリース月、`MICRO` は同じ月の何番目のリリースかを 0 から数える。月は先頭ゼロを付けない（例: `2026.12.0`、`2026.12.1`、`2027.1.0`。`2027.01.0` にはしない）。npm の SemVer パーサーが先頭ゼロを拒否するため、将来 `package.json` の `version` へ入れる必要が出ても、この形ならそのまま入る
- 管理元は Git タグ（`vYYYY.M.MICRO` の形）と GitHub Release に置く。`main` へは何も書き戻さず、root の `package.json` と `web/package.json` の `version`、`CHANGELOG.md` はリリースで更新しない。理由は `default-branch-baseline` ruleset（`pull_request` 必須、`bypass_actors` なし）がワークフローからの `main` 直接 push を拒否することと、Eliss が npm 公開しない Web アプリで `version` を参照する箇所がないことである。将来 CLI 配布などで `package.json` の同期が必要になったら、リリース PR でバージョンを更新する方式へ、タグの形式を変えずに切り替えられる
- 次のバージョンは `scripts/calver-release` が既存の Git タグから算出する。同じ `YYYY.M` のタグがあれば `MICRO` の最大値に 1 を足し、なければ 0 にする
- リリースは `.github/workflows/calver-release.yml` を手動実行（`workflow_dispatch`）して行う。`dry_run`（既定は `true`）で次のバージョンと生成予定のリリースノートを確かめ、`false` にすると、`main` の先頭 commit に対して `gh release create` でタグと GitHub Release を一括作成する。リリースノートは `scripts/calver-release --print-notes` が、直前の CalVer タグ（なければ旧 SemVer の最新タグ）以降の Conventional Commits を Breaking Changes / Features / Bug Fixes / Other に分けて作る
- 破壊的変更やデータの移行はバージョンの番号では表さない。GitHub Release のリリースノートの `Breaking Changes` 節で知らせ、データの移行は移行処理で吸収する
- 将来、外部ライブラリとして切り出すパッケージが出たときだけ、そのパッケージのバージョンを SemVer で別に管理する
- レビュー形式のバージョン（整数、`docs/review-format.md`）は別の軸で、このバージョン管理の対象外とする

## 段階

### Stage 0: Web エディタ（完了）

ブラウザだけで動く Typst エディタを先に公開し、手応えを掴む段階。

- 左エディタ／右 PDF プレビューの2分割、入力のたびに自動コンパイル、エラーは位置つきで表示
- コンパイラ WASM とフォントは版固定で CDN から読み込む。配信は Cloudflare Workers の静的配信のみ
- 原稿は localStorage へ自動保存する

#### 完了判定

- [x] 公開 URL で、サンプル原稿の編集とプレビューが回る
- [x] 壊れた原稿で、位置つきのエラーが表示される

### Stage 1: ブラウザ内レビュー表示と複数ファイル

レビュー形式 v0 を Web エディタへ接続する段階。

- 複数ファイル対応（ファイルツリー、相対 import の解決）
- `.review/` の sidecar を読み込み、引用文アンカーをエディタ上でハイライトする。コメントの表示と追加もブラウザで行う
- 診断表示（コンパイルエラー）とレビューのレイヤは分ける

#### 完了判定

- [x] 複数ファイルの原稿で、相対 import が解決されてコンパイルできる
- [x] `.review/` のコメントがアンカー位置に表示され、本文を編集しても引用文で追従する
- [x] ブラウザで追加したコメントが sidecar の形式で書き出せる

### Stage 2: Git 連携

repo の読み書きを Web から行う段階。サーバー側の最初の仕事がここで生まれる。

- API 層は Hono で作り、`/api/*` の薄い中継エンドポイントとして導入する（状態を持たない DB レス構成）
- 本番は Cloudflare Access なしの公開デモとし、クラウド保存・共有は最小権限（1 リポジトリ選択、`Contents: Read and write`・`Metadata: Read-only`）の GitHub App へ委譲する
- GitHub App のユーザーアクセストークン（PKCE 付き全画面リダイレクト・AES-GCM 暗号化 Cookie セッション）で、利用者本人の名義で repo を読み書きする（[ADR 0008](adr/0008-github-app-user-token-and-encrypted-cookie.md)・[files-git-and-distribution.md](spec/files-git-and-distribution.md)）

#### 完了判定

- [ ] GitHub App で接続した本人が、自分の repo の原稿を Web で開いてチェックポイント保存できる
- [ ] 保存が本人名義の Git コミットとして残る

### Stage 3: 配布・回収

プロジェクトを配る側の機能を足す段階。GitHub の仕組みに乗り、自作を避ける。

- テンプレ repo から全員分のプロジェクトを生成する
- 回収は GitHub の仕組み（提出先 repo の集約）に乗る

#### 完了判定

- [ ] テンプレから複数人分のプロジェクトが一斉に作れる
- [ ] 提出物が1か所に集まる

### Stage 4: レビュー待ち横断ダッシュボード

指導教員が学生全員分を1か所で見る段階。

- 複数 repo の `.review/` から再計算できる集計にする（状態をサービス内に閉じない）
- 出す指標は未対応コメント数、レビュー待ち日数、締切に絞る。文字数とコミット数は出さない。学生が指標のために書くようになるためである

#### 完了判定

- [ ] 複数 repo のレビュー待ちが1画面に集計される
- [ ] 集計が repo だけから再現できる

## 対象外

- LaTeX 向けの入力支援、複雑な独自マクロ展開、数式内部の厳密な SyncTeX 追従（当面。`.tex` のコンパイルは [#71](https://github.com/Hyd3-14/eliss/issues/71) で追加し、テキストアンカーによる PDF コメント・`.review/` スレッド・AI Suggestion 採用に対応済み）
- 同時編集（リアルタイム同期）の自作。個人開発の範囲を超えるため、ゴールに入れない
- アカウント基盤の自作
- Word 対応
- 世の中の研究室への一般提供を、Stage 4 までの完了条件には入れない

## その先

勝ち筋はアプリではなく仕様に置く。コメントの sidecar 形式と CLI の取り決めを仕様として公開し、他のツールが対応できる形にする。アンカーは W3C Web Annotation の TextQuoteSelector に寄せる。広げる順序は自分の研究室の標準、界隈の標準の順で考える。

## CLI の言語: TypeScript（2026-12-27 決定）

本実装の CLI と stdio MCP サーバーは TypeScript で書き、Web と同じ共通パッケージ `packages/review-core` を呼ぶ（[#157](https://github.com/Hyd3-14/eliss/issues/157)）。試作の Python 版（`tools/eliss_review.py`、`tools/eliss_review_mcp.py`）は撤去した。

- 理由: アンカー解決、再アンカー、修正案の採用は Web と CLI の両方が使う。Python と TypeScript に二重実装すると、片方だけ直したときに同じ `.review/` の解釈が食い違う。
- 実行時の依存は持たず、Node.js 22.18 以上の型除去（[Node.js: Modules: TypeScript](https://nodejs.org/api/typescript.html)）でビルドせずに動かす。
- 単一バイナリで配る案（Go）は Web と実装を共有できないので採らなかった。配布の形は Stage 3 で改めて決める。

## 未決定事項

- 現在はない。

## 次の一手

open の Issue は次のとおり（2026-12-29 時点）。実施順と依存は各 Issue を参照する。

### Git 連携・認証・配布

- [#9](https://github.com/Hyd3-14/eliss/issues/9): Git 連携（Stage 2 の本体、GitHub App ユーザー認可と Hono API。Worker API とエディタ UI 統合は [#186](https://github.com/Hyd3-14/eliss/pull/186)・[#189](https://github.com/Hyd3-14/eliss/pull/189) でマージ済み）
- ~~[#10](https://github.com/Hyd3-14/eliss/issues/10): Cloudflare Access による認証~~（見送り・Close 済み。本番は Access なしの公開デモとし、GitHub App に一本化）
- ~~[#61](https://github.com/Hyd3-14/eliss/issues/61): プロジェクト一覧と入り口画面~~（Close 済み）
- [#64](https://github.com/Hyd3-14/eliss/issues/64): Git の履歴と差分の閲覧（#9 に依存）
- [#12](https://github.com/Hyd3-14/eliss/issues/12): テンプレからの配布・回収（Stage 3）
- [#11](https://github.com/Hyd3-14/eliss/issues/11): レビュー待ち横断ダッシュボード（Stage 4）
- ~~[#175](https://github.com/Hyd3-14/eliss/issues/175): カスタムテンプレート MVP~~（Close 済み）

### 差別化の機能（Close 済み）

- ~~[#108](https://github.com/Hyd3-14/eliss/issues/108): 画面の磨き上げ~~（Close 済み）
- ~~[#176](https://github.com/Hyd3-14/eliss/issues/176): 初回レイアウト既定・`.review/` 既定非表示・モバイルヘッダー整理（UI Polish PR1）~~（Close 済み）
- ~~[#177](https://github.com/Hyd3-14/eliss/issues/177): レビュー一覧クリック領域・状態表示・操作ターゲット改善（UI Polish PR2）~~（Close 済み）

### そのほか

- [#13](https://github.com/Hyd3-14/eliss/issues/13): Typst から LaTeX への書き出し
- [#23](https://github.com/Hyd3-14/eliss/issues/23): e2e フレームワークの試行
- [#71](https://github.com/Hyd3-14/eliss/issues/71): LaTeX 原稿のコンパイル（子 Issue はマージ済みで、親は open）
- [#81](https://github.com/Hyd3-14/eliss/issues/81): R2 の無料枠超過の通知と配信停止（手動設定が残る）
