import {
  createComponent,
  createContext,
  createSignal,
  getOwner,
  useContext,
  type JSX,
} from "solid-js";
import { en } from "./en";
import { ja, type MessageKey, type Messages } from "./ja";

export type Locale = "ja" | "en";
export type { MessageKey, Messages };

export const LOCALES: readonly Locale[] = ["ja", "en"];
export const LOCALE_STORAGE_KEY = "eliss-web:locale";

export const LOCALE_LABEL: Record<Locale, string> = {
  ja: "日本語",
  en: "English",
};

export const dictionaries: Record<Locale, Messages> = { ja, en };

export function isLocale(value: unknown): value is Locale {
  return value === "ja" || value === "en";
}

/**
 * ブラウザ言語設定から初期表示言語を判定する。
 * 先頭が `ja`（例: `ja`, `ja-JP`）なら `ja`、それ以外は `en`。
 */
export function detectLocale(language?: string): Locale {
  const raw =
    language !== undefined
      ? language
      : typeof navigator !== "undefined"
        ? (navigator.language ?? "")
        : "";
  return raw.trim().toLowerCase().startsWith("ja") ? "ja" : "en";
}

export function loadLocale(storage: Storage, language?: string): Locale {
  try {
    const stored = storage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // 読み取れない場合はブラウザ言語の自動判定へ倒す
  }
  return detectLocale(language);
}

export function saveLocale(storage: Storage, locale: Locale): void {
  storage.setItem(LOCALE_STORAGE_KEY, locale);
}

export function applyLocale(locale: Locale, root: HTMLElement = document.documentElement): void {
  root.lang = locale;
}

export function formatMessage(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  );
}

export function translate(
  loc: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  return formatMessage(dictionaries[loc][key], params);
}

const [currentLocale, setCurrentLocale] = createSignal<Locale>("ja");
const LocaleContext = createContext<(() => Locale) | null>(null);

/** App 全体へリアクティブな言語シグナルを配布する（未ラップの単体テストは既定の ja へフォールバック） */
export function LocaleProvider(props: { value: () => Locale; children: JSX.Element }) {
  return createComponent(LocaleContext, {
    value: props.value,
    get children() {
      return props.children;
    },
  });
}

/** 現在の表示言語をリアクティブに返す */
export function locale(): Locale {
  if (!getOwner()) return currentLocale();
  return useContext(LocaleContext)?.() ?? currentLocale();
}

/** 表示言語を切り替える（App 外の単体テスト用） */
export function setLocale(next: Locale): void {
  setCurrentLocale(next);
}

/** 現在の表示言語でメッセージを引き、必要なら `{param}` を置換する */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(locale(), key, params);
}

/** ISO 8601 の日時を言語に応じた短い形式にする */
export function formatDateTime(iso: string, loc: Locale = locale()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(loc === "ja" ? "ja-JP" : "en-US", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
