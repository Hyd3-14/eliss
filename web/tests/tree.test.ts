import { describe, expect, it } from "vitest";
import { buildTree, duplicatePath } from "../src/files";

describe("buildTree", () => {
  it("ルートだけのファイルでは main.typ を先頭にし、残りを名前順にする", () => {
    expect(buildTree(["b.typ", "main.typ", "a.typ"])).toEqual([
      { kind: "file", name: "main.typ", path: "main.typ" },
      { kind: "file", name: "a.typ", path: "a.typ" },
      { kind: "file", name: "b.typ", path: "b.typ" },
    ]);
  });

  it("chapters 配下のファイルとルートの main.typ で、フォルダを先・main.typ をルートのファイルの先頭にする", () => {
    expect(buildTree(["chapters/methods.typ", "main.typ", "chapters/intro.typ"])).toEqual([
      {
        kind: "folder",
        name: "chapters",
        path: "chapters",
        children: [
          { kind: "file", name: "intro.typ", path: "chapters/intro.typ" },
          { kind: "file", name: "methods.typ", path: "chapters/methods.typ" },
        ],
      },
      { kind: "file", name: "main.typ", path: "main.typ" },
    ]);
  });

  it("3階層のパスをネストさせる", () => {
    expect(buildTree(["a/b/c.typ"])).toEqual([
      {
        kind: "folder",
        name: "a",
        path: "a",
        children: [
          {
            kind: "folder",
            name: "b",
            path: "a/b",
            children: [{ kind: "file", name: "c.typ", path: "a/b/c.typ" }],
          },
        ],
      },
    ]);
  });

  it("ルートの main.tex は main.typ の次に並べる", () => {
    const names = buildTree(["a.tex", "main.tex", "main.typ"]).map((node) => node.name);
    expect(names).toEqual(["main.typ", "main.tex", "a.tex"]);
  });

  it("空配列では空の木になる", () => {
    expect(buildTree([])).toEqual([]);
  });

  it("extraFolders で配下ファイルがまだ無いフォルダも表示できる", () => {
    expect(buildTree(["main.typ"], ["chapters/drafts"])).toEqual([
      {
        kind: "folder",
        name: "chapters",
        path: "chapters",
        children: [{ kind: "folder", name: "drafts", path: "chapters/drafts", children: [] }],
      },
      { kind: "file", name: "main.typ", path: "main.typ" },
    ]);
  });
});

describe("duplicatePath", () => {
  it("拡張子を保ったまま衝突しない複製パスを返す", () => {
    expect(duplicatePath("chapters/intro.typ", ["chapters/intro.typ"])).toBe(
      "chapters/intro-copy.typ",
    );
    expect(
      duplicatePath("chapters/intro.typ", ["chapters/intro.typ", "chapters/intro-copy.typ"]),
    ).toBe("chapters/intro-copy-2.typ");
    expect(duplicatePath("README", ["README"])).toBe("README-copy");
  });
});
