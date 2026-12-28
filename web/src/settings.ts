/**
 * エディタ・執筆・レビューの設定モデルと永続化。
 *
 * テーマは theme.ts（eliss-web:theme）を正本とし、ここではそれ以外の設定を
 * eliss-web:settings に保存する。ページ上限は既存の eliss-web:max-pages とも双方向で同期する。
 */

import { DEFAULT_AUTHOR } from "./review";

export type EditorFont = "mono" | "mincho" | "gothic";
export type EditorLineHeight = 1.6 | 1.8 | 2.0;
export type EditorLineWidth = 40 | 48 | "none";
export type TabWidth = 2 | 4;
export type CompileMode = "auto" | "manual";

export const SETTINGS_STORAGE_KEY = "eliss-web:settings";
export const MAX_PAGES_STORAGE_KEY = "eliss-web:max-pages";

export const EDITOR_FONT_OPTIONS: readonly { value: EditorFont; label: string }[] = [
  { value: "mono", label: "等幅" },
  { value: "mincho", label: "明朝" },
  { value: "gothic", label: "ゴシック" },
];

export const LINE_HEIGHT_OPTIONS: readonly EditorLineHeight[] = [1.6, 1.8, 2.0];

export const LINE_WIDTH_OPTIONS: readonly { value: EditorLineWidth; label: string }[] = [
  { value: 40, label: "40" },
  { value: 48, label: "48" },
  { value: "none", label: "無制限" },
];

export const TAB_WIDTH_OPTIONS: readonly TabWidth[] = [2, 4];

export const COMPILE_MODE_OPTIONS: readonly { value: CompileMode; label: string }[] = [
  { value: "auto", label: "リアルタイム" },
  { value: "manual", label: "手動" },
];

export const MIN_FONT_SIZE = 13;
export const MAX_FONT_SIZE = 18;

export interface Settings {
  editorFont: EditorFont;
  fontSize: number;
  lineHeight: EditorLineHeight;
  lineWidth: EditorLineWidth;
  tabWidth: TabWidth;
  compileMode: CompileMode;
  author: string;
  maxPages: number | undefined;
  showInternalFiles: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  editorFont: "mono",
  fontSize: MIN_FONT_SIZE,
  lineHeight: 1.8,
  lineWidth: 48,
  tabWidth: 2,
  compileMode: "auto",
  author: DEFAULT_AUTHOR,
  maxPages: undefined,
  showInternalFiles: false,
};

function isEditorFont(value: unknown): value is EditorFont {
  return value === "mono" || value === "mincho" || value === "gothic";
}

function isLineHeight(value: unknown): value is EditorLineHeight {
  return value === 1.6 || value === 1.8 || value === 2.0;
}

function isLineWidth(value: unknown): value is EditorLineWidth {
  return value === 40 || value === 48 || value === "none";
}

function isTabWidth(value: unknown): value is TabWidth {
  return value === 2 || value === 4;
}

function isCompileMode(value: unknown): value is CompileMode {
  return value === "auto" || value === "manual";
}

function normalizeFontSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS.fontSize;
  const rounded = Math.round(value);
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, rounded));
}

function normalizeAuthor(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_AUTHOR;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_AUTHOR;
}

export function normalizeMaxPages(value: unknown): number | undefined {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof num === "number" && Number.isInteger(num) && num > 0) return num;
  return undefined;
}

export function normalizeSettings(raw: unknown, fallbackMaxPages?: number): Settings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    editorFont: isEditorFont(obj.editorFont) ? obj.editorFont : DEFAULT_SETTINGS.editorFont,
    fontSize: normalizeFontSize(obj.fontSize),
    lineHeight: isLineHeight(obj.lineHeight) ? obj.lineHeight : DEFAULT_SETTINGS.lineHeight,
    lineWidth: isLineWidth(obj.lineWidth) ? obj.lineWidth : DEFAULT_SETTINGS.lineWidth,
    tabWidth: isTabWidth(obj.tabWidth) ? obj.tabWidth : DEFAULT_SETTINGS.tabWidth,
    compileMode: isCompileMode(obj.compileMode) ? obj.compileMode : DEFAULT_SETTINGS.compileMode,
    author: normalizeAuthor(obj.author),
    maxPages:
      "maxPages" in obj ? normalizeMaxPages(obj.maxPages) : normalizeMaxPages(fallbackMaxPages),
    showInternalFiles:
      typeof obj.showInternalFiles === "boolean"
        ? obj.showInternalFiles
        : DEFAULT_SETTINGS.showInternalFiles,
  };
}

export function loadSettings(storage: Storage): Settings {
  let raw: unknown = undefined;
  let legacyMaxPages: number | undefined = undefined;
  try {
    const stored = storage.getItem(SETTINGS_STORAGE_KEY);
    if (stored) raw = JSON.parse(stored);
  } catch {
    raw = undefined;
  }
  try {
    legacyMaxPages = normalizeMaxPages(storage.getItem(MAX_PAGES_STORAGE_KEY));
  } catch {
    legacyMaxPages = undefined;
  }
  const normalized = normalizeSettings(raw, legacyMaxPages);
  // 既存の eliss-web:max-pages のみが更新されていた場合はそちらを優先する
  if (raw && typeof raw === "object" && !("maxPages" in raw) && legacyMaxPages !== undefined) {
    return { ...normalized, maxPages: legacyMaxPages };
  }
  return normalized;
}

export function saveSettings(storage: Storage, settings: Settings): void {
  const normalized = normalizeSettings(settings);
  storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  storage.setItem(MAX_PAGES_STORAGE_KEY, String(normalized.maxPages ?? ""));
}

const FONT_VAR: Record<EditorFont, string> = {
  mono: "var(--font-editor-mono)",
  mincho: "var(--font-editor-mincho)",
  gothic: "var(--font-editor-gothic)",
};

/** エディタ表示設定を html の CSS カスタムプロパティへ反映する */
export function applyEditorSettings(
  settings: Settings,
  root: HTMLElement = document.documentElement,
): void {
  root.style.setProperty("--editor-font-family", FONT_VAR[settings.editorFont]);
  // 既定（13px）のときはインライン指定を外し、狭い画面の 16px トークンを活かす
  if (settings.fontSize === DEFAULT_SETTINGS.fontSize) {
    root.style.removeProperty("--editor-font-size");
  } else {
    root.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
  }
  root.style.setProperty("--editor-line-height", String(settings.lineHeight));
  root.style.setProperty(
    "--editor-line-width",
    settings.lineWidth === "none" ? "100cqi" : `${settings.lineWidth}em`,
  );
}
