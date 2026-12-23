# ホスト層の WASI 実装には retex 同梱の wasi.js を使う

retex のホスト層（WASI の受け側）は自前で書かず、公式アーカイブに同梱される wasi.js をそのまま使う。同梱の適合性テストが wasi.js 前提で書かれており、自前実装は ABI 解釈のずれを持ち込む。Eliss 側の実装は Web Worker とパッケージ取得の層に絞る。
