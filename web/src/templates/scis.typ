// 暗号と情報セキュリティシンポジウム（SCIS）向けの体裁。
// A4・2段組・8ページ以内・PDF 1.5MB 以内・しおりと注釈（リンク）なし。
// 提出前に `preflight --max-pages 8 --max-size-mb 1.5 --forbid-outline` で確認する。
// 余白は暫定値。最新の投稿案内と照合してから提出する。
//
// 注意: 参照 `@ラベル`、引用 `@キー`、`#link`、`#footnote` は PDF にリンクの注釈を作る。
// 注釈を禁じる提出では使わず、式や文献の番号は本文に直接書く。

#let scis-paper(
  title: "論文題目",
  authors: "著者名（所属）",
  abstract: [],
  keywords: (),
  body,
) = {
  set document(title: title)
  set page(
    paper: "a4",
    margin: (top: 20mm, bottom: 25mm, x: 17mm),
    columns: 2,
    header: none,
    footer: none,
  )
  set columns(gutter: 8mm)
  set text(
    font: ("New Computer Modern", "Noto Serif JP", "Noto Serif CJK JP"),
    size: 9pt,
    lang: "ja",
  )
  set par(justify: true, leading: 0.7em, first-line-indent: (amount: 1em, all: true))
  // しおり（アウトライン）を作らない
  set heading(numbering: "1.1", bookmarked: false)
  show heading: set text(size: 10pt)
  show heading.where(level: 1): set block(above: 1.2em, below: 0.7em)
  show heading.where(level: 2): set block(above: 1em, below: 0.6em)

  place(top + center, float: true, scope: "parent", clearance: 1.5em)[
    #align(center)[
      #text(size: 16pt, weight: "bold")[#title]
      #v(0.6em)
      #authors
    ]
    #v(0.6em)
    #set par(first-line-indent: 0pt)
    *あらまし*　#abstract
    #if keywords.len() > 0 [ \ *キーワード*　#keywords.join("，") ]
  ]

  body
}

#show: scis-paper.with(
  title: "論文題目をここに書く",
  authors: "情報 太郎（Eliss 大学）",
  abstract: [本テンプレートは SCIS の体裁に合わせた Typst の雛形である。8 ページ以内・PDF 1.5MB 以内・しおりと注釈なしで書き出せる。],
  keywords: ("暗号", "Typst"),
)

= はじめに

本文は 2 段組で書く。見出しは `=` で書き、番号は自動で付く。

== 関連研究

先行研究を整理し、本研究の位置づけを述べる。

= 提案方式

数式は次のように書く。

$ f(x) = integral_0^x t^2 dif t = x^3 / 3 quad (1) $

= おわりに

まとめと今後の課題を述べる。

= 参考文献

+ 著者名，"論文題目"，雑誌名，2026．
