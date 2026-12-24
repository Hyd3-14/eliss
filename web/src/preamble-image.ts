/**
 * プリアンブルイメージの使い回し（ADR 0007）。
 * 終了コードの意味は retex の ABI.md の「Snapshots」に従う。
 */

export interface PreambleImage {
  module: WebAssembly.Module;
  key: string;
  memory: Uint8Array;
  nextFd: number;
}

const DONE = [0, 1];
const RERUN = 76;
const MAX_RESUMES = 10;

/**
 * 引数と環境に、原稿のファイル名の一覧を加えたキー。
 * プリアンブルが探して見つからなかったファイルが後から増えても retex は 75 を返さないため、
 * 一覧が変わったイメージは使わない。
 */
export function imageKey(
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  paths: readonly string[],
): string {
  return JSON.stringify([args, Object.entries(env).sort(), [...paths].sort()]);
}

/** モジュールは Worker の中で1度だけ作るため、バイト列の代わりに同じ実体かどうかで照合する */
export function matchingImage(
  image: PreambleImage | undefined,
  module: WebAssembly.Module,
  key: string,
): PreambleImage | undefined {
  return image?.module === module && image.key === key ? image : undefined;
}

/** 合うイメージがあれば再開し、終わらせられなければ（75 や異常終了）最初から実行する */
export async function runWithImage<Result extends { code?: number }>(
  image: PreambleImage | undefined,
  run: (image?: PreambleImage) => Promise<Result>,
): Promise<Result> {
  for (let i = 0; image && i < MAX_RESUMES; i++) {
    const result = await run(image);
    if (DONE.includes(result.code!)) return result;
    if (result.code !== RERUN) break;
  }
  // 使えなかったイメージ（数百 MiB）を、次のイメージと同時に抱えない
  image = undefined;
  return run();
}
