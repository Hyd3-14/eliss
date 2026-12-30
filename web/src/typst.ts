import {
  CompileFormatEnum,
  createTypstCompiler,
  type TypstCompiler,
} from "@myriaddreamin/typst.ts/compiler";
import { loadFonts } from "@myriaddreamin/typst.ts/options.init";
import { binaryTypeOf, fileBytes, MAIN_FILE, normalizePath, type Files } from "./files";

/**
 * ブラウザ内で Typst をコンパイルする層。
 *
 * コンパイラの WASM は Workers の静的アセット容量に収まらないため、
 * 版を固定して jsDelivr CDN から読み込む。フォントも同様に CDN から取る。
 * - 標準フォント（Libertinus Serif、New Computer Modern、DejaVu Sans Mono）は
 *   typst 本家の typst-assets（v0.13.1）から loadFonts の assets: ["text"] で取得する
 * - 日本語フォントは Noto Fonts 公式の noto-cjk（SubsetOTF/JP、SIL OFL 1.1）から
 *   Noto Serif JP / Noto Sans JP の Regular と Bold を取得する
 */

const COMPILER_WASM_URL =
  "https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-web-compiler@0.7.0/pkg/typst_ts_web_compiler_bg.wasm";

const JAPANESE_FONT_URLS = [
  "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/JP/NotoSerifJP-Regular.otf",
  "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/JP/NotoSerifJP-Bold.otf",
  "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/JP/NotoSansJP-Regular.otf",
  "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/JP/NotoSansJP-Bold.otf",
];

export interface Diagnostic {
  severity: string;
  path: string;
  /** 1 始まりの行番号。位置が無い診断では undefined */
  line?: number;
  /** 1 始まりの列番号 */
  column?: number;
  endLine?: number;
  endColumn?: number;
  message: string;
}

export interface CompileOutcome {
  pdf?: Uint8Array;
  diagnostics: Diagnostic[];
  hasError: boolean;
}

/** "0:4-0:9"（0 始まりの行、1 始まりの列）形式の range を 1 始まりに直す */
function parseRange(range: string): Pick<Diagnostic, "line" | "column" | "endLine" | "endColumn"> {
  const match = /^(\d+):(\d+)(?:-(\d+):(\d+))?$/.exec(range.trim());
  if (!match) return {};
  const [, line, column, endLine, endColumn] = match;
  return {
    line: Number(line) + 1,
    column: Number(column),
    endLine: endLine !== undefined ? Number(endLine) + 1 : undefined,
    endColumn: endColumn !== undefined ? Number(endColumn) : undefined,
  };
}

let compilerPromise: Promise<TypstCompiler> | undefined;

function getCompiler(): Promise<TypstCompiler> {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      const compiler = createTypstCompiler();
      await compiler.init({
        getModule: () => COMPILER_WASM_URL,
        beforeBuild: [loadFonts(JAPANESE_FONT_URLS, { assets: ["text"] })],
      });
      return compiler;
    })();
  }
  return compilerPromise;
}

function errorOutcome(message: string): CompileOutcome {
  return {
    diagnostics: [{ severity: "error", path: "", message }],
    hasError: true,
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 失敗しても throw せず、診断として返す（呼び出し側の async memo を壊さないため） */
export async function compileToPdf(files: Files, entry = MAIN_FILE): Promise<CompileOutcome> {
  let compiler: TypstCompiler;
  try {
    compiler = await getCompiler();
  } catch (error) {
    // 失敗した初期化を保持すると以後の編集でも直らないため、次回はやり直せるようにする
    compilerPromise = undefined;
    return errorOutcome(`コンパイラの初期化に失敗しました: ${errorText(error)}`);
  }

  try {
    // 毎回全ファイルを入れ直す。差分登録にすると、削除したファイルが残って import できてしまう
    compiler.resetShadow();
    for (const [path, source] of Object.entries(files)) {
      if (binaryTypeOf(path)) compiler.mapShadow(`/${path}`, fileBytes(path, source));
      else compiler.addSource(`/${path}`, source);
    }
    const result = await compiler.compile({
      mainFilePath: `/${entry}`,
      format: CompileFormatEnum.pdf,
      diagnostics: "full",
    });
    // typst.ts 0.7 のコンパイラにはキャッシュ排出の API が無い（evictCache は
    // レンダラ側の取り違えで、呼ぶと実行時例外になった）。排出はしない。

    const diagnostics: Diagnostic[] = (result.diagnostics ?? []).map((d) => ({
      severity: d.severity,
      path: normalizePath(d.path),
      message: d.message,
      ...parseRange(d.range),
    }));
    return {
      pdf: result.result,
      diagnostics,
      hasError: diagnostics.some((d) => d.severity === "error"),
    };
  } catch (error) {
    return errorOutcome(`コンパイルの実行に失敗しました: ${errorText(error)}`);
  }
}
