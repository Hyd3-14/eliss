import { createEffect, createSignal } from "solid-js";
import { applyLocale, loadLocale, saveLocale, setLocale, type Locale } from "../i18n";
import { DEFAULT_AUTHOR } from "../review";
import { applyEditorSettings, loadSettings, saveSettings, type Settings } from "../settings";
import { applyTheme, loadTheme, nextTheme, saveTheme, type Theme } from "../theme";

/** 表示言語・テーマ・エディタ設定。どれも localStorage に保存し、保存できなくても切り替えは止めない */
export function usePreferences() {
  // 表示言語の初期値は保存済みの選択、無ければブラウザ言語（#143）
  const initialLocale = loadLocale(localStorage);
  applyLocale(initialLocale);
  const [appLocale, setAppLocale] = createSignal<Locale>(initialLocale);
  const chooseLocale = (next: Locale) => {
    setAppLocale(next);
    setLocale(next);
    applyLocale(next);
    try {
      saveLocale(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };
  createEffect(
    () => appLocale(),
    (next) => {
      setLocale(next);
      applyLocale(next);
    },
  );

  // テーマの初期値は保存済みの選択、無ければ OS 設定（#50）
  const initialTheme = loadTheme(localStorage);
  applyTheme(initialTheme);
  const [theme, setTheme] = createSignal<Theme>(initialTheme);
  const chooseTheme = (next: Theme) => {
    setTheme(next);
    try {
      saveTheme(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };
  const toggleTheme = () => chooseTheme(nextTheme(theme()));
  // 切り替えの反映先は html の data-theme 属性だけ。色は CSS 変数が拾う
  createEffect(
    () => theme(),
    (next) => {
      applyTheme(next);
    },
  );

  const initialSettings = loadSettings(localStorage);
  applyEditorSettings(initialSettings);
  const [settings, setSettings] = createSignal<Settings>(initialSettings);
  const updateSettings = (patch: Partial<Settings>) =>
    setSettings((prev) => ({ ...prev, ...patch }));
  createEffect(
    () => settings(),
    (next) => {
      applyEditorSettings(next);
      try {
        saveSettings(localStorage, next);
      } catch {
        // 保存できなくても、画面の切り替え自体は止めない
      }
    },
  );
  const currentAuthor = () => settings().author.trim() || DEFAULT_AUTHOR;

  return {
    appLocale,
    chooseLocale,
    theme,
    chooseTheme,
    toggleTheme,
    settings,
    updateSettings,
    currentAuthor,
  };
}
