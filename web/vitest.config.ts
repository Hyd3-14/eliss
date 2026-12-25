import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// マウントスモーク専用の設定。本番ビルド（vite.config.ts）とは分け、
// Cloudflare プラグインを読み込まずに Solid の描画だけを検証する
export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/setup.ts"],
  },
});
