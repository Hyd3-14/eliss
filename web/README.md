# Eliss Web エディタ（v0 試作）

ブラウザだけで動く Typst と LaTeX のエディタの試作です。左で原稿を編集すると、ブラウザ内でコンパイルして右に PDF プレビューを出します。原稿をサーバーへ送ることはありません。原稿は localStorage に自動保存されます。

原稿は複数ファイルに分けられます。左端のファイル一覧で、ファイルの追加（`chapters/intro.typ` のようにディレクトリを含むパスも可）、切り替え、名前の変更、削除ができます。フォルダ行からは、そのフォルダ配下へ直接追加できます。名前を変えると、そのファイルへのコメントも追従します。一覧は上下キーで移り、左右キーでフォルダを開閉し、F2 で名前を変えられます。`main.typ` と `main.tex` の名前は変えられません。`#import "chapters/intro.typ": ...`、`#include "chapter.typ"`、`\input{sections/intro}` のような相対パスは原稿ルートを基準に解決されます。フォルダごとの名前の変更は未対応です。

画像（PNG・JPEG・GIF・WebP・SVG）と `.bib` は、ファイル一覧の下の取り込みボタンから手元のファイルを追加できます（追加先のフォルダを選んでいればその中へ入ります）。画像は開くとプレビューになり、`#image("figures/chart.png")` のような相対パスで原稿から参照できます。LaTeX の `\includegraphics` が読めるのは PNG と JPEG です。画像も base64 にして `localStorage` へ保存するため、保存できるのは原稿と合わせて数 MB までで、超えるとヘッダーに保存失敗が出ます。

デスクトップ幅では、ファイル一覧とコメント欄の開閉・左右の入れ替え、ペインの境界のドラッグ（または左右キー）による幅の調整、ヘッダーの「エディタのみ／分割／PDFのみ」の切り替えができます。ヘッダーの「執筆／添削／比較」（Ctrl+Shift+1／2／3、コマンドパレットからも可）は配置をまとめて切り替え、各モードでの手直しを覚えます。配置はブラウザに保存します。

画面の幅が 760px 以下のときは 1 カラムになり、下のタブ（ファイル／編集／プレビュー／コメント）で画面を切り替えます。ファイルを選ぶと編集タブへ移ります。コメントは原稿の下のボトムシートに出ます。デスクトップ用の配置の保存値（開閉や表示モード）は、この幅では使いません。実機の iPhone ではまだ確認していません。

PDF プレビューの上のバーで、ページの移動、拡大・縮小、幅合わせ、ページ全体の表示ができます。原稿を編集して PDF が更新されても、見ている位置と倍率は変わりません。PDF の文字は選択してコピーできます。選択は段の中で行を追い、折り返しと行末のハイフンをつないだ段落としてコピーします（ダブルクリックで単語、3回で行、4回で段落）。コピーを禁じた PDF では、ブラウザの選択のままにします。PDF 内のリンクと文書内検索は未対応です。

コンパイル対象は任意の `.typ` か `.tex` で、ヘッダーの「コンパイル対象」か、ファイル一覧の行の「コンパイル対象にする」ボタンで切り替えます。一覧では対象のファイルに印が付きます。エンジンは拡張子で決まり、ヘッダーに状態（待機／パッケージ取得中／組版中／成功／エラー件数）と並べて表示します。`main.tex` は、無ければセレクタで選んだときにサンプルから作ります。

別のエンジンのファイルを開くと、そのエンジンの `main.typ` / `main.tex` が対象になります（`main.tex` が無い間は変わりません）。同じエンジンのファイルを開くだけでは対象は変わりません。対象を削除すると、同じエンジンの main、無ければ `main.typ` に戻ります。`main.typ` は LaTeX の原稿だけを書くときも残り、削除できません。

ヘッダーには保存状態（保存中…／保存済み／保存失敗）と、プロジェクト全体の未対応コメント数を常に表示します。件数のボタンを押すと、コメント欄を開いてそこへ移ります。

レビューコメントは `.review/threads/*.json`（[レビュー形式](../docs/review-format.md)）として原稿と一緒に保存します。コメント欄でスレッドを選ぶと、返信、解決、再オープンができます（解決済みへの返信は未対応に戻ります）。原稿が書き換わって孤児になったスレッドを選ぶと、似た箇所の候補が出て「ここに再アンカー」で付け直せます。候補が無いときや違うときは、原稿を選択して「選択範囲に再アンカー」か「修正済みとして解決」を使います。「未対応のみ」で解決済みを一覧から外せます。原稿か PDF の範囲を選ぶと、その場でコメントを付けられます。スレッドを選ぶと、原稿と PDF の両方で該当箇所を示します。修正案の付いたコメントは差分で表示し、「採用」で引用文を置き換えてスレッドを解決にします（引用文を特定できないときは採用できません）。コメント欄の上下の矢印は、開いているファイルの未対応コメントを原稿の順に巡回します。

Git 連携、認証、サーバー側コンパイルは入っていません（後続の PR で扱います）。

## 構成

| 部品           | 版                                    | 役割                                                        |
| -------------- | ------------------------------------- | ----------------------------------------------------------- |
| Solid          | solid-js / @solidjs/web 2.0.5         | UI（Signal、async な deferred memo でコンパイル結果を持つ） |
| Vite+          | vite-plus 1.9.0（vp）                 | ビルド、lint（Oxlint）、format（Oxfmt）の統合ツールチェーン |
| CodeMirror     | 6.0.2                                 | コードエディタ（Solid から命令的にマウント）                |
| typst.ts       | @myriaddreamin/typst.ts 0.7.0         | ブラウザ内 Typst コンパイラ（WASM）                         |
| PDF.js         | pdfjs-dist 6.5.438                    | PDF プレビューの描画（canvas と文字の層）                   |
| textglide      | 0.1.0                                 | PDF プレビューの選択とコピー                                |
| Cloudflare CLI | cf 1.0.0                              | Workers への配信（cloudflare.config.ts、Build Output v1）   |
| パッケージ管理 | pnpm 12.17.0（packageManager で固定） | 依存導入とスクリプト実行                                    |

状態は App.tsx の Signal が持ちます。原稿のファイル群（パス → ソース文字列の1つの値）、開いているファイルのパス、エントリ、コンパイル中かどうかと進捗、結果の診断、PDF のバイト列と保存用の URL です。コンパイル層（`src/typst.ts` と `src/tex.ts`）はファイル群を受け取り、毎回すべてを仮想ファイル空間へ登録し直してコンパイルします。ファイル群の型と保存は `src/files.ts` にあります。コンパイル結果は Solid 2.0 の `createDeferred`（async memo）で保持し、再コンパイル中も直前の PDF と診断を表示し続けます。エラーがあっても PDF ができていれば表示し、診断を並べます。

コンパイルはコンパイラごとに1本ずつ実行します。実行中に編集があれば、終わったあとに最新の内容だけをもう1回コンパイルします。途中では打ち切りません。LaTeX の実行中でも、Typst への切り替えは待たせません。

### PDF プレビュー

`src/pdf-viewer.tsx` が PDF.js で描きます。PDF.js の本体は最初の PDF を表示するときに動的 import で読み込み、Worker は同じ origin の静的アセットから起動して使い回します。どちらも CDN は使いません。公開直後の JavaScript 機能が無いブラウザでも動くように、`legacy` ビルドを使います。

- 描くのは、見えているページとその前後1画面分だけです。離れたページの canvas は捨てます。
- 新しい PDF が届くと、見えているページを描き終えてから差し替えます。表示の中央にあったページとその中の割合を覚えておき、差し替え後やペインの幅が変わった後に戻します。
- PDF.js の wasm（JPEG 2000 と JBIG2 の画像、ICC プロファイルの色変換）と、埋め込まれていないフォントや CMap は配信していません。Typst と retex の出力には要りませんが、原稿に画像や PDF の取り込みを足すときは見直します。

選択とコピーは textglide が受け持ち、`src/pdf-selection.ts` がつなぎます。

- `PdfViewer` の `onSelect` は、選択が決まるか無くなるたびに、本文と、ページごとの矩形（ページに対する割合）と文字範囲を渡します。原稿が更新されて PDF が差し替わると、選択は消えて `null` が届きます。
- PDF.js は Typst のハイフン（U+00AD）を文字の層から落とします。`src/pdf-text.ts` が描画命令と照らして戻します。文字範囲は、戻した後の文字列で数えます。
- 段落の境界は、textglide の判定を PDF の文字の大きさで補正します。見出しと直後の本文は、間隔が狭いと1つの段落になります。
- 2段組みと判定するには、各段に3行以上と、文字の大きさに見合う段間が要ります。満たさないページでは、左右の段を続けて読みます。
- 数式は文字の並びとしてコピーします。分数や添字の順序は保証しません。

PDF の選択とコメントの対応は、`src/pdf-source.ts` が文字列の一致で決めます。空白、改行、記法の記号の違いは無視します。

- PDF から原稿へは、開いているファイル、コンパイル対象、ほかの原稿の順に探します。同じ文字列が複数あるときは、前後の文脈で見分けます。
- 一致しないときは、文字が最も重なる段落か、直前の文に続く段落を候補にし、一致しないことと対象の段落を保存前に示します。候補を決められないときは保存せず、エディタで範囲を選ぶよう案内します。
- 入力を開いている間は対象を固定します。原稿が更新されて PDF の選択が消えても、下書きは残ります。
- 原稿から PDF へは、スレッドの引用文と一致する箇所を示します。数式などで全体が一致しないときは、一致する部分だけを示します。1つも無ければ何も示しません。
- コピーを禁じた PDF では、選択からコメントを付けられません。

### 編集支援

- 補完: Typst は `@`（ラベル・`.bib` のキー）、`#`（主な関数）、`#include "` などの中（ファイルパス）、見出し行（既存の見出し）で出ます。LaTeX は `\ref{`、`\cite{`、`\input{`、`\includegraphics{`、`\section{` の中で出ます。
- アウトラインはファイル一覧の下に、開いている原稿の見出しを並べます。
- 全ファイルの検索と置換（`Ctrl+Shift+F`）は大文字と小文字を区別し、画像と `.review/` を除きます。置換は確認してから実行します。開いていないファイルの置換は元に戻せません。
- コマンドパレットは `Ctrl+Shift+P`（またはヘッダーのボタン）です。
- エディタは VS Code と同じキーで行の複製（`Alt+Shift+↑↓`）・移動（`Alt+↑↓`）・削除（`Ctrl+Shift+K`）・コメント切り替え（`Ctrl+/`）・次の一致の選択（`Ctrl+D`）ができ、`Alt+クリック` でカーソルを足せます。見出し、行末の括弧、`\begin` は行番号の横で畳めます。
- PDF の文字を `Alt+クリック` すると原稿へ戻ります。コンパイラから位置の対応表（ソースマップ / SyncTeX）を受け取っていないため、文字列の一致で探すベストエフォートです。同じ語句が複数あると別の位置へ移ることがあり、数式、参照番号、関数が生成した文字、図の中の文字は見つからないことがあります。`Alt+クリック` を OS が使う環境や、タッチ操作では使えません。

### 保存の形式

localStorage のキー `eliss-web:project` に、`{ "files": { "main.typ": "...", "chapters/intro.typ": "..." }, "active": "main.typ", "entry": "main.typ" }` の JSON を保存します。`entry` はコンパイル対象の `.typ` か `.tex` のパスで、無いか該当ファイルが無ければ `main.typ` とみなします。このキーが無いときは、v0 の単一ファイルの保存（キー `eliss-web:main.typ`）を `main.typ` として読み込みます。v0 のキーは消さずに残します。

### カーソルと操作可能性

人差し指のポインター（`cursor: pointer`）はハイパーリンクだけに使う。ボタン、ファイル一覧の項目、診断行のようなコントロール部品には付けない。操作できるかどうかは、カーソルではなく部品自身の見た目（枠、背景、塗り、ホバー時の背景や下線）で示す。ドラッグ、リサイズ、テキスト入力、使用不可のように、操作や状態そのものを表すカーソルは、この基準の対象外とする。

## CDN から読み込むもの

コンパイラの WASM は約 7.6MB あり、Workers の静的アセットには載せません。実行時に jsDelivr から版固定で読み込みます。

- コンパイラ WASM: `@myriaddreamin/typst-ts-web-compiler@0.7.0`（jsDelivr npm）
- 標準フォント: typst 本家の `typst/typst-assets@v0.13.1`（Libertinus Serif、New Computer Modern、DejaVu Sans Mono）
- 日本語フォント: Noto Fonts 公式 `notofonts/noto-cjk` の SubsetOTF/JP から Noto Serif JP と Noto Sans JP の Regular / Bold（SIL Open Font License 1.1）

初回表示時はこれらの取得とコンパイラ初期化が終わるまでプレビューが出ません。

## LaTeX のコンパイル

`src/tex.ts` の `compileTex(files, { entry, onProgress })` が、専用の Web Worker で retex 2.11.0 を動かし、`compileToPdf` と同じ形で PDF と診断を返します。Worker と `retex.wasm` は、LaTeX の原稿を初めてコンパイルするときに読み込みます。

- `src/tex-worker.ts`: retex の実行。`retex.wasm`（約 21 MiB）と `wasi.js` は git に入れず、`dev`・`build`・`cf build` の開始時に Vite プラグイン（`scripts/retex-assets.mjs`）が公式アーカイブから `src/vendor/retex/` へ取得し、SHA-256 を照合します。2回目以降は取得しません。
- `src/preamble-image.ts`: プリアンブルイメージの照合と、再開・やり直しの判断（[ADR 0007](../docs/adr/0007-keep-preamble-image-in-worker-memory.md)）。本文だけを編集したときは、プリアンブルを読み終えた時点から再開します。イメージは Worker のメモリに約 306〜546 MiB を使い、再読み込みで消えます。
- `src/tex-fetch.ts`: 同一 origin の `/tlnet/<日付>/` からのパッケージ取得。cross-origin isolated なページでは SharedArrayBuffer、それ以外では同期 XHR を使います（[ADR 0005](../docs/adr/0005-cross-origin-isolation.md)）。
- `src/tex-cache.ts`: 取得したパッケージと format の OPFS への保存（[ADR 0002](../docs/adr/0002-opfs-for-retex-cache.md)）。OPFS が使えないときは Worker のメモリにだけ残します。

## 開発

前提は Node.js 22.12 以上と pnpm です。

```sh
pnpm install
pnpm dev        # 開発サーバー（vp dev）
pnpm build      # ビルド（vp build）。Cloudflare の Build Output が .cloudflare/output/v1 に出る
pnpm check      # lint と format の検査（vp check）
pnpm test:smoke # Node 向け typst.ts コンパイラでサンプル原稿を PDF 化するスモークテスト
pnpm test:mount # vitest＋happy-dom で App のマウント、コンパイラ初期化経路、診断マーカーを確かめるテスト
pnpm test:bundle # build の後に実行。成果物を走査し、未解決 import のスタブが混ざっていないことを確かめる
pnpm test:e2e   # Playwright でビルド済みプレビューを実ブラウザで開く e2e（下記）
```

### 実ブラウザ e2e（Playwright）

`editor.spec.ts` はコンパイラの初期化完了とエディタの操作可否、既定の原稿でのコンパイル成功と PDF プレビューの表示、壊れた原稿での診断マーカーとエラー表示を確認します。`multi-file.spec.ts` は、サブディレクトリのファイルの相対 import の解決、ファイルを切り替えたときと再読み込み後の内容の保持、v0 の保存からの移行を確認します。`isolation.spec.ts` は、応答の COOP と COEP、ページの `crossOriginIsolated`、その状態での Typst のコンパイル成功を確認します。`pdf-viewer.spec.ts` は、4ページの原稿で、複数ページと高解像度の描画、文字の選択、再コンパイル後の位置と倍率の保持、ページ移動と倍率の操作を確認します。`pdf-selection.spec.ts` は、2段組み・行末のハイフン・数式・和文の原稿で、選択の輪郭、コピーした文字列、`onSelect` の結果を確認し、コピーを禁じた PDF（`copy-forbidden.pdf`）で textglide を使わないことを確認します。`pdf-comment.spec.ts` は、PDF の選択から付けたコメントがエディタ・コメント欄・PDF に示されること、数式と原稿に無い文字列の扱い、スレッドを選んだときのスクロールと倍率への追従を確認します。`test:mount`（happy-dom）では WASM とフォントの実取得を通らないため、初期化の失敗やマウントの失敗といった実ブラウザでしか起きない回帰はこの e2e で捕まえます。ブラウザは Chromium のみで、`pnpm exec playwright install chromium` で取得します（CI でも同じ手順）。

`tex.spec.ts` は、開発サーバーの空ページで `compileTex` を直接呼び、jlreq の最小文書の PDF 化、再読み込み後の再取得なし、プリアンブルイメージからの再開とやり直し、進捗の通知、取得失敗時の診断を確認します。`tex-editor.spec.ts` は、ビルド済みの画面で LaTeX 原稿の作成、`\input` 先の編集の反映、未定義の命令の診断と PDF の併記を確認します。どちらも TeX Live スナップショットのローカルコピーが要るため、`scripts/tlnet-mirror fetch` の取得先（`.tlnet-snapshot/<日付>/`）か `ELISS_E2E_TLNET_DIR` のフォルダが無ければスキップします。CI にはこのコピーが無いので、CI ではスキップされます。

この VM のように egress プロキシの都合で Chromium から jsDelivr へ直接出られない環境では、`ELISS_E2E_CDN_CACHE=1` を付けると cdn.jsdelivr.net へのリクエストを curl のキャッシュ（既定は `~/workspace/eliss-diag/cache`、`ELISS_E2E_CACHE_DIR` で変更可）から返すローカル専用の逃がしが効きます。CI では不要です。

コンパイルエラーと警告は、診断パネルに加えてエディタ内にも出ます（該当範囲への波線と、行番号の横のマーカー。エラーは赤、警告は黄）。診断が更新されるたびにマーカーも追従し、解消されると消えます。

`test:bundle` が要る理由: typst.ts の web コンパイラ（`@myriaddreamin/typst-ts-web-compiler`）は optional な peer dependency で、依存の宣言が漏れると vp build は成功扱いのまま動的 import を実行時エラーのスタブに置き換え、本番でだけ初期化に失敗します。ビルドの終了コードや警告では検出できないため、成果物の文字列で検査します。このパッケージは typst.ts と同じ版で dependencies に明示します。

## デプロイ（Cloudflare Workers）

配信は静的アセットに Worker を足した形です。Worker のエントリは `worker/index.ts` で、設定は `cloudflare.config.ts` です。`/tlnet/<日付>/` へのアクセスだけ Worker が先に処理し（`runWorkerFirst`）、固定日付の TeX Live スナップショットを R2 バケット `eliss-tlnet`（バインディング `TLNET_BUCKET`）から返します。それ以外のパスは従来どおり静的アセットへ渡されます。

ページを cross-origin isolated にするため、すべての応答に COOP と COEP を付けます（[ADR 0005](../docs/adr/0005-cross-origin-isolation.md)）。静的アセットの分は `public/_headers`、`/tlnet/` の分は `worker/index.ts` にあるので、値を変えるときは両方を直します。

```sh
pnpm exec cf build    # cf が vp build へ委譲し、Build Output を作る
pnpm exec cf auth login   # 初回のみ。本人の Cloudflare アカウントでログインする
pnpm exec cf deploy   # ビルド済みの出力をデプロイする
```

`cf deploy` はアカウントへの実書き込みなので、この repo の試作では手順だけを残し、実行は所有者が行います。TeX Live スナップショットの取得・R2 への投入・疎通確認の手順は [`docs/operations/tlnet-mirror.md`](../docs/operations/tlnet-mirror.md) にあります（バケット作成と投入を先に行ってからデプロイします）。
