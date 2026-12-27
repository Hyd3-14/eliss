// コンピュータセキュリティシンポジウム（CSS）向けの体裁。
// A4・余白（上 22mm / 下 25mm / 左右 17mm）・2段組・ヘッダ／フッタなし。
// 本文 8 ページ以内＋付録 5 ページ以内。提出前に `preflight --max-pages 13` で確認する。
// 寸法・ページ数は最新の投稿案内と照合してから提出する。

#let css-paper(
  title-ja: "論文題目",
  title-en: "Paper Title",
  authors-ja: "著者名（所属）",
  authors-en: "Author Name (Affiliation)",
  abstract-ja: [],
  abstract-en: [],
  keywords: (),
  body,
) = {
  set document(title: title-ja)
  set page(
    paper: "a4",
    margin: (top: 22mm, bottom: 25mm, x: 17mm),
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
  set heading(numbering: "1.1")
  show heading: set text(size: 10pt)
  show heading.where(level: 1): set block(above: 1.2em, below: 0.7em)
  show heading.where(level: 2): set block(above: 1em, below: 0.6em)
  set math.equation(numbering: "(1)")
  set figure(gap: 0.8em)

  place(top + center, float: true, scope: "parent", clearance: 1.5em)[
    #align(center)[
      #text(size: 16pt, weight: "bold")[#title-ja]
      #v(0.4em)
      #text(size: 12pt, weight: "bold")[#title-en]
      #v(0.8em)
      #authors-ja \
      #authors-en
    ]
    #v(0.6em)
    #grid(
      columns: (1fr, 1fr),
      column-gutter: 8mm,
      [
        #set par(first-line-indent: 0pt)
        *あらまし*　#abstract-ja
        #if keywords.len() > 0 [ \ *キーワード*　#keywords.join("，") ]
      ],
      [
        #set par(first-line-indent: 0pt)
        #set text(lang: "en")
        *Abstract*　#abstract-en
        #if keywords.len() > 0 [ \ *Keywords*　#keywords.join(", ") ]
      ],
    )
  ]

  body
}

// 付録の見出しを「A」「B」…の番号にする。本文の末尾で `#show: appendix` と書く。
#let appendix(body) = {
  counter(heading).update(0)
  set heading(numbering: "A.1")
  body
}

#show: css-paper.with(
  title-ja: "論文題目をここに書く",
  title-en: "English Title of the Paper",
  authors-ja: "情報 太郎（Eliss 大学）",
  authors-en: "Taro Joho (Eliss University)",
  abstract-ja: [本テンプレートは CSS の体裁に合わせた Typst の雛形である。あらましは和文と英文を並べて置く。],
  abstract-en: [This template follows the CSS layout in Typst. The Japanese and English abstracts sit side by side.],
  keywords: ("セキュリティ", "Typst"),
)

= はじめに

本文は 2 段組で書く。見出しは `=` で書き、番号は自動で付く。

== 関連研究

先行研究を整理し、本研究の位置づけを述べる。

= 提案手法

数式は次のように書く。

$ f(x) = integral_0^x t^2 dif t = x^3 / 3 $ <eq:f>

式 @eq:f のように、参照もそのまま使える。

= おわりに

まとめと今後の課題を述べる。

#show: appendix

= 補足資料

付録は本文の後ろに置く。付録は 5 ページ以内に収める。
