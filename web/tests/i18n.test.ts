import { describe, expect, it } from "vitest";
import {
  applyLocale,
  detectLocale,
  dictionaries,
  formatMessage,
  loadLocale,
  LOCALE_STORAGE_KEY,
  saveLocale,
  translate,
} from "../src/i18n";

describe("日英 i18n（#143）", () => {
  it("初回アクセス時にブラウザ言語から en または ja が自動選択される", () => {
    localStorage.clear();
    expect(detectLocale("en-US")).toBe("en");
    expect(detectLocale("en")).toBe("en");
    expect(detectLocale("fr-FR")).toBe("en");
    expect(detectLocale("")).toBe("en");
    expect(detectLocale("ja-JP")).toBe("ja");
    expect(detectLocale("ja")).toBe("ja");
    expect(detectLocale("JA-jp")).toBe("ja");

    expect(loadLocale(localStorage, "en-US")).toBe("en");
    expect(loadLocale(localStorage, "ja-JP")).toBe("ja");

    const root = document.createElement("html");
    applyLocale("en", root);
    expect(root.lang).toBe("en");
    applyLocale("ja", root);
    expect(root.lang).toBe("ja");
  });

  it("localStorage に保存された言語がブラウザ言語より優先され、壊れた値には自動判定へ戻る", () => {
    localStorage.clear();
    saveLocale(localStorage, "en");
    expect(loadLocale(localStorage, "ja-JP")).toBe("en");

    saveLocale(localStorage, "ja");
    expect(loadLocale(localStorage, "en-US")).toBe("ja");

    localStorage.setItem(LOCALE_STORAGE_KEY, "invalid-locale");
    expect(loadLocale(localStorage, "en-US")).toBe("en");
    expect(loadLocale(localStorage, "ja-JP")).toBe("ja");
  });

  it("日英辞書のキー欠落が型または単体テストで検出される", () => {
    const jaKeys = Object.keys(dictionaries.ja).sort();
    const enKeys = Object.keys(dictionaries.en).sort();
    expect(enKeys).toEqual(jaKeys);

    for (const [key, value] of Object.entries(dictionaries.ja)) {
      expect(value.trim(), `ja.${key} is empty`).not.toBe("");
    }
    for (const [key, value] of Object.entries(dictionaries.en)) {
      expect(value.trim(), `en.${key} is empty`).not.toBe("");
    }
  });

  it("ユーザー向け日本語文言に禁止語が残らない", () => {
    const offenders = Object.entries(dictionaries.ja)
      .filter(([, value]) => value.includes("正本"))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  it("テンプレート補間が正しく置換される", () => {
    expect(formatMessage("未対応 {count}件", { count: 3 })).toBe("未対応 3件");
    expect(translate("en", "header.openComments", { count: 2 })).toBe("2 open");
    expect(translate("ja", "header.openComments", { count: 2 })).toBe("未対応 2件");
    expect(formatMessage("no params {missing}", {})).toBe("no params {missing}");
  });
});
