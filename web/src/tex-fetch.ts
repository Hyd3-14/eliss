/**
 * retex の実行中にミラーのファイルを同期的に渡す層（ADR 0005）。
 *
 * 主経路では、Worker が要求を postMessage で送って Atomics.wait で止まり、
 * メインスレッドが非同期 fetch の結果を SharedArrayBuffer へ1チャンクずつ書く。
 * 共有メモリの配置: [状態 i32][HTTP ステータス i32][全体のバイト数 i32][予備 i32][チャンク]
 */

import { TLNET_PATH_PREFIX, TLNET_SNAPSHOT_DATE } from "../worker/constants.ts";

export const REPOSITORY = `${TLNET_PATH_PREFIX}${TLNET_SNAPSHOT_DATE}`;

// worker/index.ts の SAFE_SEGMENT と同じ許可リスト。`%`・`\`・`?`・`#`・制御文字・`.`・`..` も弾く
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isSafeMirrorPath(path: string, repository: string): boolean {
  return (
    path.startsWith(`${repository}/`) &&
    path
      .slice(repository.length + 1)
      .split("/")
      .every((segment) => SAFE_SEGMENT.test(segment))
  );
}

const HEADER_BYTES = 16;
const CHUNK_BYTES = 1024 * 1024;
const TIMEOUT_MS = 180_000;

const STATE = 0;
const STATUS = 1;
const TOTAL = 2;
const WAITING = 0;
const READY = 1;

export interface MirrorFile {
  /** HTTP ステータス。通信できなかったときは 0 */
  status: number;
  bytes: Uint8Array;
}

export interface FetchRequest {
  path: string;
  offset: number;
}

export function createFetchBuffer(): SharedArrayBuffer {
  return new SharedArrayBuffer(HEADER_BYTES + CHUNK_BYTES);
}

export async function fetchMirror(path: string): Promise<MirrorFile> {
  if (!isSafeMirrorPath(path, REPOSITORY)) return { status: 404, bytes: new Uint8Array() };
  try {
    const response = await fetch(path, { credentials: "omit", redirect: "error" });
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
  } catch {
    return { status: 0, bytes: new Uint8Array() };
  }
}

/** メインスレッド側: 要求された位置からの1チャンクを書いて Worker を起こす */
export function replyChunk(buffer: SharedArrayBuffer, file: MirrorFile, offset: number): void {
  const control = new Int32Array(buffer, 0, HEADER_BYTES / 4);
  new Uint8Array(buffer, HEADER_BYTES).set(file.bytes.subarray(offset, offset + CHUNK_BYTES));
  control[STATUS] = file.status;
  control[TOTAL] = file.bytes.byteLength;
  Atomics.store(control, STATE, READY);
  Atomics.notify(control, STATE);
}

function bytesOrMissing(path: string, { status, bytes }: MirrorFile): Uint8Array | null {
  if (status === 200) return bytes;
  if (status === 404) return null;
  throw new Error(`パッケージの取得に失敗しました（HTTP ${status}）: ${path}`);
}

/** Worker 側: 主経路。ミラーに無いファイルは null、それ以外の失敗は throw */
export function fetchViaSab(
  buffer: SharedArrayBuffer,
  path: string,
  request: (request: FetchRequest) => void,
): Uint8Array | null {
  const control = new Int32Array(buffer, 0, HEADER_BYTES / 4);
  const chunk = new Uint8Array(buffer, HEADER_BYTES);
  let bytes: Uint8Array | undefined;
  let offset = 0;
  do {
    Atomics.store(control, STATE, WAITING);
    request({ path, offset });
    if (Atomics.wait(control, STATE, WAITING, TIMEOUT_MS) === "timed-out") {
      throw new Error(`パッケージの取得が時間切れになりました: ${path}`);
    }
    if (control[STATUS] !== 200) {
      return bytesOrMissing(path, { status: control[STATUS], bytes: new Uint8Array() });
    }
    bytes ??= new Uint8Array(control[TOTAL]);
    bytes.set(chunk.subarray(0, bytes.byteLength - offset), offset);
    offset += CHUNK_BYTES;
  } while (offset < bytes.byteLength);
  return bytes;
}

/** Worker 側: SharedArrayBuffer が使えないページでのフォールバック */
export function fetchViaXhr(path: string): Uint8Array | null {
  if (!isSafeMirrorPath(path, REPOSITORY)) return null;
  const xhr = new XMLHttpRequest();
  xhr.open("GET", path, false);
  xhr.responseType = "arraybuffer";
  try {
    xhr.send();
  } catch {
    return bytesOrMissing(path, { status: 0, bytes: new Uint8Array() });
  }
  // 同期 XHR はリダイレクトを止められないので、着いた先を確かめる
  if (xhr.responseURL) {
    const url = new URL(xhr.responseURL);
    if (url.origin !== self.location.origin || !isSafeMirrorPath(url.pathname, REPOSITORY)) {
      return null;
    }
  }
  return bytesOrMissing(path, {
    status: xhr.status,
    bytes: new Uint8Array((xhr.response as ArrayBuffer | null) ?? new ArrayBuffer(0)),
  });
}
