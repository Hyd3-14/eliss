# デザインシステム

Web エディタ（`web/`）の見た目の基準になる記録。トークンと部品の決まりはここで決め、画面側はここの値とクラスで組む。Issue [#58](https://github.com/Hyd3-14/eliss/issues/58) の完了条件「トークンと部品カタログの基準になる記録が repo 内にある」に対応する。

トークン定義の実体は `web/src/styles/tokens.css`、部品・レイアウトの実体は `web/src/styles.css`。この文書と実装が食い違ったら、どちらが正かを確認して両方を直す。

## トークン

### 色

テーマはライト／ダーク／紺の3つ。切り替えは html 要素の `data-theme` 属性1か所で、色は全テーマで同じ名前の変数を使う。テーマごとに変数を増やさない。

| 変数 | 役割 | ライト | ダーク | 紺 |
|---|---|---|---|---|
| `--bg` | 画面の地 | #f6f6f0 | #191914 | #0b1322 |
| `--surface` | パネルや入力欄の面 | #fefefb | #23231d | #13203a |
| `--text` | 本文 | #171712 | #ecece2 | #e9eef8 |
| `--muted` | 補助テキスト、解決状態 | #5c5c52 | #aca99b | #9db1d1 |
| `--accent` | ブランド色、未対応状態、選択の罫 | #c2410c | #fb923c | #f5a83d |
| `--border` | 罫線 | #d8d8cc | #3c3c33 | #2b3d63 |
| `--error-bg` | 診断エラーの面 | #fdf0e9 | #3d2517 | #2a1e2e |
| `--selected-bg` | 選択中の一覧項目の面 | #f6cf9f | #6b4423 | #2e56a3 |
| `--on-accent` | アクセント地の上の文字 | #fff | #221203 | #221203 |
| `--preview-bg` | プレビューの地（最も沈んだ面） | #e9e9e0 | #11110d | #060c18 |
| `--selection-bg` | エディタの選択範囲 | #f0b27a | #96622a | #2e56a3 |
| `--active-line` | 引用ブロックなどの薄い面 | #f3efe4 | #2b2b22 | #18294c |
| `--review-bg` | 未対応コメントのハイライト | rgba(194, 65, 12, 0.3) | rgba(251, 146, 60, 0.32) | rgba(245, 168, 61, 0.3) |
| `--review-bg-selected` | 選択中コメントのハイライト | rgba(194, 65, 12, 0.48) | rgba(251, 146, 60, 0.5) | rgba(245, 168, 61, 0.48) |
| `--review-resolved-bg` | 解決コメントのハイライト | rgba(92, 92, 82, 0.25) | rgba(172, 169, 155, 0.28) | rgba(157, 177, 209, 0.26) |
| `--syntax-string` | シンタックス: 文字列・リンク | #2b6a3e | #86c993 | #7fd49c |
| `--syntax-number` | シンタックス: 数値・数式 | #1d5b8c | #7cb8eb | #79bfff |
| `--syntax-type` | シンタックス: 型・キー・引用・プロパティ | #6c3b8e | #c9a0e6 | #c8a5f2 |

色を直書きしない。テーマ定義（`:root` と `data-theme` の3ブロック）の外に色リテラルを置かない。

### 書体

UI 全体（12〜15px）は `gen-interface-jp` の 400 / 700 の 2 ウェイトのみを `web/src/main.tsx` で読み込む（CSS の `font-family` 名は `"Gen Interface JP"`）。20px 以上の大見出し（プロジェクト一覧の `h1` 等、#61）では `gen-interface-jp/display-700.css`（`"Gen Interface JP Display"`、ウェイト 700）を読み込み、`--font-display` と `--font-display-title`（24px）を適用する。12〜16px の小見出しやエディタラベルには使わない。ブランドロゴ `"Eliss"` と OGP は `@fontsource/fraunces/700.css`（`"Fraunces"`）を使う。

エディタの等幅フォントはローカルの HackGen 系を `local()` とスタック先頭で最優先し（追加通信ゼロ）、未導入環境向けには非 NF 版 `HackGen Console v2.10.0`（Regular 400 / Bold 700）を SIL OFL 1.1 に従い予約フォント名（`HackGen` / `白源`）を外した別名 `Eliss Mono` として `unicode-range` 分割 WOFF2（`/fonts/eliss-mono/`、40チャンク計 9.48MB、JIS X 0208 第1・第2水準＋ASCII/Latin/数式/かな）でオンデマンド配信する。著作権表示とライセンス全文は `THIRD_PARTY_LICENSES.md` と `web/public/fonts/eliss-mono/OFL.txt` に同梱する。

| 変数 | 値 | 用途 |
|---|---|---|
| `--font-ui` | `"Gen Interface JP", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif` | UI 全体（12〜15px）、コメント入力ツールチップ |
| `--font-display` | `"Gen Interface JP Display", var(--font-ui)` | 20px 以上の大見出し（プロジェクト一覧 `h1` 等）専用 |
| `--font-brand` | `"Fraunces", serif` | ヘッダーの `"Eliss"` ワードマーク |
| `--font-editor-mono` | `"HackGen Console NF", "HackGen Console", "HackGen35 Console NF", "HackGen", "Eliss Mono", "SFMono-Regular", Consolas, "Noto Sans Mono", monospace` | エディタ等幅（既定）、ファイル名 |
| `--font-editor-mincho` | `"Shippori Mincho", "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif` | エディタ明朝 |
| `--font-editor-gothic` | `"Gen Interface JP", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif` | エディタゴシック |

### 文字サイズ

テーマで変わらないため、定義は `:root`（ライト）だけに置く。フォントサイズは次のトークン以外を使わない。

| 変数 | 値 | 用途 |
|---|---|---|
| `--font-caption` | 11px | バッジ、メタ情報 |
| `--font-small` | 12px | ボタン、パネルの見出し、状態表示 |
| `--font-body` | 12.5px | パネル本文、ファイルツリー |
| `--font-editor` | 13px | エディタ本文、プレビューの空表示 |
| `--font-title` | 15px | アプリのタイトル |
| `--font-display-title` | 24px | 20px 以上の大見出し（プロジェクト一覧 `h1` 等、`--font-display` と併用） |

### 角丸

| 変数 | 値 | 用途 |
|---|---|---|
| `--radius` | 2px | ボタン、バッジ、入力欄の角丸はすべてこれ |

### 余白

padding と gap はトークン化していない。置き方は次の規約で揃える。

- 基本の段は 4px、8px、16px。詰める場合は 2px、6px、余裕を持たせる場合は 12px、14px、PDF のページ間は 24px を使う。これ以外の値を新しく足さない。
- 同種の部品では同じ組み合わせを使う（ボタンは `6px 14px`、パネル内の項目は `4px 8px`、パネル自体は `8px 16px` を基準にする）。

### 原稿の組み方

エディタ本文は設定モーダル（`Ctrl+,`）で書体・文字サイズ（11〜28px、既定 13px）・行間（1.6 / 1.8 / 2.0、既定 1.8）・1 行文字数（40 / 48 / 無制限、既定 48）を切り替えられる。既定の 13px のときはインライン変数を外し、狭い画面では `--font-editor`（16px）を活かす。エディタ（`.cm-editor`）にフォーカスがあるときは `Ctrl/Cmd + =`（`+`）・`-`・`0` で拡大・縮小・リセットでき、コマンドパレットからも操作できる（エディタ外ではブラウザ標準ズームを妨げない）。ペインが広いときは行番号ごと中央に置く。余白は `.cm-line` に付け、現在行の面とクリックをペインの右端まで効かせる。行番号の面は本文と同じ `--surface` で、罫は引かない。フォーカスはカーソルと現在行の面で示し、枠は付けない。

### モーション

時間とイージングだけをトークン化し、テーマでは変えないため定義は `:root`（ライト）だけに置く。新しい時間・イージングの値を足すときはここへ先に足し、`var(--…)` で参照する。色の変化（`background-color`、`color`、`border-color`）の遷移は常時付けてよい。空間移動（`scale`、`translate`）と透明度の遷移は `@media (prefers-reduced-motion: no-preference)` の中でのみ付け、動きを減らす設定では色の変化だけを残す。グローバルな `animation-duration: 0.01ms` のような一律の打ち消しは使わない。根拠は `modern-web-guidance retrieve motion` / `natural-interactions` / `animate-element-entry-exit`（`WEB` ではなく mise 固定の `modern-web-guidance` コマンドで確認する）。

| 変数 | 値 | 用途 |
|---|---|---|
| `--duration-fast` | 120ms | ボタンのホバー・押下、入力欄の枠など短い遷移 |
| `--duration-base` | 200ms | 一覧項目の選択遷移、要素の出現 |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | 減速するイージング。遷移はすべてこれで統一する |

要素の出現は `@starting-style` で開始状態（透明・わずかに下）を定義し、`no-preference` の中でのみ遷移させる。キーボードフォーカスは常時 `:focus-visible` の輪（`2px solid var(--accent)`、offset `2px`）で示す。

## 境界設計（面コントラスト優先）

ペイン・パネル・診断面の境界は罫で引かず、面の色差で分ける。既存の `--bg` / `--surface` / `--preview-bg` / `--active-line` / `--selected-bg` の組み合わせだけで分離する（Issue #86 で適用。#108 で面の割り当てを見直し、ダークと紺の `--preview-bg` を `--bg` より暗くした）。

- 外した罫: アプリヘッダーの下罫、ファイルツリーの右罫とファイル追加欄の上罫、エディタペインの右罫、レビューパネルの上・右罫、コメント追加フォームの上罫、診断パネルの上罫、狭い画面の帯の下罫。
- 面の割り当て: エディタだけを `--surface` にし、ヘッダー・ファイルツリー・レビューパネル・診断・下部タブは `--bg`、プレビューは操作バーも含めて `--preview-bg` にする。副ボタンは面を持たない。
- 残す境界: 状態を示す意味のある線（一覧項目の左罫、孤児の破線、引用ブロックの左罫、診断項目の左罫）、入力欄の識別に要る枠、面の上に置く `.review-status` と `.file-add button` の枠、孤児バッジの枠、フォーカスの輪。

新しいペインやパネルを足すときは、罫を足す前に隣接する面と色が切り替わるかを確認し、切り替わらない場合だけ最小限の境界を足す。

## ペイン配置

デスクトップ幅（761px 以上）ではファイル一覧・エディタ・プレビュー・コメント欄の順に横へ並べる。左右を入れ替えるとファイル一覧とコメント欄の位置だけが交換され、エディタとプレビューの順は変わらない。幅・左右・開閉・表示モードは `localStorage` の `eliss-web:layout` に保存する。760px 以下は 1 カラムで、下部タブ（ファイル／編集／プレビュー／コメント）で選んだ画面だけを出す。コメントは原稿の下 65% のボトムシートにする。幅の調整、開閉、左右の入れ替え、表示モード切替は出さず、その保存値も効かせない。診断パネルは編集とプレビューのタブで、診断があるときだけ出す。下部タブは `env(safe-area-inset-bottom)` の余白を持つ（`index.html` の `viewport-fit=cover`）。

760px 以下では文字サイズのトークンを上げる（caption 12px、small 14px、body 15px、editor 16px、title 18px）。入力欄は iOS の自動拡大を避けて `--font-editor`（16px）にし、押せる部品は 44px 以上にする。

## 部品カタログ

新しい画面で部品が要るときは、まずこの表のクラスで組む。表に無い見た目が要るときは、この文書へ先に足してから使う。

| 部品 | クラス | 決まり |
|---|---|---|
| 主ボタン | `.button` | アクセント塗り＋`--on-accent` の文字。ヘッダーの「PDFを保存」と、入力が空の間の「コメントを付ける」「返信」は塗らずに文字だけにし（返信は `--selected-bg` の上なので `--text`）、ホバーで塗る。リンクでもボタンでも同じ見た目にする。無効化は `aria-disabled="true"` |
| 副ボタン | `.button.theme-toggle` | 面と枠を持たず `--muted` の文字だけ。ホバーで `--accent` の枠と文字 |
| バッジ | `.review-badge` | 塗り＋太字＋`--radius`。状態ごとの色は下の状態色の表に従う |
| 分類タグ | `.review-tag`、`.review-tag-blocking` | 指摘種別は面 `--active-line`＋`--text`、ブロッカーは面 `--error-bg`＋`--accent` の太字。状態バッジの塗りとは区別する |
| 分類の指定と絞り込み | `.review-select`、`.review-check`、`.review-filters`、`.review-tags` | 選択欄は面 `--surface`＋`--border` の枠。種別は既定が未指定。「ブロッカーのみ」は `.button.review-filter` |
| 修正案 | `.review-suggestion`、`.button.review-accept` | 前は面 `--error-bg`＋打ち消し線＋「−」、後は面 `--selected-bg`＋「+」で、色以外でも区別する。「採用」は枠線＋アクセント文字のボタン（Primary 塗り重複を避ける）で、解決済みでは出さず、引用文を指せないときは `disabled` と理由を出す |
| パネル | `.review-panel`、`.diagnostics` | 罫で囲まず面色差で分ける（どちらも `--bg`）。診断は0件なら出さない。`8px 16px` の余白。見出しは `--font-small` で `--muted` |
| フォーム | `.file-add input`、`.review-add textarea`、`.review-reply textarea` | 面色＋`--border` の枠＋`--radius`。ラベルは太字で `--muted` |
| 選択欄 | `.entry-select` | コンパイル対象ファイルの切り替え。地と同じ `--bg`（見た目は面なし）に `--text` の文字だけで、幅は選択中の名前に合わせる。枠はホバー時だけ出す。選択肢の一覧はブラウザの部品を使い、全 `select` 共通で `option` / `optgroup` に面 `--surface`＋`--text` を指定する（指定しないとダークで白地に薄い文字になる） |
| エンジン表示 | `.engine-badge` | Typst / LaTeX (retex)。フォーマット識別アイコン（`currentColor`）＋ `--muted` の `--font-caption`。面は付けない |
| コンパイル状態 | `.status` の `.status-waiting`・`-running`・`-success`・`-error` | アイコン＋短い文言。実行中はアイコンを回転（`no-preference` のみ）、エラーは面 `--error-bg`＋`--accent` |
| 保存状態 | `.save-state` の `.save-saved`・`-saving`・`-failed` | ヘッダーに常設。アイコン＋短い文言で `--muted`、失敗は面 `--error-bg`＋`--accent`（`role="alert"`） |
| 未対応コメント数 | `.button.open-comments` | ヘッダーに常設する副ボタン。プロジェクト全体の未対応の件数。押すとレビューパネルを開いてフォーカスを移す |
| 対象の印 | `.file-tree .entry-mark` | コンパイル対象の行に `target` アイコン（`--accent`）を常時表示 |
| 素材の取り込み | `.file-add .file-import` | `image-plus` アイコンだけのボタン。操作名は `aria-label` と `title` |
| 画像プレビュー | `.image-preview` | 画像を開いている間、エディタの代わりに `--surface` の面へ画像と「ファイル名・サイズ」を出す |
| Markdown プレビュー | `.markdown-preview` | `.md` を開いている間のみ右ペインへ読み取り専用で出すサニタイズ済みプレビュー。紙面として `--surface` を `--preview-bg` の上に置く |
| 進捗の詳細 | `.status-detail` | 状態表示（`role="status"`）の隣に `--muted` で出す。更新が多いため読み上げの対象にしない（`aria-hidden`） |
| LaTeX の進捗ツリー | `.compile-progress`、`.progress-panel`、`.status-toggle` | 経過秒数と、起きた順の段階を縦に並べる。総数が分からないため割合と進捗バーは出さない。パッケージ取得は件数と合計サイズを示し、開くと名前とサイズの一覧（`<details>`）。PDF が無い間はプレビューの空き領域、PDF がある間はコンパイル状態を押して開くパネル（面 `--surface`＋`--border`）。パネルが自動で開くのはパッケージを取得する実行だけ。読み上げの対象にしない。手で開くときは瞬時、閉じるときと自動で開くときはフェード |
| 表示モード切替 | `.layout-switch` の `.button.layout-option` | ヘッダーの「エディタのみ／分割／PDFのみ」。副ボタンの見た目で、選択中は `aria-pressed="true"`（面 `--surface`＋`--accent` の下線） |
| 目的別モード切替 | `.layout-switch` の `.button.layout-option[data-purpose]` | ヘッダーの「執筆／添削／比較」。見た目は表示モード切替と同じで、アイコン＋名前。幅 1100px 以下では選択中のモードだけラベルを表示し、非選択モードはアイコンだけ |
| レビュー操作 | `.review-reply`、`.button.review-status`、`.button.review-filter` | 返信欄と解決／再オープンは選択中のスレッドだけに出す。解決／再オープンは選択中の面に載るため面 `--bg`＋`--border` の枠、「未対応のみ」は副ボタンの見た目で、絞り込み中は `aria-pressed="true"`（表示モード切替と同じ） |
| 選択範囲のコメント入力 | `.comment-trigger`、`.comment-composer` | 原稿の範囲を選ぶと上に入口の主ボタンを出し、押すとその場で入力を開く。面と枠は `.cm-tooltip` に従う。Escape か `x` で閉じる（IME 変換中の Escape は無視） |
| PDFの選択へのコメント入力 | `.pdf-comment`、`.comment-note` | PDF の選択の上（入らなければ下）に、原稿と同じ入口と入力を出す。面 `--surface`＋`--border`。原稿と一致しないときだけ、断りと対象の段落を入力欄の上に示す。対応する原稿が無ければ「エディタで選ぶ」を出す |
| 未対応の巡回 | `.review-nav` の `.icon-button` | レビューパネル見出しの「前の未対応へ／次の未対応へ」。原稿の出現順に一周し、未対応が無ければ `disabled` |
| アウトライン | `.outline`、`.outline-item` | ファイル一覧の下に置く。見出しの深さは字下げで示し、枠は付けない。見出しが無ければ出さない |
| 全ファイル検索 | `.search-panel`（`.search-file`、`.search-hit`） | ファイル一覧と入れ替えて出す。ヒットは行番号と抜粋で、一致は `--selection-bg` |
| コマンドパレット | `.command-palette`（`.command-input`、`.command-item`） | ネイティブの `dialog`。面 `--surface`＋`--border`、選択中の項目は `--selected-bg` |
| 設定モーダル | `.settings-dialog`（`.settings-section`、`.settings-row`、`.button.settings-option`） | ネイティブの `dialog`。歯車ボタン・コマンドパレット・`Ctrl+,` で開閉。見た目・書体／執筆・操作／レビュー・提出の 3 カテゴリ。組み込みプリセット 3 種（執筆フォーカス・添削/校正・大画面/プレゼン）と、`localStorage`（`eliss-web:setting-profiles`）保存・JSON 共有のカスタムプロファイル（`author` と `maxPages` は除外）を備える。説明文は置かず操作部品だけで示す |
| サイドバー | `.sidebar`（`.sidebar-tree`、`.sidebar-review`、`.collapsed`） | 面は `--bg`。上端の `.sidebar-head` に開閉と左右入れ替えを置く。左右入れ替えはサイドバーのホバーかフォーカス中だけ見せ、ホバーできない端末では常に見せる。畳むと開くボタンだけの帯が残る |
| アイコンボタン | `.icon-button` | 文字を持たない操作。`aria-label` と `title` で操作名を伝える。ホバーで面 `--surface`＋`--accent` |
| 下部タブ | `.tab-bar`、`.tab-button` | 760px 以下だけに出す。アイコン＋短い文言で、選択中は `aria-current="page"`（`--accent` の上線と文字） |
| PDFの操作バー | `.pdf-toolbar`（`.pdf-toolbar-group`、`.pdf-page-count`、`.pdf-zoom`） | 左にページ移動と `2 / 5`、右に縮小・倍率・拡大・幅に合わせる・ページ全体。面はプレビューの地と同じ。ボタンは `.icon-button`。選択中の合わせ方は `aria-pressed="true"`（面 `--surface`＋`--accent` の下線）、動かせない方向は `disabled`。狭いペインでは2段に折り返す |
| PDFのページ | `.pdf-scroll`、`.pdf-page` | 地 `--preview-bg` の上に、余白 16px、間隔 24px で縦に並べる。影と罫は付けない。文字の選択は、選んだ行をまとめた1つの輪郭を `--accent`（不透明度 0.3）で塗る |
| PDFのコメント箇所 | `.pdf-highlight` | 選択中のコメントの箇所を、行ごとに `--review-bg` と `--accent` の下線で示す。紙の色は3テーマとも白で、乗算で重ねて文字の濃さを保つ。出現とスクロールに動きは付けない |
| ファイル行の操作 | `.file-tree .file-action`、`.file-rename` | 名前の変更・削除・フォルダ配下への追加。行のホバーかフォーカス中だけ見せ、ホバーできない端末では常に見せる。名前の変更は行内の入力欄で、Enter で確定し Escape で取り消す |
| 折りたたみの印 | `.cm-foldGutter` | 行番号の列のホバー中だけ見せる。閉じた行の印と、ホバーできない端末では常に見せる |
| ペインの境界 | `.resize-handle` | 幅4px の `role="separator"`。普段は `--bg` で目立たせず、ホバー・フォーカス・ドラッグ中だけ `--accent`。カーソルは `col-resize`。ドラッグと左右キー／Home／End で大きさを変える |
| 一覧項目 | `.review-item`、`.file-tree li` | 左罫3pxで状態と選択を示す。選択中は面色も変える |
| 状態の静的再現 | `.state-hover`、`.state-active`、`.state-focus`、`.state-disabled` | 通常／ホバー／押下／フォーカス／無効を静止画でも再現するクラス。実セレクタ（`:hover`、`:active`、`:focus-visible`、`aria-disabled`）と同じ見た目を共有する |
| モーション確認枠 | `.motion-demo`、`.motion-demo-box` | ハーネス専用。色変化は常時、移動・透明度は `no-preference` のみ（上記モーション節） |

## 状態色

レビューコメントの状態表示はこの対応で統一する。

| 状態 | バッジ | 一覧項目 | エディタ内ハイライト |
|---|---|---|---|
| 未対応（open） | `--accent` 塗り＋`--on-accent` | 左罫 `--accent` | `--review-bg`＋`--accent` の下線 |
| 解決（resolved） | `--muted` 塗り＋`--on-accent` | 左罫 `--muted` | `--review-resolved-bg`＋`--muted` の下線 |
| 孤児（orphaned） | 面色＋`--accent` の文字と枠 | 左罫 `--accent` の破線 | なし |
| 選択中 | なし | 背景 `--selected-bg` | `--review-bg-selected` |

### 状態色の検証記録（2026-12-17、Unit 2）

選択中の一覧背景を診断用の `--error-bg` から専用トークン `--selected-bg` へ分離し、解決と孤児の一覧項目へ左罫の専用色を足したうえで、3テーマとも状態が判別できるかを色値から検証した。検証の方法はトークンの実値同士のコントラスト比（WCAG の相対輝度）と RGB 距離の計算値に、色以外の手がかり（バッジの文字、塗りと枠の有無、罫の線種）を組み合わせた手動確認である。実画面のスクリーンショットは取っていない。

判別の根拠はテーマ共通で次のとおり。

- 未対応と解決は、左罫とバッジが `--accent`（橙系）と `--muted`（灰系／紺では青灰系）で色相が分かれる。輝度のコントラスト比は 1.04〜1.30 と低いが、RGB 距離は 126〜172 と大きく、色相の違いで判別する組み合わせである。バッジの文字（未対応／解決）も併せて読める。
- 孤児は左罫が未対応と同じ `--accent` だが、線種が破線で異なる。バッジも塗りではなく面色＋枠線で、未対応の塗りバッジと形が違う。
- 選択中は背景 `--selected-bg` が面 `--surface` とコントラスト比でライト 1.45、ダーク 1.86、紺 2.30 あり、項目の面として識別できる。診断の面 `--error-bg` とも RGB 距離でライト 81、ダーク 57、紺 130 離れており、以前の流用時にあった「選択中なのかエラーなのか」の混同は起きない値にした。

テーマごとの実値は上の色トークン表のとおり。3テーマとも同じ根拠で判別できると判断した。色値の変更は `--selected-bg` の新設だけで、既存トークンの値は変えていない。

## アイコン

- アイコンは Lucide で統一する方針（Issue #58 のシナリオ「アイコンが統一される」）。
- 実体は `web/src/icons.tsx`。Lucide の SVG 要素を写した Solid 2 向けの部品 `<Icon name="…" />` で、外部依存はない。足すときは `lucide-static` の SVG から要素を写し、ライセンス表記を保つ。
- 大きさは文字サイズ（1em）、色は `currentColor` に従う。文字と並べるボタンでは間を 6px 空ける。
- アイコンは装飾扱い（`aria-hidden`）にする。操作名はボタンの文字か `aria-label` で伝える。

| 名前 | 使う場所 |
|---|---|
| `sun` / `moon` / `moon-star` | テーマ切り替え（現在のテーマ: ライト／ダーク／紺） |
| `download` | PDFを保存 |
| `file-plus` | ファイルの追加、フォルダ行からの追加 |
| `pencil` | ファイル名の変更 |
| `x` | ファイルの削除 |
| `chevron-down` / `chevron-right` | フォルダの開閉 |
| `message-square` | ヘッダーの未対応コメント数、下部タブの「コメント」 |
| `folder` / `pencil` / `eye` | 下部タブの「ファイル」／「編集」／「プレビュー」 |
| `message-square-plus` | コメントを付ける |
| `chevron-up` / `chevron-down` | 未対応コメントの前へ／次へ、PDFの前のページ／次のページ |
| `minus` / `plus` | PDFの縮小／拡大 |
| `move-horizontal` / `maximize` | PDFを幅に合わせる／ページ全体を表示する |
| `panel-left-close` / `panel-left-open` / `panel-right-close` / `panel-right-open` | サイドバーの開閉（置かれている側に合わせる） |
| `arrow-left-right` | サイドバーの左右入れ替え |
| `search` / `command` / `settings` | ヘッダーの全ファイル検索／コマンドパレット／設定 |
| `replace` | 検索結果のファイル別置換 |
| `file` | ファイルツリーの汎用ファイル（`.typ` / `.tex` / `.bib` / `.sty` / `.cls` 以外） |
| `typst` / `latex` | フォーマット識別アイコン（ファイルツリー、プロジェクト一覧・新規作成種別、`.engine-badge`）。単色 `currentColor` 塗り（`fill="currentColor"`、`aria-hidden="true"`、`focusable="false"`）でブランドカラーの直書きを禁止。Eliss ブランドロゴとは混同させない |

テーマ切り替えボタンは現在のテーマ名を表示し、切り替え先は `aria-label` で伝える。

### ブランドアイコン・ファビコン（案C: 二枚の共鳴）

Overleaf（緑）・Typst（青緑）・VS Code（青）と一目で識別できるよう、ブランドアイコン・ファビコン・OGP は赤基調の案C「二枚の共鳴（Source ↔ PDF）」を採用した。

- 構成: 角丸スクエアの背景（`#C92A1E`）、奥に斜め配置した暗赤の原稿カード（`#7A130D`）、手前に和紙白の PDF カード（`#FAF6EE`）を重ね、紙面上の赤い同期ハイライト 2 本バー（`#D93829`）＋墨インクの 1 本バー（`#221F1D`）で頭文字 `E` を形作る。
- 配信ファイル: `web/public/favicon.svg` を元データとし、ヘッダーロゴ（22px、`aria-hidden="true"`）も同じファイルを参照する。`favicon-16x16.png` は 1px 境界に揃えた高コントラスト版、`favicon-32x32.png` は SVG からのラスタライズ、`apple-touch-icon.png`（180×180）は iOS の角丸マスク向けに角丸なしのフルブリード背景、`og.png`（1200×630）は同アイコンと `#C92A1E` の見出しで構成する。
- テーマとの関係: UI 内の `--accent` や 3 テーマの `--bg` は変更せず、ブランドマークの赤で視認性と差別化を担う。
- 検討した他 3 案（不採用）: 案A「朱印の E（落款モチーフ）」は王道だが同期レビューの機能が伝わりにくい。案B「朱筆スラッシュ」は添削の躍動感があるが小サイズで斜線が煩雑になりやすい。案D「朱ペン鳥マスコット」は愛着はあるが静謐な執筆 UI と方向性が異なる。

### `lucide-solid` を使わない理由

`lucide-solid` 1.93.0 の peerDependencies は `solid-js ^1.4.7` で、この repo が固定している `solid-js` 2.0.5 は範囲外である（2026-12-17 に確認）。必要なアイコンは少ないため、SVG 要素を直接持つ。`lucide-solid` が Solid 2 に対応し、使うアイコンが増えた場合は置き換えを検討する。

## ハーネス（軽量デザインカタログ）

`web/harness.html` と `web/src/harness.tsx` はトークン一覧・全部品・状態マトリクス・モーション確認枠を1ページにまとめた撮影用カタログである。外部ライブラリ（Storybook 等）は入れない。部品は実物（`ReviewPanel`、`FileTree`、`DiagnosticsPanel`）をそのまま描画し、状態は上記の静的再現クラスで実セレクタと共有する。テーマは画面上の切り替えボタンか URL の `?theme=light|dark|navy` で切り替える。

起動は `web/` で開発サーバーをポート5199で起こし（例: `pnpm exec vp dev --port 5199 --host 127.0.0.1`）、`http://127.0.0.1:5199/harness.html?theme=light` を開く。3テーマ分の撮影は `web/` で `node capture-harness.mjs <prefix> light,dark,navy` を実行し、結果は `~/eliss-shots/<prefix>-<theme>.png` に出る（2倍解像度は `capture-harness-2x.mjs` で `<prefix>-<theme>-2x.png`）。撮影前に要素の重なりと表示崩れを目視確認し、結果を PR へ添付する。
