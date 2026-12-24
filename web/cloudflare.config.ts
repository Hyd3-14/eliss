import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "eliss-web",
    compatibilityDate: "2026-12-09",
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      // /tlnet/ は静的資産ではなく Worker から R2 の TeX Live スナップショットを返す。
      runWorkerFirst: ["/tlnet/*"],
    },
    env: {
      // 固定日付の TeX Live スナップショットを置くバケット。バケット名の正は
      // docs/operations/tlnet-mirror.md に記録する。
      TLNET_BUCKET: bindings.r2({ name: "eliss-tlnet" }),
      ASSETS: bindings.assets(),
    },
  },
});
