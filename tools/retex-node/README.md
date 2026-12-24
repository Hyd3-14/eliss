# retex ホスト層の最小実装（Node）

Issue #77 の作業置き場。Node 上で、公式アーカイブ同梱の `retex.wasm` と `wasi.js` を使い、ローカルの tlnet フォルダから TeX Live パッケージを取得して、jlreq の最小文書を PDF にし、診断レコード（JSON）を標準出力へ出す。ブラウザ実行、OPFS、プリアンブルイメージは対象外（`docs/adr/0001-use-bundled-wasi-js.md`、`docs/adr/0003-defer-preamble-image.md`）。

`retex.wasm`（約21 MiB）と tlnet フォルダは巨大なバイナリのため git には入れない。検証用の一時配置は `~/agent-tmp/github.com/Hyd3-14/eliss/20261224-retex-77/` に置き、下の手順で再取得できる。

## 上流アーカイブ（固定する版とチェックサム）

- 版: retex `2.11.0`（`retex-wasm-2.11.0.tar.gz`、ライセンス CC0-1.0）
- リリース: https://gitlab.com/severin-lemaignan/retex/-/releases/2.11.0
- 直接取得先: https://gitlab.com/api/v4/projects/87761629/packages/generic/retex/2.11.0/retex-wasm-2.11.0.tar.gz
- アーカイブの SHA-256: `3b167981ea48a72546b249c2dc342da3a379ef7103208089fb0b842c4e7a8d7f`
- 同梱マニフェスト `retex-wasm.json`: ABI 版 `1`、診断レコードのスキーマ版 `2`、TeX Live 年 `2026`、`retex.wasm` は 22280530 bytes、SHA-256 `5905a868d90411526d381ef1c1975b53083bc1198942bd7010e9062bbf915255`、commit `afa7d413b4dfb41c4f2035ac07e68571781609ae`
- 取得後は同梱の `SHA256SUMS` でも照合する（`sha256sum -c SHA256SUMS`）

Node は 22 以上が要る（上流 README）。検証時の Node は `v26.13.1`。

## ローカルの tlnet フォルダ（最小構成）

2026-12-24 に CTAN ミラー（`https://mirror.ctan.org/systems/texlive/tlnet/`）の当時の tlnet から取得した。フォルダ名 `2026-12-24` は取得日を付けたローカルの名付けで、スクリプトはこの名前をそのまま `RETEX_REPOSITORY=/tlnet/2026-12-24` としてモジュールへ渡す。

置くものは、`tlpkg/texlive.tlpdb.xz`・`tlpkg/texlive.tlpdb.sha512`・`tlpkg/texlive.tlpdb.sha512.asc` と、次の 34 パッケージのアーカイブ（`archive/<package>.tar.xz`）。

```
atbegshi atveryend babel cm ctablestack etoolbox everyhook filehook firstaid
haranoaji hyphen-base iftex infwarerr jlreq knuth-lib kpathsea l3kernel latex
latex-fonts lm ltxcmds lua-ul lua-uni-algos lualibs luaotfload luatexbase
luatexja pdftex pdftexcmds sttools svn-prov tex-ini-files unicode-data xkeyval
```

34 件は、検証実行でモジュールが実際に取得したパッケージの一覧であり、この構成だけで jlreq 最小文書が通ることを再実行で確かめている（フォルダ全体は約 42 MiB）。

再取得の手順（例。`<tlnet>` は tlnet フォルダ、サブフォルダ名は取得日）:

```sh
mkdir -p <tlnet>/tlpkg <tlnet>/archive
for f in texlive.tlpdb.xz texlive.tlpdb.sha512 texlive.tlpdb.sha512.asc; do
  curl -fsSL -o <tlnet>/tlpkg/$f https://mirror.ctan.org/systems/texlive/tlnet/tlpkg/$f
done
for p in atbegshi atveryend babel cm ctablestack etoolbox everyhook filehook firstaid haranoaji hyphen-base iftex infwarerr jlreq knuth-lib kpathsea l3kernel latex latex-fonts lm ltxcmds lua-ul lua-uni-algos lualibs luaotfload luatexbase luatexja pdftex pdftexcmds sttools svn-prov tex-ini-files unicode-data xkeyval; do
  curl -fsSL -o <tlnet>/archive/$p.tar.xz https://mirror.ctan.org/systems/texlive/tlnet/archive/$p.tar.xz
done
```

## 使い方

```sh
node tools/retex-node/run.mjs \
  --wasm <extracted retex-wasm-2.11.0 の retex.wasm の path> \
  --tlnet <2026-12-24 フォルダの path> \
  --tex tools/retex-node/fixtures/jlreq-minimal.tex \
  --out <出力 PDF の path>
```

### ホスト側の引数

| 引数 | 意味 |
|---|---|
| `--wasm`（必須） | `retex.wasm` の path |
| `--tlnet`（必須） | tlnet フォルダの path。フォルダ名がそのまま `RETEX_REPOSITORY=/tlnet/<名前>` の `<名前>` になる |
| `--tex`（必須） | コンパイルする `.tex`。ファイル名がジョブ名になる |
| `--wasi` | `wasi.js` の path。省略時は `--wasm` と同じフォルダの `wasi.js` |
| `--out` | 出力 PDF の path。省略時はカレントディレクトリの `<ジョブ名>.pdf` |

終了コードは 0 のときだけ成功で、その条件は「モジュールの終了コードが 0」「`finished` レコードの `status` が `ok`」「PDF が生成され `%PDF-` で始まる」のすべてを満たすこと。診断レコードは標準出力へそのまま出し、要約の 1 行（終了コード、`finished` の status、PDF の bytes 数、tlnet から供給したファイル数、出力 path）だけ標準エラーへ書く。

### モジュールへ渡す引数と環境変数

引数: `retex --color=never --message-format=json <job>.tex`

| 環境変数 | 値 | 備考 |
|---|---|---|
| `HOME` | `/home` | 必須（ABI.md）。インメモリのファイルシステム側の値 |
| `RETEX_CACHE` | `/cache` | 必須（ABI.md）。再実行ごとの TeX ツリー置き場 |
| `RETEX_REPOSITORY` | `/tlnet/<--tlnet のフォルダ名>` | パッケージ取得元。スクリプトがローカルフォルダから同期的に供給する |
| `PATH` | `/usr/bin:/bin` | 一部のパッケージの Lua コードが読む。上流 Issue #99（PATH 未設定で lualibs が落ちる）の再発防止として明示する |

`retex.snapshot` には何もしない関数を渡し、プリアンブルイメージは無効にする（`docs/adr/0003-defer-preamble-image.md`）。ホストプロセスの環境変数はモジュールへ転送しない。

## 検証結果（2026-12-24、Node v26.13.1）

適合性テスト（公式アーカイブの `test/conformance.mjs`。ネットワークと TeX Live パッケージは不要）:

```sh
node <extracted retex-wasm-2.11.0>/test/conformance.mjs <extracted retex-wasm-2.11.0>/retex.wasm
# => 終了コード 0、"all checks passed"（demo / texcraft の全チェックが ok）
```

jlreq 最小文書（`fixtures/jlreq-minimal.tex`）の実行:

- 終了コード 0。最後の `finished` レコード: `{"type":"finished","status":"ok","output":"jlreq-minimal.pdf","pages":1,"bytes":55757,"passes":2,"errors":0,"warnings":0,"engine":"lualatex","version":2}`（`seconds` とログのフォルダ名は実行ごとに変わる）
- 生成した PDF は 1 ページ・A4。本文に「検証」「これは jlreq の検証です。…」と数式 `a2 + b2 = c2` が入り、文字として抽出できることを `pdftotext` で確認した
- tlnet から供給したファイルは 37 件。初回は lualatex 用の format 作成が入り、stderr に `retex: building the lualatex format for retex 2.11.0` と所要時間が出る
