# TeX Live スナップショットのミラー運用

固定日付の TeX Live スナップショットを R2 に置き、同一 origin の Worker から配信する運用手順です。設計判断は [ADR 0004](../adr/0004-same-origin-mirror-pinned-snapshot.md)、用語は [GLOSSARY.md](../../GLOSSARY.md) が正です。

## 固定する値

| 項目 | 値 |
| --- | --- |
| TeX Live スナップショットの日付 | `2026-12-24` |
| R2 バケット名 | `eliss-tlnet` |
| Worker 名 | `eliss-web`（`web/cloudflare.config.ts`） |
| 配信 URL | `/tlnet/2026-12-24/<path>` |
| R2 のキー | `2026-12-24/<path>` |
| バインディング名 | `TLNET_BUCKET` |

日付の根拠: 2026-12-24 に `tools/retex-node/README.md`（Issue #77）で検証した tlnet の取得日です。同じ日に CTAN ミラーから再取得した `tlpkg/texlive.tlpdb.sha512` のハッシュが #77 検証時のもの（`0ae4b592…`）と一致することを確認しています。つまり固定日付の内容は、取得時点の CTAN の tlnet そのものです。

含める内容は、`tlpkg/` の3ファイル（`texlive.tlpdb.xz`・`texlive.tlpdb.sha512`・`texlive.tlpdb.sha512.asc`）と、`scripts/tlnet-packages.txt` の34パッケージ分の `archive/<package>.tar.xz` です。合計は約 42 MiB（実測 42,944,985 bytes）で、R2 の無料枠（10 GB-month）に十分収まります。パッケージを増やすときは一覧ファイルに名前を足します（全パッケージ名は取得した `tlpkg/texlive.tlpdb.xz` から得られます。方法は一覧ファイルの先頭コメントを参照してください）。

日付は `web/worker/constants.ts` の `TLNET_SNAPSHOT_DATE` が配信を許可する唯一の値です。許可されていない日付へのアクセスは 404 になります。日付を切り替えるときは、Worker の定数・本書・`scripts/tlnet-mirror` の既定値を同じ値に更新し、下の手順で新しい TeX Live スナップショットを取り直してください（切り替えは版上げとして扱います）。

## 前提

- Cloudflare の操作は `wrangler` ではなく `cf` CLI に統一します。スクリプトは `web/node_modules/.bin/cf`（`web` のローカル依存）を優先して解決します。
- 初回のみ、`web` で `pnpm exec cf auth login` を実行してログインします。
- 取得には `curl` と `xz`、照合には `sha512sum` / `sha256sum` が必要です。

## 手順

作業はリポジトリのルートから行います。すべてのコマンドには `--dry-run` を付けられます。dry-run 時は書き込みを行わず、実行するコマンドだけを表示します。

### 1. TeX Live スナップショットを取得する

```sh
scripts/tlnet-mirror fetch --dry-run   # コマンドの確認だけならこちら
scripts/tlnet-mirror fetch
```

CTAN ミラー（`https://mirror.ctan.org/systems/texlive/tlnet/`）から `.tlnet-snapshot/2026-12-24/` へ取得します（取得先は `--dir` で変更できます）。取得後に次を検証します。

- 展開した `texlive.tlpdb` の SHA-512 が `tlpkg/texlive.tlpdb.sha512` と一致すること
- 全ファイルの SHA-512 を `SHA512SUMS` マニフェストに記録すること
- 合計サイズの表示（10 GiB を超えた場合は無料枠の警告を出すこと）

tlpdb 内の `containerchecksum` は `archive/*.tar.xz` の SHA-256 と一致しないため、パッケージの照合には使っていません（2026-12-24 の実データで確認済みです）。

### 2. R2 バケットを作成する

```sh
scripts/tlnet-mirror create-bucket --dry-run
scripts/tlnet-mirror create-bucket
```

`cf r2 buckets create --name eliss-tlnet` を実行します。`cf` の `--dry-run` では、送信される API リクエストの形だけを確認できます（認証なしで表示できます）。

### 3. R2 へ投入する

```sh
scripts/tlnet-mirror upload --dry-run
scripts/tlnet-mirror upload
```

`tlpkg/` と `archive/` の全37件を `2026-12-24/<path>` のキーで投入します（`cf r2 objects put <key> --bucket-name eliss-tlnet --file <path>`）。再実行した場合は同じ内容で上書きします。

注意: `cf r2 objects put` が使う API の1オブジェクト上限は 300 MB です。現在の一覧の最大パッケージはこの上限に触れませんが、上限を超えるパッケージを一覧に足す場合は、分割投入か S3 互換 API への切り替えが必要です。

### 4. Worker をデプロイする

```sh
cd web
pnpm exec cf build
pnpm exec cf deploy
```

デプロイはバケット作成と投入の後に行います。順序を逆にすると、`TLNET_BUCKET` バインディングが指すバケットが存在せず、`/tlnet/` へのアクセスが失敗します。

### 5. 疎通確認をする

```sh
scripts/tlnet-mirror verify --origin https://eliss-web.<account>.workers.dev
```

Worker の origin 経由で `tlpkg/texlive.tlpdb.xz` と先頭のパッケージを取得し、次を確認します。手作業で確認する場合は同じ内容を curl で行えます。

- 両方が 200 で返ること
- `Cache-Control` に `immutable` が含まれること
- 取得した内容の SHA-256 がローカルの TeX Live スナップショットと一致すること

最後に、Cloudflare ダッシュボードでバケット `eliss-tlnet` の使用量が無料枠（10 GB-month）に収まることを確認します（ローカル側の合計は手順1で表示されます）。

## 配信の形

- `GET` / `HEAD` のみ受け付け、他は 405 です。
- 固定日付の内容は不変なので、`Cache-Control: public, max-age=31536000, immutable` と `ETag` / `Content-Length` を返します。`If-None-Match` が一致した場合は 304 です。
- パストラバーサル（`..`、バックスラッシュ、エンコードされた区切りを含むセグメント、二重エンコード）は 400 で拒否し、R2 への問い合わせ前に弾きます。
- `/tlnet/` 以外のパスは既存の静的資産配信へ渡されます（SPA ルーティングは従来どおりです）。

配信停止フラグは別 Issue（#81）の範囲です。本書の手順では常時配信します。
