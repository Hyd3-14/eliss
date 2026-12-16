/**
 * テーマ（ライト／ダーク）の選択と適用。
 *
 * 実際の色の切り替え点は html 要素の data-theme 属性1か所に集約する。
 * 色は styles.css の CSS 変数を参照する側がすべて拾うので、
 * テーマ変更のたびに各部品へ個別のスタイルを流す必要はない。
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "eliss-web:theme";

function isTheme(value: string | null): value is Theme {
  return value === "light" || value === "dark";
}

/** 保存済みの選択があればそれを、無ければ OS 設定（prefers-color-scheme）を初期値にする */
export function resolveTheme(stored: string | null, prefersDark: boolean): Theme {
  if (isTheme(stored)) return stored;
  return prefersDark ? "dark" : "light";
}

/** localStorage と OS 設定から初期テーマを読む */
export function loadTheme(storage: Storage): Theme {
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  return resolveTheme(storage.getItem(THEME_STORAGE_KEY), prefersDark);
}

export function saveTheme(storage: Storage, theme: Theme): void {
  storage.setItem(THEME_STORAGE_KEY, theme);
}

/** 切り替え先は html 要素の data-theme 属性だけに書く */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
}
