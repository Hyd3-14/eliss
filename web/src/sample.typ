#set document(title: "Eliss サンプル原稿")
#set page(paper: "a4", margin: (x: 20mm, y: 24mm))
#set text(
  font: ("New Computer Modern", "Noto Serif JP", "Noto Serif CJK JP"),
  size: 10.5pt,
  lang: "ja",
)
#set par(justify: true, leading: 0.9em)

#title()

= はじめに

これは Eliss の Web エディタで編集するサンプル原稿です。原稿はブラウザの中でコンパイルされ、右側に PDF として表示されます。サーバーへ原稿を送ることはありません。

日本語の文章と English text を混ぜて書けます。数式も書けます。

$ integral_0^1 x^2 dif x = 1/3 $

== このエディタの特徴

- 左側で原稿を編集すると、自動で再コンパイルされます
- 原稿はブラウザ内（localStorage）に自動保存されます
- コンパイルエラーは位置つきで下のパネルに出ます

= おわりに

左の原稿を書き換えて、プレビューが追従することを確かめてください。わざと文法エラーを入れると、エラー表示の動きも確認できます。
