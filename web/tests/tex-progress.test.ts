import { describe, expect, it } from "vitest";
import { initialProgress, reduceProgress, type TexProgress } from "../src/tex-progress";
import type { WorkerReply } from "../src/tex-worker";

// レコードの形は retex 2.11.0 の実測（初回・再実行・イメージからの再開）を縮めたもの
const record = (value: Record<string, unknown>): WorkerReply => ({ kind: "record", record: value });
const typesetting = (value: Record<string, unknown> = {}) =>
  record({ type: "progress", pass: 1, pages: 0, file: null, note: null, ...value });
const download = (name: string | null, bytes: number, file = `${name}.sty`) =>
  record({ type: "package-download", package: name, bytes, file });
const image = (phase: "save" | "saved" | "restore"): WorkerReply => ({ kind: "image", phase });

const replay = (events: WorkerReply[], from: TexProgress = initialProgress(1000)) =>
  events.reduce(reduceProgress, from);
const kinds = (progress: TexProgress) =>
  progress.steps.map((step) => (step.pass ? `${step.kind} ${step.pass}` : step.kind));

const PREAMBLE = [typesetting({ file: "main.tex" }), image("save"), image("saved")];

describe("LaTeX の進捗の積み方", () => {
  it("初回は、起きた順に段階を積み、パッケージの件数と大きさを集める", () => {
    const preparing = replay([
      { kind: "engine" },
      download(null, 0, "texlive.tlpdb"),
      typesetting(),
      typesetting({ note: "building the lualatex format" }),
      download("tex-ini-files", 4628),
    ]);
    expect(kinds(preparing)).toEqual(["engine", "packages", "format"]);
    expect(preparing.fetching).toBe(true);

    const done = replay(
      [
        typesetting(),
        ...PREAMBLE,
        record({ type: "draft", pass: 1, pages: 3 }),
        record({ type: "pass", pass: 2, reason: ["main.aux"] }),
        typesetting({ pass: 2, pages: 2, note: "cross-references, PDF bookmarks" }),
      ],
      preparing,
    );
    expect(kinds(done)).toEqual([
      "engine",
      "packages",
      "format",
      "preamble",
      "imageSave",
      "typeset 1",
      "typeset 2",
    ]);
    expect(done.steps.at(-2)).toMatchObject({ pages: 3 });
    expect(done.steps.at(-1)).toMatchObject({ pages: 2, crossReference: true });
    expect(done.packages.map((p) => [p.name, p.bytes])).toEqual([
      ["texlive.tlpdb", 0],
      ["tex-ini-files", 4628],
    ]);
    expect(done.fetching).toBe(false);
  });

  it("キャッシュがある再実行は、パッケージと format の段階を出さない", () => {
    expect(kinds(replay([typesetting(), ...PREAMBLE]))).toEqual([
      "preamble",
      "imageSave",
      "typeset 1",
    ]);
  });

  it("イメージからの再開は復元と組版だけで、続きの再開は前の回を残す", () => {
    const progress = replay([
      image("restore"),
      typesetting({ file: "main.out" }),
      record({ type: "pass", pass: 2 }),
      image("restore"),
      typesetting({ pass: 2 }),
    ]);
    // retex は次の回の pass レコードを出してから終了するが、空の「2回目」は残さない
    expect(kinds(progress)).toEqual(["imageRestore", "typeset 1", "imageRestore", "typeset 2"]);
  });

  it("再開を諦めてやり直すときは、段階とパッケージを消して経過時間は引き継ぐ", () => {
    const resumed = replay([image("restore"), download("pgf", 10), typesetting()]);
    expect(reduceProgress(resumed, { kind: "restart" })).toEqual(initialProgress(1000));
  });

  it("進捗に関係しない通知では、同じ値を返す", () => {
    const progress = initialProgress(1000);
    expect(reduceProgress(progress, record({ type: "diagnostic" }))).toBe(progress);
    expect(reduceProgress(progress, { kind: "result" })).toBe(progress);
  });
});
