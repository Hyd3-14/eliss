/**
 * RETEX_CACHE の OPFS 永続化（ADR 0002）。
 *
 * retex はファイルの更新時刻が保たれていないと format と索引を作り直すが、
 * OPFS は更新時刻を設定できない。そのため配下を更新時刻ごと1ファイルにまとめる。
 * 形式: [ヘッダ長 u32 LE][ヘッダ JSON][各ファイルの中身を連結]
 */

export interface CacheEntry {
  path: string;
  data: Uint8Array<ArrayBuffer>;
  /** 更新時刻（ナノ秒） */
  mtime: bigint;
}

interface CacheHeader {
  repository: string;
  files: [path: string, size: number, mtime: string][];
}

const CACHE_FILE = "retex-cache.bin";

export function packCache(entries: readonly CacheEntry[], repository: string): Blob {
  const header: CacheHeader = {
    repository,
    files: entries.map(({ path, data, mtime }) => [path, data.byteLength, String(mtime)]),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, json.byteLength, true);
  return new Blob([length.buffer, json, ...entries.map(({ data }) => data)]);
}

/** 別のスナップショットから作ったキャッシュは、パッケージの照合が合わないので使わない */
export function unpackCache(buffer: ArrayBuffer, repository: string): CacheEntry[] {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const json = new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength));
  const header = JSON.parse(json) as CacheHeader;
  if (header.repository !== repository) return [];
  let offset = 4 + headerLength;
  return header.files.map(([path, size, mtime]) => {
    const data = new Uint8Array(buffer, offset, size);
    offset += size;
    return { path, data, mtime: BigInt(mtime) };
  });
}

export function sameCache(a: readonly CacheEntry[], b: readonly CacheEntry[]): boolean {
  if (a.length !== b.length) return false;
  const known = new Map(a.map((entry) => [entry.path, entry]));
  return b.every(({ path, data, mtime }) => {
    const entry = known.get(path);
    return entry?.mtime === mtime && entry.data.byteLength === data.byteLength;
  });
}

/** 保存が無い・壊れている・OPFS が使えないときは空で始める */
export async function loadCache(repository: string): Promise<CacheEntry[]> {
  try {
    const root = await navigator.storage.getDirectory();
    const file = await (await root.getFileHandle(CACHE_FILE)).getFile();
    return unpackCache(await file.arrayBuffer(), repository);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError")) {
      console.warn("retex のキャッシュを読めないため、空から始めます", error);
    }
    return [];
  }
}

/** 保存できなくてもコンパイル結果は有効なので、警告だけ残す */
export async function saveCache(entries: readonly CacheEntry[], repository: string): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(CACHE_FILE, { create: true });
    // shortcut: 1ファイルの変更でも全体（約160MB）を書き直す。保存の待ちが問題になったら分割する
    const writable = await handle.createWritable();
    await writable.write(packCache(entries, repository));
    await writable.close();
  } catch (error) {
    console.warn("retex のキャッシュを保存できませんでした", error);
  }
}
