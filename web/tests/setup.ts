// happy-dom の既定 navigator.language は en-US だが、既存テストは日本語 UI を前提にしている。
// i18n 自身のテスト（i18n.test.ts）ではテストごとに navigator.language を差し替えて検証する。
if (typeof window !== "undefined") {
  Object.defineProperty(window.navigator, "language", {
    configurable: true,
    value: "ja-JP",
  });
}
