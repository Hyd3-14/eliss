// 配信を許可する TeX Live スナップショットの固定値。
// エントリポイント（index.ts）からは再エクスポートしない。
// Worker の名前付きエクスポートは全てエントリとして検証されるため、
// 文字列の定数はこの別モジュールに置く。

// 参照を許可する TeX Live スナップショットの日付。切り替えは版上げとして明示的に行い、
// ここを更新するときは docs/operations/tlnet-mirror.md の固定日付も同じ値に更新する。
export const TLNET_SNAPSHOT_DATE = "2026-12-24";

// ミラーの URL 前置。/tlnet/<日付>/<path> の形で配信する。
export const TLNET_PATH_PREFIX = "/tlnet/";
