import { describe, expect, it } from "vitest";
import { imageKey, matchingImage, runWithImage, type PreambleImage } from "../src/preamble-image";

// 空の WebAssembly モジュール（マジックナンバーと版だけ）
const EMPTY_WASM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
const MODULE = new WebAssembly.Module(EMPTY_WASM);
const ARGS = ["retex", "main.tex"];
const ENV = { HOME: "/home", PWD: "/work" };
const PATHS = ["main.tex", "refs.bib"];
const KEY = imageKey(ARGS, ENV, PATHS);
const IMAGE: PreambleImage = { module: MODULE, key: KEY, memory: new Uint8Array(), nextFd: 4 };

describe("プリアンブルイメージの照合", () => {
  it("モジュール・引数・環境・ファイル名が同じなら、並び順が違っても使う", () => {
    const key = imageKey(ARGS, { PWD: "/work", HOME: "/home" }, ["refs.bib", "main.tex"]);
    expect(matchingImage(IMAGE, MODULE, key)).toBe(IMAGE);
  });

  it.each([
    ["引数", imageKey(["retex", "other.tex"], ENV, PATHS)],
    ["引数の順序", imageKey(["main.tex", "retex"], ENV, PATHS)],
    ["環境", imageKey(ARGS, { ...ENV, PWD: "/" }, PATHS)],
    ["原稿のファイル名", imageKey(ARGS, ENV, [...PATHS, "opt.tex"])],
  ])("%sが違うイメージは使わない", (_name, key) => {
    expect(matchingImage(IMAGE, MODULE, key)).toBeUndefined();
  });

  it("別のモジュールで作ったイメージは使わない", () => {
    expect(matchingImage(IMAGE, new WebAssembly.Module(EMPTY_WASM), KEY)).toBeUndefined();
  });
});

describe("プリアンブルイメージからの実行", () => {
  /** 再開は resumes の順に、最初からの実行は 0 で終わるエンジン */
  async function runs(image: PreambleImage | undefined, resumes: (number | undefined)[]) {
    const log: string[] = [];
    const result = await runWithImage(image, async (from) => {
      const code = from ? resumes[Math.min(log.length, resumes.length - 1)] : 0;
      log.push(`${from ? "再開" : "最初から"}:${code}`);
      return { code };
    });
    return { log, code: result.code };
  }

  it("イメージが無ければ最初から実行する", async () => {
    expect(await runs(undefined, [])).toEqual({ log: ["最初から:0"], code: 0 });
  });

  it.each([0, 1])("終了コード %i は完了とし、やり直さない", async (code) => {
    expect(await runs(IMAGE, [code])).toEqual({ log: [`再開:${code}`], code });
  });

  it("76 は同じイメージからもう一度再開する", async () => {
    expect(await runs(IMAGE, [76, 76, 0])).toEqual({
      log: ["再開:76", "再開:76", "再開:0"],
      code: 0,
    });
  });

  it.each([
    ["75（プリアンブルの変更）", 75],
    ["101（内部エラー）", 101],
    ["例外での停止", undefined],
  ])("%s は最初から実行し直す", async (_name, code) => {
    expect(await runs(IMAGE, [code])).toEqual({ log: [`再開:${code}`, "最初から:0"], code: 0 });
  });

  it("76 の後の 75 でも最初から実行し直す", async () => {
    expect((await runs(IMAGE, [76, 75])).log).toEqual(["再開:76", "再開:75", "最初から:0"]);
  });

  it("76 が続いても、いつかは最初から実行して終わる", async () => {
    const { log, code } = await runs(IMAGE, [76]);
    expect(log.at(-1)).toBe("最初から:0");
    expect(code).toBe(0);
  });
});
