/**
 * 原稿のファイル群（仮想ファイル空間）と、その localStorage への保存。
 *
 * パスは原稿ルートからの相対パス（"main.typ"、"chapters/intro.typ"）で持ち、
 * Typst へ渡すときに先頭へ "/" を付ける。MAIN_FILE は必ずあり、
 * TEX_MAIN_FILE は LaTeX 原稿を作ったときだけある。
 */

export const MAIN_FILE = "main.typ";
export const TEX_MAIN_FILE = "main.tex";

/** コンパイルで最初に読むファイル（.typ か .tex）。どちらのコンパイラを使うかも拡張子で決まる */
export type Entry = string;

export type Engine = "typst" | "tex";

/** コンパイル対象にできないファイルでは undefined */
export function engineOf(path: string): Engine | undefined {
  if (path.endsWith(".typ")) return "typst";
  if (path.endsWith(".tex")) return "tex";
  return undefined;
}

export function mainFileOf(engine: Engine): string {
  return engine === "tex" ? TEX_MAIN_FILE : MAIN_FILE;
}

export const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** 画像の拡張子なら MIME 型。それ以外は undefined */
export function imageTypeOf(path: string): string | undefined {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(IMAGE_TYPES, extension) ? IMAGE_TYPES[extension] : undefined;
}

export const PDF_TYPE = "application/pdf";

/**
 * テキストとして扱えないファイル（画像と PDF）なら MIME 型。それ以外は undefined。
 * <img> に出せるかの判定には imageTypeOf を使う
 */
export function binaryTypeOf(path: string): string | undefined {
  return imageTypeOf(path) ?? (path.toLowerCase().endsWith(".pdf") ? PDF_TYPE : undefined);
}

/** バイナリは Files の中では data URL の文字列で持つ（保存形式を増やさないため） */
export function toDataUrl(type: string, bytes: Uint8Array): string {
  let binary = "";
  // 引数の数に上限があるため、分けて文字列にする
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

/** コンパイラへ渡すバイト列。バイナリの data URL は復号し、他は UTF-8 にする */
export function fileBytes(path: string, content: string): Uint8Array {
  const base64 = binaryTypeOf(path) && /^data:[^,]*;base64,/.exec(content);
  if (!base64) return new TextEncoder().encode(content);
  return Uint8Array.from(atob(content.slice(base64[0].length)), (c) => c.charCodeAt(0));
}

/** パス → ソース文字列（画像と PDF は data URL）。原稿の状態はこの1つの値に集める */
export type Files = Record<string, string>;

export interface Project {
  files: Files;
  /** エディタで開いているファイルのパス */
  active: string;
  /** 無ければ MAIN_FILE（LaTeX 対応より前の保存） */
  entry?: Entry;
}

export const STORAGE_KEY = "eliss-web:project";
/** v0（単一ファイル）の保存先。読み込み時に移行し、消さずに残す */
export const LEGACY_STORAGE_KEY = "eliss-web:main.typ";

/** 診断などのパス（"/main.typ" や "main.typ"）を、Files のキーの形にそろえる */
export function normalizePath(path: string): string {
  return path.trim().replace(/^(\.?\/)+/, "");
}

/** path の親ディレクトリ。直下なら "" */
export function dirOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), 0));
}

/**
 * dir を基準にした相対パスの "." と ".." を解決する。
 * 絶対パスと、原稿ルートより上へ出るパスは undefined
 */
export function resolvePath(dir: string, path: string): string | undefined {
  if (path.startsWith("/")) return undefined;
  const resolved: string[] = dir ? dir.split("/") : [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") resolved.push(segment);
    else if (resolved.pop() === undefined) return undefined;
  }
  return resolved.join("/");
}

/** dir から見た path の相対指定。dir の外は "../" でたどる */
export function relativePath(dir: string, path: string): string {
  const from = dir ? dir.split("/") : [];
  const to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/**
 * 追加するファイルのパスを検査する。問題があれば理由を返す。
 * ".." を許すと原稿ルートの外を指せてしまい、相対 import の解決と食い違うため拒否する
 */
export function validateNewPath(
  path: string,
  existing: readonly string[],
  existingFolders: readonly string[] = [],
): string | undefined {
  if (path === "") return "ファイル名を入力してください";
  if (path.includes("\\")) return "区切りには / を使ってください";
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return "空の区切りや . / .. は使えません";
  }
  if (existing.includes(path) || existingFolders.includes(path)) return `${path} はすでにあります`;
  const ancestor = existing.find((file) => path.startsWith(`${file}/`));
  if (ancestor !== undefined) return `${ancestor} はすでにあります`;
  return undefined;
}

/** 既存のパスと衝突しない複製先のパスを返す */
export function duplicatePath(path: string, existing: readonly string[]): string {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const file = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : "";
  let candidate = `${dir}${stem}-copy${ext}`;
  let index = 2;
  while (existing.includes(candidate)) {
    candidate = `${dir}${stem}-copy-${index}${ext}`;
    index++;
  }
  return candidate;
}

/** buildTree がパスから導くフォルダ階層の1ノード。フォルダは表示上の派生で、保存はしない */
export type TreeNode =
  | { kind: "folder"; name: string; path: string; children: TreeNode[] }
  | { kind: "file"; name: string; path: string };

/**
 * パス一覧からフォルダ階層の木を作る。中間要素をフォルダ、末尾をファイルにする。
 * extraFolders は空フォルダ作成直後など、配下ファイルがまだ無いフォルダの表示に使う。
 * 各階層ではフォルダを先に、次にファイルを並べ（名前の localeCompare 順）、
 * ルートのファイルだけは main.typ、main.tex を先頭にする。
 */
export function buildTree(
  paths: readonly string[],
  extraFolders: readonly string[] = [],
): TreeNode[] {
  const root: TreeNode[] = [];
  const ensureFolder = (segments: readonly string[]): TreeNode[] => {
    let level = root;
    let prefix = "";
    for (const segment of segments) {
      if (segment === "") continue;
      prefix = prefix === "" ? segment : `${prefix}/${segment}`;
      let folder = level.find(
        (node): node is Extract<TreeNode, { kind: "folder" }> =>
          node.kind === "folder" && node.path === prefix,
      );
      if (!folder) {
        folder = { kind: "folder", name: segment, path: prefix, children: [] };
        level.push(folder);
      }
      level = folder.children;
    }
    return level;
  };
  for (const folderPath of extraFolders) {
    ensureFolder(folderPath.split("/"));
  }
  for (const path of paths) {
    const segments = path.split("/");
    const level = ensureFolder(segments.slice(0, -1));
    const name = segments[segments.length - 1] ?? "";
    if (!level.some((node) => node.kind === "file" && node.path === path)) {
      level.push({ kind: "file", name, path });
    }
  }

  const sortLevel = (level: TreeNode[], isRoot: boolean): void => {
    level.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      if (isRoot && a.kind === "file" && b.kind === "file") {
        for (const entry of [MAIN_FILE, TEX_MAIN_FILE]) {
          if (a.path === entry) return -1;
          if (b.path === entry) return 1;
        }
      }
      return a.name.localeCompare(b.name);
    });
    for (const node of level) {
      if (node.kind === "folder") sortLevel(node.children, false);
    }
  };
  sortLevel(root, true);
  return root;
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
        const { entry } = parsed;
        const valid =
          typeof entry === "string" && engineOf(entry) && Object.hasOwn(parsed.files, entry);
        return { files: parsed.files, active, entry: valid ? entry : undefined };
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
