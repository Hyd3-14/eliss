import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "eliss",
    compatibilityDate: "2026-12-09",
    entrypoint,
    domains: ["eliss.hyd314.com"],
    // domains 指定時は workersDev / previewUrls の既定が false になるため、
    // 旧 workers.dev の IndexedDB 作業コピー到達性と PR Preview URL を維持する。
    workersDev: true,
    previewUrls: true,
    assets: {
      notFoundHandling: "single-page-application",
      // /tlnet/* は R2 の TeX Live スナップショット、/api/* は Hono ベースの認証・GitHub 中継を Worker で処理する。
      runWorkerFirst: ["/tlnet/*", "/api/*"],
    },
    env: {
      // 固定日付の TeX Live スナップショットを置くバケット。バケット名の正は
      // docs/operations/tlnet-mirror.md に記録する。
      TLNET_BUCKET: bindings.r2({ name: "eliss-tlnet" }),
      ASSETS: bindings.assets(),
      GITHUB_APP_SLUG: bindings.text("eliss-editor"),
    },
  },
});
