# ロードマップ

Eliss の開発の段階分けと、各段階の完了判定をまとめる。設計の背景と根拠は [設計メモ（2026-12-07）](2026-12-07-design.md) を正とする。この文書は順番と判定だけを持つ。

設計メモは 2026-12-07 時点の記録として残す。設計メモの LaTeX 前提の記述（対象エンジン、GitLaTeX の検証、Monaco の想定）は、2026-12-09 の「当面は Typst のみ対応」の決定で置き換えられた。現行の前提はこの文書を正とする。

## 現在地

- Stage 0（Web エディタ）が完成し、公開済みである（https://eliss-web.hyd3-14.workers.dev/）。左にエディタ、右に PDF プレビューを持ち、Typst のコンパイルはブラウザ内で閉じる。原稿はサーバーへ送らない。
- レビュー形式 v0 の試作が main にマージ済みである（[#19](https://github.com/Hyd3-14/eliss/pull/19)）。仕様（`docs/review-format.md`）、JSON Schema、Python 製の CLI（add／list／reply／resolve／reanchor／migrate／stats／dashboard、全て `--json` 対応）、サンプル原稿とテストまで揃っている。ブラウザへの接続は未実装である。
- 白画面の修正、ブラウザ内コンパイラの初期化失敗の修正と診断マーカーの追加（[#17](https://github.com/Hyd3-14/eliss/pull/17)）、初回描画の遅れの修正（[#21](https://github.com/Hyd3-14/eliss/pull/21)）は完了している。
- Web の実ブラウザ e2e（Playwright、[#24](https://github.com/Hyd3-14/eliss/pull/24)）を追加し、必須チェックに加えた（[#25](https://github.com/Hyd3-14/eliss/pull/25)）。CI の静的チェックは `Hyd3-14/ci` の reusable workflow へ移した（[#29](https://github.com/Hyd3-14/eliss/pull/29)）。
- open の PR は、依存更新の [#30](https://github.com/Hyd3-14/eliss/pull/30)（`jdx/mise-action`）だけである（2026-12-10 時点）。

## ゴール

自分の論文 repo を、正式な記録は Git に置いたまま、ブラウザのプレビューとアンカー付きコメントで先生と往復できて、CLI と AI エージェントからも同じ repo を触れる状態にする。

## 前提の転換: 当面は Typst のみ対応（2026-12-09 決定）

- LaTeX のコンパイル基盤（TeX Live、latexmk の複数周実行、他人の .tex の隔離実行）は無料ホストでは成立しにくい。Typst は単一バイナリで軽く、ブラウザ内コンパイルが可能で、エラー表示と linter が設計上まともに効く。
- そのため当面の対応対象は Typst のみとする。LaTeX は「提出時だけの片道書き出し」の逃がし道としてのみ扱い、コンパイルとレビューの対象にはしない。
- エディタのスタックは Solid 2.0、Vite+、Cloudflare CLI（cf）、pnpm、typst.ts（ブラウザ内コンパイル）に確定した。UI は Monaco ではなく CodeMirror を使う。


## 版管理（2026-12-12 開始）

段階の呼び方とリリース版の表記が混ざらないよう、段階は Stage で呼び、SemVer の版はリリース専用とする（2026-12-12 に決定。それまでの段階表記 `v0`〜`v4` は Stage 0〜4 と読み替える）。

- リリース版は Semantic Versioning（`MAJOR.MINOR.PATCH`）で付け、基準は Git タグ（`v0.1.0` の形）に置く。版の現在値は `.release-please-manifest.json` が持ち、root の `package.json` と `web/package.json` の `version` はタグと揃える
- 現在の版は `0.1.0`（Web エディタ公開と複数ファイル対応まで）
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
- [ ] `.review/` のコメントがアンカー位置に表示され、本文を編集しても引用文で追従する
- [ ] ブラウザで追加したコメントが sidecar の形式で書き出せる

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

- LaTeX のコンパイルとレビュー対応（当面。書き出しだけを逃がし道として残す）
- 同時編集（リアルタイム同期）の自作。個人開発の範囲を超えるため、ゴールに入れない
- アカウント基盤の自作
- Word 対応
- 世の中の研究室への一般提供を、Stage 4 までの完了条件には入れない

## その先

勝ち筋はアプリではなく仕様に置く。コメントの sidecar 形式と CLI の取り決めを仕様として公開し、他のツールが対応できる形にする。アンカーは W3C Web Annotation の TextQuoteSelector に寄せる。階段は、自分の研究室の標準、界隈の標準の順で考える。

## 未決定事項

- 本実装の CLI 言語（試作は Python。単一バイナリで配るなら Go、Web と揃えるなら TypeScript）

## 次の一手

実施順は各 Issue の「位置づけ」に従う（2026-12-10 時点）。実施順の番号を持つのは #7、#8 の2件である（#14 はレビュー形式の決定を仕様と CLI に反映して完了）。

- [#7](https://github.com/Hyd3-14/eliss/issues/7): Web エディタの複数ファイル対応（4番目。Stage 1 の前半で、#8 と #9 の前提）
- [#8](https://github.com/Hyd3-14/eliss/issues/8): ブラウザで `.review/` のコメントを表示・追加する（5番目。Stage 1 の後半。#7 に依存）
- [#23](https://github.com/Hyd3-14/eliss/issues/23): e2e フレームワーク e2e の試行（#7 の後。試行であり、Playwright の置き換えではない）

それ以外の open の Issue:

- [#27](https://github.com/Hyd3-14/eliss/issues/27): CI の Web e2e を、web に影響する変更のときだけ実行する（優先度は低く、後で実装する）
- [#9](https://github.com/Hyd3-14/eliss/issues/9)（Stage 2。#7 に依存）、[#11](https://github.com/Hyd3-14/eliss/issues/11)（Stage 4。依存の #14・#15 は完了済み）、[#12](https://github.com/Hyd3-14/eliss/issues/12)（Stage 3。#9・#11 に依存）
- [#10](https://github.com/Hyd3-14/eliss/issues/10)（Cloudflare Access による認証）、[#13](https://github.com/Hyd3-14/eliss/issues/13)（Typst から LaTeX への書き出し）: 他の Issue に依存せず、いつでも着手できる
