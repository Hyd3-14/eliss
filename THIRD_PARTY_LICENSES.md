# サードパーティライセンス

Eliss が同梱・配信するサードパーティ製フォントおよびブランドアイコンのライセンスと帰属表示をまとめます。Eliss 本体のハイブリッドライセンス境界（`.review/` 仕様・スキーマ・CLI/MCP = **MIT**、Web アプリ本体およびリポジトリ既定 = **AGPL-3.0-or-later**）については、[`NOTICE`](NOTICE)、[`LICENSE`](LICENSE)、[`packages/review-core/LICENSE`](packages/review-core/LICENSE) を参照してください。

## Eliss Mono

- 元フォント: [`yuru7/HackGen`](https://github.com/yuru7/HackGen) v2.10.0（非 NF 版 `HackGen Console` Regular 400 / Bold 700）
- 著作権表示: `Copyright (c) 2019, Yuko OTAWARA`
- ライセンス: SIL Open Font License 1.1（全文は [`web/public/fonts/eliss-mono/OFL.txt`](web/public/fonts/eliss-mono/OFL.txt) に同梱）
- 改変内容: Web 配信向けに ASCII / Latin / Greek / Cyrillic / 数式・罫線記号 / かな / 全角記号 / JIS X 0208（第1・第2水準漢字）でサブセット化し、`unicode-range` 分割 WOFF2（40チャンク）へ変換しました。SIL OFL 1.1 の予約フォント名（Reserved Font Name）規定に従い、予約名 `HackGen` / `白源` をフォントの `name` テーブル（ID 1, 3, 4, 6, 16, 18, 21）および CSS `font-family` から外し、`Eliss Mono` へ改称しています。

## Gen Interface JP

- パッケージ: [`gen-interface-jp`](https://github.com/yamatoiizuka/gen-interface-jp)（UI 向け 400 / 700 ウェイトを同梱）
- ライセンス: SIL Open Font License 1.1（`node_modules/gen-interface-jp/OFL.txt`）

## Fraunces

- パッケージ: [`@fontsource/fraunces`](https://fontsource.org/fonts/fraunces)（ブランドロゴ・OGP 向け 700 ウェイトを同梱）
- 著作権・ライセンス: Google Inc. / SIL Open Font License 1.1（`node_modules/@fontsource/fraunces/LICENSE`）

## Typst logo mark

- 出典: Typst GmbH — [Typst Brand Guidelines](https://typst.app/press/)（Simple Icons `typst` 経由の標準ベクターパスを `web/src/icons.tsx` に inline SVG として収録）
- 用途・条件: ファイル形式・エンジン識別（`.typ` / Typst プロジェクト）の参照用途に限定して使用し、形状改変を行わず単色 `currentColor` で表示します。Eliss は Typst GmbH の公式製品・提携サービスではありません（独自ブランドロゴとは混同しない配置に留めます）。

## LaTeX logo icon

- 出典: [Simple Icons](https://simpleicons.org/)（`latex`）
- ライセンス: CC0 1.0 Public Domain（`web/src/icons.tsx` に inline SVG として収録し、ファイル形式・エンジン識別用途に単色 `currentColor` で表示）
