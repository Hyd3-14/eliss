import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "eliss-web",
    compatibilityDate: "2026-12-09",
    assets: {
      notFoundHandling: "single-page-application",
    },
  },
});
