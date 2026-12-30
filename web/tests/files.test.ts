import { beforeEach, describe, expect, it } from "vitest";
import {
  LEGACY_STORAGE_KEY,
  loadProject,
  normalizePath,
  relativePath,
  resolvePath,
  saveProject,
  STORAGE_KEY,
  validateNewPath,
} from "../src/files";

describe("loadProject", () => {
  beforeEach(() => localStorage.clear());

  it("保存が無ければ既定の原稿を main.typ として開く", () => {
    expect(loadProject(localStorage, "default")).toEqual({
      files: { "main.typ": "default" },
      active: "main.typ",
    });
  });

  it("v0 の単一ファイルの原稿を main.typ へ移し、元の保存は消さない", () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, "= 旧原稿");
    const project = loadProject(localStorage, "default");
    expect(project).toEqual({ files: { "main.typ": "= 旧原稿" }, active: "main.typ" });
    saveProject(localStorage, project);
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBe("= 旧原稿");
    expect(loadProject(localStorage, "default")).toEqual(project);
  });

  it("新形式の保存があれば、v0 の保存より優先する", () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, "old");
    const project = { files: { "main.typ": "new", "ch/a.typ": "a" }, active: "ch/a.typ" };
    saveProject(localStorage, project);
    expect(loadProject(localStorage, "default")).toEqual(project);
  });

  it("壊れた保存や main.typ の無い保存は使わず、v0 の保存へ戻る", () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, "old");
    localStorage.setItem(STORAGE_KEY, "{not json");
    expect(loadProject(localStorage, "default").files).toEqual({ "main.typ": "old" });
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ files: { "a.typ": "a" }, active: "a.typ" }));
    expect(loadProject(localStorage, "default").files).toEqual({ "main.typ": "old" });
  });

  it("開いていたファイルが無くなっていれば main.typ を開く", () => {
    saveProject(localStorage, { files: { "main.typ": "m" }, active: "gone.typ" });
    expect(loadProject(localStorage, "default").active).toBe("main.typ");
  });

  it("LaTeX の原稿は LaTeX として開き、main.tex が無ければ Typst に戻す", () => {
    const files = { "main.typ": "m", "main.tex": "t" };
    saveProject(localStorage, { files, active: "main.tex", entry: "main.tex" });
    expect(loadProject(localStorage, "default").entry).toBe("main.tex");
    saveProject(localStorage, { files: { "main.typ": "m" }, active: "a.bib", entry: "main.tex" });
    expect(loadProject(localStorage, "default").entry).toBeUndefined();
  });
});

describe("validateNewPath", () => {
  it("サブディレクトリを含む相対パスは受け付ける", () => {
    expect(validateNewPath("chapters/intro.typ", ["main.typ"])).toBeUndefined();
  });

  it("空、重複、..、空の区切り、バックスラッシュは拒否する", () => {
    expect(validateNewPath("", [])).toBeDefined();
    expect(validateNewPath("main.typ", ["main.typ"])).toBeDefined();
    expect(validateNewPath("../x.typ", [])).toBeDefined();
    expect(validateNewPath("a//b.typ", [])).toBeDefined();
    expect(validateNewPath("a\\b.typ", [])).toBeDefined();
  });

  it("既存ファイルと既存フォルダの衝突を拒否し、既存フォルダ配下の作成は許可する", () => {
    expect(validateNewPath("chapter.typ", ["chapter.typ"], ["chapters"])).toBeDefined();
    expect(validateNewPath("chapter.typ/sub", ["chapter.typ"], ["chapters"])).toBeDefined();
    expect(validateNewPath("chapters", ["chapter.typ"], ["chapters"])).toBeDefined();
    expect(validateNewPath("chapters/intro.typ", ["chapter.typ"], ["chapters"])).toBeUndefined();
    expect(validateNewPath("chapters/drafts", ["chapter.typ"], ["chapters"])).toBeUndefined();
  });
});

describe("normalizePath", () => {
  it("診断の絶対パスや ./ 付きのパスを、Files のキーの形にそろえる", () => {
    expect(normalizePath("/main.typ")).toBe("main.typ");
    expect(normalizePath("./chapters/intro.typ")).toBe("chapters/intro.typ");
    expect(normalizePath("chapters/intro.typ")).toBe("chapters/intro.typ");
  });
});

describe("resolvePath / relativePath", () => {
  it("dir を基準に . と .. を解決し、ルートの外と絶対パスは undefined にする", () => {
    expect(resolvePath("a/b", "./c/d.tex")).toBe("a/b/c/d.tex");
    expect(resolvePath("a/b", "../x.tex")).toBe("a/x.tex");
    expect(resolvePath("", "x.tex")).toBe("x.tex");
    expect(resolvePath("a", "../../x.tex")).toBeUndefined();
    expect(resolvePath("a", "/cache/x.sty")).toBeUndefined();
  });

  it("dir から見た相対指定にする", () => {
    expect(relativePath("", "a/b.png")).toBe("a/b.png");
    expect(relativePath("thesis", "thesis/fig/x.pdf")).toBe("fig/x.pdf");
    expect(relativePath("thesis", "shared/x.tex")).toBe("../shared/x.tex");
    expect(relativePath("a/b", "a/b.tex")).toBe("../b.tex");
  });
});
