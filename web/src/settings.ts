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
export const SETTING_PROFILES_STORAGE_KEY = "eliss-web:setting-profiles";
export const SETTING_PROFILE_SCHEMA_VERSION = 1;
export const MAX_CUSTOM_PROFILES = 50;
export const MAX_PROFILE_NAME_LENGTH = 60;
export const MAX_PROFILE_IMPORT_BYTES = 256 * 1024;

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

export const MIN_FONT_SIZE = 11;
export const MAX_FONT_SIZE = 28;
export const DEFAULT_FONT_SIZE = 13;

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
  fontSize: DEFAULT_FONT_SIZE,
  lineHeight: 1.8,
  lineWidth: 48,
  tabWidth: 2,
  compileMode: "auto",
  author: DEFAULT_AUTHOR,
  maxPages: undefined,
  showInternalFiles: false,
};

export function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FONT_SIZE;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(value)));
}

export function stepFontSize(current: number, delta: number): number {
  return clampFontSize(current + delta);
}

export function fontSizePercent(fontSize: number): number {
  return Math.round((clampFontSize(fontSize) / DEFAULT_FONT_SIZE) * 100);
}

export function formatFontSizeLabel(fontSize: number): string {
  const clamped = clampFontSize(fontSize);
  return `${clamped}px (${fontSizePercent(clamped)}%)`;
}

export type BuiltinProfileId = "writing" | "proofreading" | "presentation";

export type ProfileSettings = Partial<Omit<Settings, "author" | "maxPages">>;

export interface BuiltinSettingProfile {
  readonly id: BuiltinProfileId;
  readonly builtin: true;
  readonly patch: Pick<Settings, "fontSize" | "lineHeight" | "lineWidth" | "editorFont">;
}

export interface CustomSettingProfile {
  readonly id: string;
  readonly name: string;
  readonly builtin: false;
  readonly settings: ProfileSettings;
}

export const BUILTIN_SETTING_PROFILES: readonly BuiltinSettingProfile[] = [
  {
    id: "writing",
    builtin: true,
    patch: {
      fontSize: 15,
      lineHeight: 1.8,
      lineWidth: 48,
      editorFont: "mincho",
    },
  },
  {
    id: "proofreading",
    builtin: true,
    patch: {
      fontSize: 14,
      lineHeight: 2.0,
      lineWidth: "none",
      editorFont: "mono",
    },
  },
  {
    id: "presentation",
    builtin: true,
    patch: {
      fontSize: 20,
      lineHeight: 1.8,
      lineWidth: "none",
      editorFont: "gothic",
    },
  },
];

export function matchesBuiltinProfile(settings: Settings, profile: BuiltinSettingProfile): boolean {
  return (
    settings.fontSize === profile.patch.fontSize &&
    settings.lineHeight === profile.patch.lineHeight &&
    settings.lineWidth === profile.patch.lineWidth &&
    settings.editorFont === profile.patch.editorFont
  );
}

export function applyBuiltinProfile(current: Settings, id: BuiltinProfileId): Settings {
  const profile = BUILTIN_SETTING_PROFILES.find((item) => item.id === id);
  if (!profile) return current;
  return normalizeSettings({ ...current, ...profile.patch });
}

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

function generateProfileId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `prof-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `prof-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeProfileName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PROFILE_NAME_LENGTH) return null;
  return trimmed;
}

export function pickProfileSettings(settings: Settings): Required<ProfileSettings> {
  return {
    editorFont: settings.editorFont,
    fontSize: normalizeFontSize(settings.fontSize),
    lineHeight: settings.lineHeight,
    lineWidth: settings.lineWidth,
    tabWidth: settings.tabWidth,
    compileMode: settings.compileMode,
    showInternalFiles: settings.showInternalFiles,
  };
}

function normalizeProfilePatch(raw: Record<string, unknown>): ProfileSettings {
  const patch: {
    editorFont?: EditorFont;
    fontSize?: number;
    lineHeight?: EditorLineHeight;
    lineWidth?: EditorLineWidth;
    tabWidth?: TabWidth;
    compileMode?: CompileMode;
    showInternalFiles?: boolean;
  } = {};
  if (Object.hasOwn(raw, "editorFont") && isEditorFont(raw.editorFont)) {
    patch.editorFont = raw.editorFont;
  }
  if (
    Object.hasOwn(raw, "fontSize") &&
    typeof raw.fontSize === "number" &&
    Number.isFinite(raw.fontSize)
  ) {
    patch.fontSize = normalizeFontSize(raw.fontSize);
  }
  if (Object.hasOwn(raw, "lineHeight") && isLineHeight(raw.lineHeight)) {
    patch.lineHeight = raw.lineHeight;
  }
  if (Object.hasOwn(raw, "lineWidth") && isLineWidth(raw.lineWidth)) {
    patch.lineWidth = raw.lineWidth;
  }
  if (Object.hasOwn(raw, "tabWidth") && isTabWidth(raw.tabWidth)) {
    patch.tabWidth = raw.tabWidth;
  }
  if (Object.hasOwn(raw, "compileMode") && isCompileMode(raw.compileMode)) {
    patch.compileMode = raw.compileMode;
  }
  if (Object.hasOwn(raw, "showInternalFiles") && typeof raw.showInternalFiles === "boolean") {
    patch.showInternalFiles = raw.showInternalFiles;
  }
  return patch;
}

function normalizeCustomProfile(raw: unknown): CustomSettingProfile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const name = normalizeProfileName(obj.name);
  if (!name) return null;
  if (!obj.settings || typeof obj.settings !== "object" || Array.isArray(obj.settings)) return null;
  const id =
    typeof obj.id === "string" && obj.id.trim().length > 0 && obj.id.trim().length <= 64
      ? obj.id.trim()
      : generateProfileId();
  return {
    id,
    name,
    builtin: false,
    settings: normalizeProfilePatch(obj.settings as Record<string, unknown>),
  };
}

export function createCustomProfile(
  name: string,
  settings: Settings,
  existingId?: string,
): CustomSettingProfile | null {
  const normalizedName = normalizeProfileName(name);
  if (!normalizedName) return null;
  return {
    id: existingId && existingId.trim().length > 0 ? existingId.trim() : generateProfileId(),
    name: normalizedName,
    builtin: false,
    settings: pickProfileSettings(normalizeSettings(settings)),
  };
}

export type UpsertProfileResult =
  | { readonly ok: true; readonly profiles: CustomSettingProfile[]; readonly updated: boolean }
  | { readonly ok: false; readonly error: "limit-exceeded" };

export function upsertCustomProfileResult(
  profiles: readonly CustomSettingProfile[],
  profile: CustomSettingProfile,
): UpsertProfileResult {
  const idIndex = profiles.findIndex((item) => item.id === profile.id);
  const nameIndex = profiles.findIndex((item) => item.name === profile.name);

  if (idIndex >= 0) {
    // id と別項目の name が同時に衝突する場合は、既存名側を取り除いて重複名を防ぐ
    const next: CustomSettingProfile[] = [];
    for (let i = 0; i < profiles.length; i++) {
      if (i === idIndex) {
        next.push({ ...profile, id: profiles[i]!.id });
      } else if (i === nameIndex) {
        continue;
      } else {
        next.push(profiles[i]!);
      }
    }
    return { ok: true, profiles: next, updated: true };
  }

  if (nameIndex >= 0) {
    return {
      ok: true,
      profiles: profiles.map((item, i) => (i === nameIndex ? { ...profile, id: item.id } : item)),
      updated: true,
    };
  }

  if (profiles.length >= MAX_CUSTOM_PROFILES) {
    return { ok: false, error: "limit-exceeded" };
  }
  return { ok: true, profiles: [...profiles, profile], updated: false };
}

export function upsertCustomProfile(
  profiles: readonly CustomSettingProfile[],
  profile: CustomSettingProfile,
): CustomSettingProfile[] {
  const res = upsertCustomProfileResult(profiles, profile);
  return res.ok ? res.profiles : [...profiles];
}

export function deleteCustomProfile(
  profiles: readonly CustomSettingProfile[],
  id: string,
): CustomSettingProfile[] {
  return profiles.filter((item) => item.id !== id);
}

export interface MergeProfilesResult {
  readonly profiles: CustomSettingProfile[];
  readonly appliedCount: number;
  readonly droppedCount: number;
}

export function mergeCustomProfilesResult(
  existing: readonly CustomSettingProfile[],
  incoming: readonly CustomSettingProfile[],
): MergeProfilesResult {
  let next = [...existing];
  let appliedCount = 0;
  let droppedCount = 0;
  for (const profile of incoming) {
    const res = upsertCustomProfileResult(next, profile);
    if (res.ok) {
      next = res.profiles;
      appliedCount++;
    } else {
      droppedCount++;
    }
  }
  return { profiles: next, appliedCount, droppedCount };
}

export function mergeCustomProfiles(
  existing: readonly CustomSettingProfile[],
  incoming: readonly CustomSettingProfile[],
): CustomSettingProfile[] {
  return mergeCustomProfilesResult(existing, incoming).profiles;
}

export function loadCustomProfiles(storage: Storage): CustomSettingProfile[] {
  try {
    const raw = storage.getItem(SETTING_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: CustomSettingProfile[] = [];
    for (const item of parsed) {
      const normalized = normalizeCustomProfile(item);
      if (normalized) result.push(normalized);
      if (result.length >= MAX_CUSTOM_PROFILES) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function trySaveCustomProfiles(
  storage: Storage,
  profiles: readonly CustomSettingProfile[],
):
  | { readonly ok: true }
  | { readonly ok: false; readonly error: "limit-exceeded" | "storage-failed" } {
  if (profiles.length > MAX_CUSTOM_PROFILES) {
    return { ok: false, error: "limit-exceeded" };
  }
  try {
    const serialized = profiles.map((item) => ({
      id: item.id,
      name: item.name,
      settings: normalizeProfilePatch(item.settings as Record<string, unknown>),
    }));
    storage.setItem(SETTING_PROFILES_STORAGE_KEY, JSON.stringify(serialized));
    return { ok: true };
  } catch {
    return { ok: false, error: "storage-failed" };
  }
}

export function saveCustomProfiles(
  storage: Storage,
  profiles: readonly CustomSettingProfile[],
): void {
  trySaveCustomProfiles(storage, profiles);
}

export function exportProfilesJson(profiles: readonly CustomSettingProfile[]): string {
  return JSON.stringify(
    {
      format: "eliss-setting-profiles",
      version: SETTING_PROFILE_SCHEMA_VERSION,
      profiles: profiles.map((item) => ({
        id: item.id,
        name: item.name,
        settings: normalizeProfilePatch(item.settings as Record<string, unknown>),
      })),
    },
    null,
    2,
  );
}

export type ProfileImportError =
  | "invalid-json"
  | "invalid-format"
  | "unsupported-version"
  | "invalid-profile"
  | "empty";

export type ProfileImportResult =
  | { readonly ok: true; readonly profiles: CustomSettingProfile[] }
  | { readonly ok: false; readonly error: ProfileImportError };

export function parseProfilesJson(json: string): ProfileImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: "invalid-json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "invalid-format" };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== "eliss-setting-profiles") {
    return { ok: false, error: "invalid-format" };
  }
  if (obj.version !== SETTING_PROFILE_SCHEMA_VERSION) {
    return { ok: false, error: "unsupported-version" };
  }
  if (!Array.isArray(obj.profiles)) {
    return { ok: false, error: "invalid-format" };
  }
  if (obj.profiles.length === 0) {
    return { ok: false, error: "empty" };
  }
  if (obj.profiles.length > MAX_CUSTOM_PROFILES) {
    return { ok: false, error: "invalid-format" };
  }
  const profiles: CustomSettingProfile[] = [];
  for (const item of obj.profiles) {
    const normalized = normalizeCustomProfile(item);
    if (!normalized) return { ok: false, error: "invalid-profile" };
    profiles.push(normalized);
  }
  return { ok: true, profiles };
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
