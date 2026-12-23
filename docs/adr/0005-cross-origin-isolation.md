# パッケージ取得は cross-origin isolation を前提にする

ブラウザでパッケージ取得を待つ方式は、SharedArrayBuffer を主経路とし、同期 XHR をフォールバックにする。その前提としてページに COOP／COEP ヘッダを付け、cross-origin isolated な状態にする。代償として外部リソースの読み込みに制限がかかるため、Typst 側の CDN 読み込みと両立するかは適用前に確認する。
