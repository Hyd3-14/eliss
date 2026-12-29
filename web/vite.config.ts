import { cloudflare } from "@cloudflare/vite-plugin";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite-plus";
import { retexAssets } from "./scripts/retex-assets.mjs";

export default defineConfig({
  plugins: [retexAssets(), solid(), cloudflare()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "codemirror",
              test: /[\\/]node_modules[\\/](?:@codemirror|@lezer|codemirror)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
