# TeX Live スナップショットのミラー運用

固定日付の TeX Live スナップショットを R2 に置き、同一 origin の Worker から配信する運用手順です。設計判断は [ADR 0004](../adr/0004-same-origin-mirror-pinned-snapshot.md)、用語は [GLOSSARY.md](../../GLOSSARY.md) が正です。

## 固定する値

| 項目 | 値 |
| --- | --- |
| TeX Live スナップショットの日付 | `2026-12-24` |
| R2 バケット名 | `eliss-tlnet` |
| Worker 名 | `eliss`（`web/cloudflare.config.ts`） |
| 配信 URL | `/tlnet/2026-12-24/<path>` |
| R2 のキー | `2026-12-24/<path>` |
| バインディング名 | `TLNET_BUCKET` |
| 停止フラグのキー | `_control/disabled.json` |

日付の根拠: 2026-12-24 に `tools/retex-node/README.md`（Issue #77）で検証した tlnet の取得日です。同じ日に CTAN ミラーから再取得した `tlpkg/texlive.tlpdb.sha512` のハッシュが #77 検証時のもの（`0ae4b592…`）と一致することを確認しています。つまり固定日付の内容は取得時点の CTAN の tlnet そのものです。

含める内容は `tlpkg/` の3ファイル（`texlive.tlpdb.xz`・`texlive.tlpdb.sha512`・`texlive.tlpdb.sha512.asc`）と、`scripts/tlnet-packages.txt` の109パッケージ分の `archive/<package>.tar.xz` です。合計は約 49.6 MB（2026-12-30 に配信中のファイルを実測して 49,562,596 bytes）で、R2 の無料枠（10 GB-month）に十分収まります。パッケージを増やすときは一覧ファイルに名前を足します（全パッケージ名は取得した `tlpkg/texlive.tlpdb.xz` から得られます。方法は一覧ファイルの先頭コメントを参照してください）。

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

**注意**: `fetch` は実行時点の CTAN の tlnet を取得するので、固定日付 `2026-12-24` の内容とは一致しません。取得したまま `upload` すると、配信中の `tlpkg/` を上書きします。配信は `immutable` で1年キャッシュされるため、利用者ごとに新旧が混ざります。固定日付のままパッケージを足すときは `tlpkg/` を投入せず、配信中の `texlive.tlpdb` の `containerchecksum`（SHA-512）と一致する `archive/` だけを `cf r2 objects put` で投入してください。

CTAN ミラー（`https://mirror.ctan.org/systems/texlive/tlnet/`）から `.tlnet-snapshot/2026-12-24/` へ取得します（取得先は `--dir` で変更できます）。取得後に次を検証します。

- 展開した `texlive.tlpdb` の SHA-512 が `tlpkg/texlive.tlpdb.sha512` と一致すること
- 全ファイルの SHA-512 を `SHA512SUMS` マニフェストに記録すること
- 合計サイズの表示（10 GiB を超えた場合は無料枠の警告を出すこと）

tlpdb 内の `containerchecksum` は `archive/*.tar.xz` の SHA-512 です（SHA-256 とは一致しません）。`scripts/tlnet-mirror` はこの値との照合をまだ行いません。

### 2. R2 バケットを作成する

```sh
scripts/tlnet-mirror create-bucket --dry-run
scripts/tlnet-mirror create-bucket
```

`cf r2 buckets create --name eliss-tlnet` を実行します。`cf` の `--dry-run` では送信される API リクエストの形だけを確認できます（認証なしで表示できます）。

### 3. R2 へ投入する

```sh
scripts/tlnet-mirror upload --dry-run
scripts/tlnet-mirror upload
```

`tlpkg/` と `archive/` の全112件を `2026-12-24/<path>` のキーで投入します（`cf r2 objects put <key> --bucket-name eliss-tlnet --file <path>`）。再実行した場合は同じ内容で上書きします。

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
scripts/tlnet-mirror verify --origin https://eliss.hyd314.com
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

配信停止中は有効な `/tlnet/` への `GET` / `HEAD` が 503（`Cache-Control: no-store`）と理由を返します。エディタと Typst の表示・コンパイルは影響を受けません。

## 配信の停止と再開

停止フラグはバケットの `_control/disabled.json` です（[ADR 0006](../adr/0006-r2-control-object-kill-switch.md)）。反映は最大60秒遅れます。

```sh
scripts/tlnet-mirror status
scripts/tlnet-mirror disable --reason "理由" --dry-run
scripts/tlnet-mirror disable --reason "理由"
scripts/tlnet-mirror enable
```

`disable` と `enable` は書き込み後にフラグを読み直し、反映されていなければ失敗します。失敗した場合は、Cloudflare ダッシュボードでオブジェクト `_control/disabled.json` を直接作成（停止）または削除（再開）してください。

停止で止まるのは、配信による読み取り操作の増加です。保管量は減らないので、保管量が超過した場合はオブジェクトの削除が必要です。ブラウザにキャッシュ済みのファイルは停止後も使われます。

## 無料枠の定期チェック

`.github/workflows/r2-quota-guard.yml` が6時間ごとに `scripts/r2-quota-check` を実行します。R2 の使用量を GraphQL Analytics API で読み、次のいずれかが閾値（既定 80%）以上なら配信を停止し、所有者を担当にした Issue を起票します（同じ件名の Open Issue があればコメントします）。

| 項目 | 無料枠（月） | 集計 |
| --- | --- | --- |
| 保管量 | 10 GB-month | 全バケットの現在の合計 |
| Class A 操作 | 100万回 | 今月（UTC の1日から）のアカウント合計 |
| Class B 操作 | 1,000万回 | 同上 |

集計は請求の計算そのものではなく、早めに止める側の近似です。超過が続くまま手動で再開しても、次の実行でまた停止します。

### 有効にする（所有者の作業）

1. Cloudflare で API トークンを作成します。権限は Account の `Account Analytics: Read` と `Workers R2 Storage: Edit` です。
2. GitHub の environment `r2-quota-guard` を作り、deployment branch を `main` に限定して、environment secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録します。required reviewers を付けると定期実行が止まるので付けません。未登録の間、workflow は警告だけを出して監視しません。
3. Actions の `R2 Quota Guard` を `dry_run` を有効にして手動実行し、割合が表示されることを確認します。
4. `threshold` を `0` にして手動実行し、Issue の通知が届くことと `/tlnet/` が 503、`/` が表示されることを確認します。
5. `scripts/tlnet-mirror enable` で再開し、起票された Issue を閉じます。

実行に失敗した場合は GitHub Actions の失敗通知が届きます。public リポジトリでは、60日間活動がないと GitHub が定期実行を無効化するので、その場合は Actions 画面で有効に戻してください。

### 請求額アラートの併用

定期チェックが動かない場合に備え、Cloudflare ダッシュボードの **Manage Account** > **Billing** > **Billable Usage** > **Create budget alert** で、少額（例: 1 USD）の[予算アラート](https://developers.cloudflare.com/billing/manage/budget-alerts/)も設定します。アラートはメール通知だけで、利用は止まりません。届いたら `scripts/tlnet-mirror disable` を実行してください。
