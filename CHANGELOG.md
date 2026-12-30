# Changelog

このプロジェクトの変更点を記録する。`v0.2.0` 以前（旧 SemVer）の記録をここに残す。CalVer（`2026.12.0` 以降）のリリースノートは [GitHub Releases](https://github.com/Hyd3-14/eliss/releases) を管理元とし、この file には追記しない。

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
