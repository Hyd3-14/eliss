# Changelog

このプロジェクトの変更点を記録する。以後の版は release-please が Conventional Commits から自動で追記する。

## [0.3.0](https://github.com/Hyd3-14/eliss/compare/v0.2.0...v0.3.0) (2026-12-26)


### Features

* **cli:** AIエージェント向けcontextコマンドとstdio MCPサーバーを追加する ([#116](https://github.com/Hyd3-14/eliss/issues/116)) ([768d8c7](https://github.com/Hyd3-14/eliss/commit/768d8c74e1dbdb91bfac6d655964ca02f22d35da))
* **cli:** レビューコメントをREVIEW.mdへ書き出すexportコマンドを追加する ([#113](https://github.com/Hyd3-14/eliss/issues/113)) ([f72c040](https://github.com/Hyd3-14/eliss/commit/f72c040d67daf87d2adcf5a917f80bc414e4ad7c))
* **pr:** PR本文の「画面の変更」節を廃止しPR Artifactsへの公開scriptを取り込む ([#125](https://github.com/Hyd3-14/eliss/issues/125)) ([d59fceb](https://github.com/Hyd3-14/eliss/commit/d59fcebf30353407c954dacc770e9aa662e62076))
* **retex:** Nodeホスト層の最小実装でjlreq最小文書をPDF化する ([#90](https://github.com/Hyd3-14/eliss/issues/90)) ([7ef02c7](https://github.com/Hyd3-14/eliss/commit/7ef02c7b9e3aaaad52175bb1abe72f47b8e0b69b))
* **review:** 修正対照表の生成と提出前チェックを追加する ([#130](https://github.com/Hyd3-14/eliss/issues/130)) ([31b9b9d](https://github.com/Hyd3-14/eliss/commit/31b9b9d27db93b1562139c215839e2d8731b56b7))
* **review:** 修正案をコメントに持たせて1クリックで採用できるようにする ([#127](https://github.com/Hyd3-14/eliss/issues/127)) ([1719fd0](https://github.com/Hyd3-14/eliss/commit/1719fd0d2c56b542779650614c804159322b27f6))
* **review:** 孤児コメントに類似候補を示して1クリックで再アンカーできるようにする ([#129](https://github.com/Hyd3-14/eliss/issues/129)) ([2f5eca5](https://github.com/Hyd3-14/eliss/commit/2f5eca5555c4d018b3b21862dea16feae866d1ea))
* **review:** 指摘種別とブロッカー属性を追加して絞り込めるようにする ([#126](https://github.com/Hyd3-14/eliss/issues/126)) ([c88eb88](https://github.com/Hyd3-14/eliss/commit/c88eb8825cfebba9aa37dad447cd81ef90a8702f))
* **web:** LaTeXの原稿も画面で書いてPDFを確かめられるようにする ([#100](https://github.com/Hyd3-14/eliss/issues/100)) ([a70e9e9](https://github.com/Hyd3-14/eliss/commit/a70e9e98f1b9cdbd6b998ae439e2d1969ba5eaba))
* **web:** PDFの選択とコピーを段落単位にし、選択結果を受け取れるようにする ([#128](https://github.com/Hyd3-14/eliss/issues/128)) ([82eb3ca](https://github.com/Hyd3-14/eliss/commit/82eb3ca1d169d9cc823098b709857391bb5959db))
* **web:** PDFプレビューを専用ビューワへ刷新し表示位置とズームを保持する ([#120](https://github.com/Hyd3-14/eliss/issues/120)) ([a99d361](https://github.com/Hyd3-14/eliss/commit/a99d3616f57d398aa1d405b6f28c1df01ab2cda3))
* **web:** PDFを読みながらコメントを付け、該当箇所を原稿とPDFの両方で示す ([#131](https://github.com/Hyd3-14/eliss/issues/131)) ([a6cbf55](https://github.com/Hyd3-14/eliss/commit/a6cbf55035dbd720137e44085d662a3805ffef0e))
* **web:** R2の無料枠を超えそうなときにTeX Liveミラー配信を止められるようにする ([#99](https://github.com/Hyd3-14/eliss/issues/99)) ([594ae27](https://github.com/Hyd3-14/eliss/commit/594ae279db2ca997f4ca7df379443afcffc8fc30))
* **web:** Typst / LaTeX のモノクロ inline SVG アイコンを導入 ([#155](https://github.com/Hyd3-14/eliss/issues/155)) ([3e52669](https://github.com/Hyd3-14/eliss/commit/3e5266974a787791c26b0e9989ca2ed20ce78152))
* **web:** アプリUIの日英i18n（en/ja切替と辞書分離）を導入する ([#147](https://github.com/Hyd3-14/eliss/issues/147)) ([661e619](https://github.com/Hyd3-14/eliss/commit/661e61956b8b6caf72b90a89badbee7cb9bb7aff))
* **web:** アプリアイコン・ファビコン・ヘッダーロゴを案Cの赤基調デザインへ刷新する ([#135](https://github.com/Hyd3-14/eliss/issues/135)) ([1bd558e](https://github.com/Hyd3-14/eliss/commit/1bd558eb8913079c3f5b3396dee2b8e887e5bfaa))
* **web:** コンパイル対象ファイルの切替とエンジン状態表示を追加する ([#115](https://github.com/Hyd3-14/eliss/issues/115)) ([18fc6fc](https://github.com/Hyd3-14/eliss/commit/18fc6fc890e37d41cf7bdfa7c29c73b4fb2290f8))
* **web:** タイポグラフィ・OGPを統一し3カテゴリの設定モーダルを追加する ([#137](https://github.com/Hyd3-14/eliss/issues/137)) ([80ac69f](https://github.com/Hyd3-14/eliss/commit/80ac69f157e1c7f19c206204d36d66a0d6aaf208))
* **web:** テーマ切替を現在テーマ表示にし、LucideのSVGアイコンを導入する ([#96](https://github.com/Hyd3-14/eliss/issues/96)) ([d828b73](https://github.com/Hyd3-14/eliss/commit/d828b73402950f9e37b5cd9e4af5799332725278))
* **web:** パッケージ取得をSharedArrayBuffer経由にできるようページをcross-origin isolatedにする ([#110](https://github.com/Hyd3-14/eliss/issues/110)) ([e16f069](https://github.com/Hyd3-14/eliss/commit/e16f0698ad59ccf156af5d92c896acab595db327))
* **web:** ファイルツリーで名前の変更とフォルダ配下への追加をできるようにする ([#111](https://github.com/Hyd3-14/eliss/issues/111)) ([f662b2a](https://github.com/Hyd3-14/eliss/commit/f662b2a7daf2acd235ca23d53370bad4db915d0a))
* **web:** ファイルツリーの行全体クリック開閉と右クリックメニューを追加する ([#144](https://github.com/Hyd3-14/eliss/issues/144)) ([acca66b](https://github.com/Hyd3-14/eliss/commit/acca66b4caf5c5975e1e18e97ebdd4d082814590))
* **web:** ブラウザだけで.texをPDFにできるようretexをWorkerで動かす ([#95](https://github.com/Hyd3-14/eliss/issues/95)) ([c54c591](https://github.com/Hyd3-14/eliss/commit/c54c591d25e87c4869e2a5a5d91f27b560b5c40c))
* **web:** ブラウザでレビューの返信・解決・未対応絞り込みをできるようにする ([#117](https://github.com/Hyd3-14/eliss/issues/117)) ([16e25af](https://github.com/Hyd3-14/eliss/commit/16e25aff1c092e5ef903efe7a2a9a9010e564a3a))
* **web:** プロジェクト一覧と入り口画面を追加し大見出しへDisplay書体を適用 ([#153](https://github.com/Hyd3-14/eliss/issues/153)) ([0c1aeea](https://github.com/Hyd3-14/eliss/commit/0c1aeeacc9acc0efb1eb4cc1f92b8e6ede6634a5))
* **web:** ペインの幅・配置・表示モードを利用者が変えられるようにする ([#101](https://github.com/Hyd3-14/eliss/issues/101)) ([a5baa50](https://github.com/Hyd3-14/eliss/commit/a5baa5064b5a3d86ada11f1c68ed4e1662c90e72))
* **web:** ヘッダーに保存状態と未対応コメント数バッジを常設する ([#119](https://github.com/Hyd3-14/eliss/issues/119)) ([a3309d8](https://github.com/Hyd3-14/eliss/commit/a3309d840474b5ded3bc1bc058ce5f19065d8478))
* **web:** ヘッダーを4塊に整理しコメント展開時のPDF幅を確保する ([#145](https://github.com/Hyd3-14/eliss/issues/145)) ([317e111](https://github.com/Hyd3-14/eliss/commit/317e111cb4c89e0ac7d1172e58dedeeb5120a032))
* **web:** モバイル幅で1カラムと下部タブ・コメントボトムシートを提供する ([#121](https://github.com/Hyd3-14/eliss/issues/121)) ([b2225dc](https://github.com/Hyd3-14/eliss/commit/b2225dcf5c80180083ef60b89a9763150faac964))
* **web:** 固定日付のTeX LiveスナップショットをR2から同一originで配信する ([#92](https://github.com/Hyd3-14/eliss/issues/92)) ([fcff8bd](https://github.com/Hyd3-14/eliss/commit/fcff8bd43c08279da46a25fbd98bb01b3c745cd1))
* **web:** 執筆・添削・比較の目的別モードを1クリックで切り替えられるようにする ([#132](https://github.com/Hyd3-14/eliss/issues/132)) ([8b5ba63](https://github.com/Hyd3-14/eliss/commit/8b5ba6351308f7c867c9e893cb556b3a138baac1))
* **web:** 操作の見た目を抑え、原稿と紙面に集中できる画面にする ([#134](https://github.com/Hyd3-14/eliss/issues/134)) ([38266f3](https://github.com/Hyd3-14/eliss/commit/38266f3856d173ba1cdd6f0b2959ee72b208a39c))
* **web:** 画像ファイルと.bib素材の追加・プレビュー・コンパイル参照に対応する ([#122](https://github.com/Hyd3-14/eliss/issues/122)) ([3d499e1](https://github.com/Hyd3-14/eliss/commit/3d499e1a2b68155cd9047362f0f5745bc5b06dbe))
* **web:** 紙とインクのトーンに合う控えめなUXモーションとprefers-reduced-motion対応を入れる ([#146](https://github.com/Hyd3-14/eliss/issues/146)) ([4958dee](https://github.com/Hyd3-14/eliss/commit/4958dee4803bd89a06d071ceb77a8d73c9c16ff1))
* **web:** 補完・アウトライン・横断検索置換とVS Code互換ショートカットを追加する ([#123](https://github.com/Hyd3-14/eliss/issues/123)) ([a5f9408](https://github.com/Hyd3-14/eliss/commit/a5f9408c788ea981f7acfb2d59dad9fd058d803a))
* **web:** 選択範囲へのその場コメント入力と未対応スレッド巡回を追加する ([#118](https://github.com/Hyd3-14/eliss/issues/118)) ([f06eba0](https://github.com/Hyd3-14/eliss/commit/f06eba0112b22f49b0abf26bd48a320ff33f8320))
* **web:** 非NF版HackGen ConsoleをEliss MonoとしてOFL 1.1準拠でサブセット内蔵 ([#148](https://github.com/Hyd3-14/eliss/issues/148)) ([8d5602b](https://github.com/Hyd3-14/eliss/commit/8d5602b65331af0b8c1768d476dda5300ccccdd4))


### Bug Fixes

* **web:** ファビコンキャッシュ対策とOGP画像・メタ情報の文言を更新する ([#136](https://github.com/Hyd3-14/eliss/issues/136)) ([75aea21](https://github.com/Hyd3-14/eliss/commit/75aea2110b855630f778e056979901e039670e04))
* **web:** フォルダ作成・改名時に既存ファイルと同名パスになる衝突を拒否 ([#151](https://github.com/Hyd3-14/eliss/issues/151)) ([d43dddb](https://github.com/Hyd3-14/eliss/commit/d43dddb5b4b632d6b1d5310df507b40da98e0171))
* **web:** 英語UIの字間ガタつきをtext-rendering: geometricPrecisionで修正 ([#149](https://github.com/Hyd3-14/eliss/issues/149)) ([4dfdef9](https://github.com/Hyd3-14/eliss/commit/4dfdef98cc5666db147cf035c3df443021d704da))


### Performance Improvements

* **web:** LaTeXの本文を直したときにプリアンブルを読み直さないようにする ([#112](https://github.com/Hyd3-14/eliss/issues/112)) ([affc462](https://github.com/Hyd3-14/eliss/commit/affc46265b88767a6e70169e27e18ef77895a4ef))

## [0.2.0](https://github.com/Hyd3-14/eliss/compare/v0.1.0...v0.2.0) (2026-12-23)


### Features

* **design:** DESIGN.mdとCSSデザインlint・コントラスト検証を追加する ([#85](https://github.com/Hyd3-14/eliss/issues/85)) ([f61a82e](https://github.com/Hyd3-14/eliss/commit/f61a82e261629ebdf440fa7520559ef0c78b4f7c))
* **design:** 軽量デザインカタログと面コントラスト境界・モーション基盤を整備する ([#87](https://github.com/Hyd3-14/eliss/issues/87)) ([345ee72](https://github.com/Hyd3-14/eliss/commit/345ee722e9f5b0d593762d679cbc8cc0a8442819))
* **issue-template:** Issue Formsの Blocked by 欄を依存メモへ置き換える ([#46](https://github.com/Hyd3-14/eliss/issues/46)) ([25a03da](https://github.com/Hyd3-14/eliss/commit/25a03daec89afdaae1aaff3a1cfe8439289af8f0))
* **web:** Webエディタにダークモードを追加する ([#51](https://github.com/Hyd3-14/eliss/issues/51)) ([8db411f](https://github.com/Hyd3-14/eliss/commit/8db411f9ff850db29976286749a2e08d3132e0eb))
* **web:** デザインシステムを整備する（トークン化・状態色の分離・部品テスト） ([#70](https://github.com/Hyd3-14/eliss/issues/70)) ([e19bf8a](https://github.com/Hyd3-14/eliss/commit/e19bf8a1f58a36bddf00f987d124da9ad7431237))
* **web:** ハイライトの視認性を上げ、紺テーマとコメント一覧の整形を入れる ([74ac8a8](https://github.com/Hyd3-14/eliss/commit/74ac8a81f6307e363cf928c1b75552b2f57a5874))
* **web:** ファイル一覧をフォルダ階層で表示する ([#42](https://github.com/Hyd3-14/eliss/issues/42)) ([e11bfef](https://github.com/Hyd3-14/eliss/commit/e11bfef4a84c4a0b6dc3767b0bafd9e2cbc302dc))
* **web:** ブラウザで .review/ コメントを表示・追加できるようにする ([#52](https://github.com/Hyd3-14/eliss/issues/52)) ([06d3186](https://github.com/Hyd3-14/eliss/commit/06d3186c93124df6e7452c6021327bb3de5ac6ac))


### Bug Fixes

* **web:** コントロール部品からポインターカーソルを外す ([#74](https://github.com/Hyd3-14/eliss/issues/74)) ([02c819a](https://github.com/Hyd3-14/eliss/commit/02c819aada70b7f1f49b78e8a0eee023ff5c29d8))

## 0.1.0 (2026-12-12)

最初の版。release-please の導入前であるため、この版だけ手動で記録する。

### Features

* Web エディタ（Typst のブラウザ内コンパイル、PDF プレビュー、localStorage への自動保存）
* Web エディタの複数ファイル対応（ファイルツリー、相対 import の解決）
* レビュー形式と CLI の試作（`.review/` の sidecar、引用文アンカー、`add`／`list`／`reply`／`resolve`／`reanchor`／`migrate`／`stats`／`dashboard`）
