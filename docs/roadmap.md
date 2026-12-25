# ロードマップ

Eliss の開発の段階分けと、各段階の完了判定をまとめる。設計の背景と根拠は [設計メモ（2026-12-07）](2026-12-07-design.md)、領域別の仕様・非目標・UX・品質ゲート・配布方針の索引は [ドキュメント索引（SSoT）](README.md) を参照する。この文書は順番と判定だけを持つ。

設計メモは 2026-12-07 時点の記録として残す。設計メモの LaTeX 前提の記述（対象エンジン、GitLaTeX の検証、Monaco の想定）は、2026-12-09 の「当面は Typst のみ対応」の決定で置き換えられた。現行の前提はこの文書を正とする。

## 現在地

2026-12-25 時点。

- Stage 0（Web エディタ）は完成し、公開済みである（https://eliss-web.hyd3-14.workers.dev/）。コンパイルはブラウザ内で閉じ、原稿はサーバーへ送らない。
- Stage 1（ブラウザ内レビュー表示と複数ファイル）の完了判定は、すべて満たした。レビュー形式 v0（[#19](https://github.com/Hyd3-14/eliss/issues/19)）の表示と追加は、ブラウザに接続済みである（[#52](https://github.com/Hyd3-14/eliss/issues/52)）。
- 直近のリリースは `v0.2.0` である。それ以降の変更は main にマージ済みで、未リリースである。
- main で使える主な機能は次のとおり。
  - コンパイル: Typst と LaTeX（retex、[#77](https://github.com/Hyd3-14/eliss/issues/77), [#79](https://github.com/Hyd3-14/eliss/issues/79), [#80](https://github.com/Hyd3-14/eliss/issues/80), [#82](https://github.com/Hyd3-14/eliss/issues/82), [#83](https://github.com/Hyd3-14/eliss/issues/83), [#84](https://github.com/Hyd3-14/eliss/issues/84)）、コンパイル対象の切替とエンジン状態の表示（[#98](https://github.com/Hyd3-14/eliss/issues/98)）、ファイル単体のプレビュー（[#37](https://github.com/Hyd3-14/eliss/issues/37)）
  - レビュー: 返信・解決・絞り込み（[#59](https://github.com/Hyd3-14/eliss/issues/59)）、その場コメント入力と未対応の巡回（[#60](https://github.com/Hyd3-14/eliss/issues/60)）、保存状態と未対応件数の常設表示（[#67](https://github.com/Hyd3-14/eliss/issues/67)）、指摘種別とブロッカー属性（[#105](https://github.com/Hyd3-14/eliss/issues/105)）、修正案の採用（[#103](https://github.com/Hyd3-14/eliss/issues/103)）、孤児コメントの再アンカー支援（[#104](https://github.com/Hyd3-14/eliss/issues/104)）、修正対照表の生成と提出前検査（[#107](https://github.com/Hyd3-14/eliss/issues/107)）、PDF 上の選択からのコメント作成（[#102](https://github.com/Hyd3-14/eliss/issues/102)）
  - 画面: デザイン基盤（[#58](https://github.com/Hyd3-14/eliss/issues/58), [#75](https://github.com/Hyd3-14/eliss/issues/75), [#86](https://github.com/Hyd3-14/eliss/issues/86), [#93](https://github.com/Hyd3-14/eliss/issues/93)）、ペイン配置の切替（[#66](https://github.com/Hyd3-14/eliss/issues/66)）、専用 PDF.js ビューワ（[#94](https://github.com/Hyd3-14/eliss/issues/94)）、モバイル向けの1カラム画面（[#57](https://github.com/Hyd3-14/eliss/issues/57)）、PDF の段落単位の選択とコピー（[#88](https://github.com/Hyd3-14/eliss/issues/88)）、目的別モード切替（[#109](https://github.com/Hyd3-14/eliss/issues/109)）
  - 編集: ファイルツリー操作（[#97](https://github.com/Hyd3-14/eliss/issues/97)）、画像と `.bib` の素材（[#63](https://github.com/Hyd3-14/eliss/issues/63)）、補完・アウトライン・横断検索置換・VS Code 互換ショートカット（[#62](https://github.com/Hyd3-14/eliss/issues/62)）
  - CLI と連携: `REVIEW.md` の書き出し（[#65](https://github.com/Hyd3-14/eliss/issues/65)）、AI エージェント向けの `context --json` と stdio MCP サーバー（[#106](https://github.com/Hyd3-14/eliss/issues/106)）
  - CI: Web の e2e は、web に影響する変更のときだけ実行する（[#27](https://github.com/Hyd3-14/eliss/issues/27)）
- open の PR は、0.3.0 のリリース（[#91](https://github.com/Hyd3-14/eliss/issues/91)）と依存更新（[#73](https://github.com/Hyd3-14/eliss/issues/73)）である。

## ゴール

自分の論文 repo を、正式な記録は Git に置いたまま、ブラウザのプレビューとアンカー付きコメントで先生と往復できて、CLI と AI エージェントからも同じ repo を触れる状態にする。

## 前提の転換: 当面は Typst のみ対応（2026-12-09 決定）

- LaTeX のコンパイル基盤（TeX Live、latexmk の複数周実行、他人の .tex の隔離実行）は無料ホストでは成立しにくい。Typst は単一バイナリで軽く、ブラウザ内コンパイルが可能で、エラー表示と linter が設計上まともに効く。
- そのため当面の対応対象は Typst のみとする。LaTeX は「提出時だけの片道書き出し」の逃がし道としてのみ扱い、コンパイルとレビューの対象にはしない。
- 上の決定のあと、retex の WebAssembly 版で `.tex` をブラウザ内でコンパイルできるようになった（[#71](https://github.com/Hyd3-14/eliss/issues/71)）。LaTeX のコンパイルについては、この節の記述は現状と異なる。
- エディタのスタックは Solid 2.0、Vite+、Cloudflare CLI（cf）、pnpm、typst.ts（ブラウザ内コンパイル）に確定した。UI は Monaco ではなく CodeMirror を使う。


## 版管理（2026-12-12 開始）

段階の呼び方とリリース版の表記が混ざらないよう、段階は Stage で呼び、SemVer の版はリリース専用とする（2026-12-12 に決定。それまでの段階表記 `v0`〜`v4` は Stage 0〜4 と読み替える）。

- リリース版は Semantic Versioning（`MAJOR.MINOR.PATCH`）で付け、基準は Git タグ（`v0.1.0` の形）に置く。版の現在値は `.release-please-manifest.json` が持ち、root の `package.json` と `web/package.json` の `version` はタグと揃える
- 現在の版は `0.2.0`
- 1.0.0 未満の間は、Stage の完了とレビュー形式の互換を壊す変更で MINOR を上げ、修正だけの変更で PATCH を上げる
- 1.0.0 の判定は、Stage 2（Git 連携）が入り、自分の論文 repo でレビュー往復が実際に回ったときとする
- リリースは release-please で自動化する（設定は `release-please-config.json`）。Conventional Commits から次の版と `CHANGELOG.md` を計算し、版上げと CHANGELOG 追記を含むリリース PR を作る。その PR をマージすると、タグと GitHub Release が自動で作られる。人間が担うのはリリース PR のマージ判断だけとする
- 1.0.0 未満では破壊的変更でも MAJOR を上げない（`bump-minor-pre-major`）。1.0.0 への昇格は機械に任せず、上記の判定で人間が決める
- 最初の版 `0.1.0` だけは release-please の導入前に当たるため、手動でタグと GitHub Release を作る。以後の版は release-please に任せる
- レビュー形式の版（整数、`docs/review-format.md`）は別の軸で、この版管理の対象外とする

## 段階

### Stage 0: Web エディタ（完了）

ブラウザだけで動く Typst エディタを先に公開し、手応えを掴む段階。

- 左エディタ／右 PDF プレビューの2分割、入力のたびに自動コンパイル、エラーは位置つきで表示
- コンパイラ WASM とフォントは版固定で CDN から読み込む。配信は Cloudflare Workers の静的配信のみ
- 原稿は localStorage へ自動保存する

完了判定:

- [x] 公開 URL で、サンプル原稿の編集とプレビューが回る
- [x] 壊れた原稿で、位置つきのエラーが表示される

### Stage 1: ブラウザ内レビュー表示と複数ファイル

レビュー形式 v0 を Web エディタへ接続する段階。

- 複数ファイル対応（ファイルツリー、相対 import の解決）
- `.review/` の sidecar を読み込み、引用文アンカーをエディタ上でハイライトする。コメントの表示と追加もブラウザで行う
- 診断表示（コンパイルエラー）とレビューのレイヤは分ける

完了判定:

- [x] 複数ファイルの原稿で、相対 import が解決されてコンパイルできる
- [x] `.review/` のコメントがアンカー位置に表示され、本文を編集しても引用文で追従する
- [x] ブラウザで追加したコメントが sidecar の形式で書き出せる

### Stage 2: Git 連携

repo の読み書きを Web から行う段階。サーバー側の最初の仕事がここで生まれる。

- API 層は Hono で作り、最初のエンドポイントと一緒に導入する
- GitHub OAuth で repo を読み書きする（トークン交換はサーバー側に置く）
- 認証は Cloudflare Access を借り、アカウント基盤は自作しない

完了判定:

- [ ] ログインした本人が、自分の repo の原稿を Web で開いて保存できる
- [ ] 保存が Git のコミットとして残る

### Stage 3: 配布・回収

プロジェクトを配る側の機能を足す段階。GitHub の仕組みに乗り、自作を避ける。

- テンプレ repo から全員分のプロジェクトを生成する
- 回収は GitHub の仕組み（提出先 repo の集約）に乗る

完了判定:

- [ ] テンプレから複数人分のプロジェクトが一斉に作れる
- [ ] 提出物が1か所に集まる

### Stage 4: レビュー待ち横断ダッシュボード

指導教員が学生全員分を1か所で見る段階。

- 複数 repo の `.review/` から再計算できる集計にする（状態をサービス内に閉じない）
- 出す指標は、未対応コメント数、レビュー待ち日数、締切に絞る。文字数とコミット数は出さない。学生が指標のために書くようになるためである

完了判定:

- [ ] 複数 repo のレビュー待ちが1画面に集計される
- [ ] 集計が repo だけから再現できる

## 対象外

- LaTeX 向けのレビュー対応と入力支援（当面。`.tex` のコンパイルは [#71](https://github.com/Hyd3-14/eliss/issues/71) で追加した）
- 同時編集（リアルタイム同期）の自作。個人開発の範囲を超えるため、ゴールに入れない
- アカウント基盤の自作
- Word 対応
- 世の中の研究室への一般提供を、Stage 4 までの完了条件には入れない

## その先

勝ち筋はアプリではなく仕様に置く。コメントの sidecar 形式と CLI の取り決めを仕様として公開し、他のツールが対応できる形にする。アンカーは W3C Web Annotation の TextQuoteSelector に寄せる。階段は、自分の研究室の標準、界隈の標準の順で考える。

## 未決定事項

- 本実装の CLI 言語（試作は Python。単一バイナリで配るなら Go、Web と揃えるなら TypeScript）

## 次の一手

open の Issue は次のとおり（2026-12-25 時点）。実施順と依存は各 Issue を参照する。

Git 連携・認証・配布:

- [#9](https://github.com/Hyd3-14/eliss/issues/9): Git 連携（Stage 2 の本体）
- [#10](https://github.com/Hyd3-14/eliss/issues/10): Cloudflare Access による認証
- [#61](https://github.com/Hyd3-14/eliss/issues/61): プロジェクト一覧と入り口画面
- [#64](https://github.com/Hyd3-14/eliss/issues/64): Git の履歴と差分の閲覧（#9 に依存）
- [#12](https://github.com/Hyd3-14/eliss/issues/12): テンプレからの配布・回収（Stage 3）
- [#11](https://github.com/Hyd3-14/eliss/issues/11): レビュー待ち横断ダッシュボード（Stage 4）

差別化の機能:

- [#108](https://github.com/Hyd3-14/eliss/issues/108): 画面の磨き上げ

そのほか:

- [#13](https://github.com/Hyd3-14/eliss/issues/13): Typst から LaTeX への書き出し
- [#23](https://github.com/Hyd3-14/eliss/issues/23): e2e フレームワークの試行
- [#71](https://github.com/Hyd3-14/eliss/issues/71): LaTeX 原稿のコンパイル（子 Issue はマージ済みで、親は open）
- [#81](https://github.com/Hyd3-14/eliss/issues/81): R2 の無料枠超過の通知と配信停止（手動設定が残る）
