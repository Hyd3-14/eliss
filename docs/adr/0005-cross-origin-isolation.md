# パッケージ取得は cross-origin isolation を前提にする

ブラウザでパッケージ取得を待つ方式は、SharedArrayBuffer を主経路とし、同期 XHR をフォールバックにする。その前提としてページに COOP／COEP ヘッダを付け、cross-origin isolated な状態にする。代償として外部リソースの読み込みに制限がかかるため、Typst 側の CDN 読み込みと両立するかは適用前に確認する。

ヘッダの値は `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: credentialless` にする（2026-12-24、#83）。`require-corp` は採らない。jsDelivr は現在 `Cross-Origin-Resource-Policy: cross-origin` を返すが、`require-corp` では配信元がこのヘッダを付け続けることに依存し、付けない外部リソースを後から足せない。代償として、`credentialless` で隔離されないブラウザでは同期 XHR のフォールバックになる。
