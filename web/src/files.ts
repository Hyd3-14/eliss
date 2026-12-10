/**
 * 原稿のファイル群（仮想ファイル空間）と、その localStorage への保存。
 *
 * パスは原稿ルートからの相対パス（"main.typ"、"chapters/intro.typ"）で持ち、
 * コンパイラへ渡すときに先頭へ "/" を付ける。エントリは常に MAIN_FILE。
 */

export const MAIN_FILE = "main.typ";

/** パス → ソース文字列。原稿の状態はこの1つの値に集める */
export type Files = Record<string, string>;

export interface Project {
  files: Files;
  /** エディタで開いているファイルのパス */
  active: string;
}

export const STORAGE_KEY = "eliss-web:project";
/** v0（単一ファイル）の保存先。読み込み時に移行し、消さずに残す */
export const LEGACY_STORAGE_KEY = "eliss-web:main.typ";

/** 診断などのパス（"/main.typ" や "main.typ"）を、Files のキーの形にそろえる */
export function normalizePath(path: string): string {
  return path.trim().replace(/^(\.?\/)+/, "");
}

/**
 * 追加するファイルのパスを検査する。問題があれば理由を返す。
 * ".." を許すと原稿ルートの外を指せてしまい、相対 import の解決と食い違うため拒否する
 */
export function validateNewPath(path: string, existing: readonly string[]): string | undefined {
  if (path === "") return "ファイル名を入力してください";
  if (path.includes("\\")) return "区切りには / を使ってください";
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return "空の区切りや . / .. は使えません";
  }
  if (existing.includes(path)) return `${path} はすでにあります`;
  return undefined;
}

function isProject(value: unknown): value is Project {
  if (typeof value !== "object" || value === null) return false;
  const { files, active } = value as Partial<Project>;
  if (typeof files !== "object" || files === null) return false;
  if (!Object.values(files).every((s) => typeof s === "string")) return false;
  return typeof files[MAIN_FILE] === "string" && typeof active === "string";
}

/**
 * 保存済みの原稿を読む。新形式が無ければ v0 の単一ファイルを main.typ として移し、
 * どちらも無ければ既定の原稿を使う。
 */
export function loadProject(storage: Storage, defaultMain: string): Project {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isProject(parsed)) {
        const active = Object.hasOwn(parsed.files, parsed.active) ? parsed.active : MAIN_FILE;
        return { files: parsed.files, active };
      }
    } catch {
      // 壊れた保存は下の移行・既定へ落とす
    }
  }
  const legacy = storage.getItem(LEGACY_STORAGE_KEY);
  return { files: { [MAIN_FILE]: legacy ?? defaultMain }, active: MAIN_FILE };
}

export function saveProject(storage: Storage, project: Project): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(project));
}
