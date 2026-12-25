import { defineConfig } from "@playwright/test";

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DEV_PORT = 4174;
export const DEV_URL = `http://127.0.0.1:${DEV_PORT}`;

// 実ブラウザ e2e の設定。対象はビルド成果物を `vp preview` で配信したもの。
// コンパイラ WASM（約28MB）とフォントは実行時に jsDelivr から取得するため、
// 初回コンパイルの完了まで時間がかかる。timeout はその前提で長めに取る。
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: `pnpm build && pnpm preview --port ${PORT} --host 127.0.0.1 --strictPort`,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      // tex.spec.ts 用。画面を通さずに tex.ts を直接 import する
      command: `pnpm dev --port ${DEV_PORT} --host 127.0.0.1 --strictPort`,
      url: DEV_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
