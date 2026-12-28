/**
 * レビュー形式の共通実装（packages/review-core）を Web へつなぐ窓口。
 * 形式の読み書き・再アンカー・修正案の採用は共通実装にあり、ここにはエディタだけが使う
 * 文の範囲の推定と、初回表示のサンプルスレッドを置く。
 */
import { createThread, threadPath, type ReviewThread } from "@eliss/review-core";

export * from "@eliss/review-core";

const SENTENCE_TERMINATORS = new Set(["。", "！", "？"]);

function isSentenceTerminator(text: string, index: number): boolean {
  const ch = text[index];
  if (SENTENCE_TERMINATORS.has(ch)) return true;
  if (ch === "." || ch === "!" || ch === "?") {
    // 小数点などを文の区切りと誤認しないよう、次が空白・改行・末尾のときだけ区切りにする
    const next = text[index + 1];
    return next === undefined || /\s/.test(next);
  }
  return false;
}

/**
 * カーソル位置を含む「文」の範囲を返す。
 * 文の区切りは 。！？ と、空白に続く . ! ?、および改行。
 * 両端の空白は取り除く。空行などでは start === end になることがある。
 */
export function sentenceRange(text: string, position: number): { start: number; end: number } {
  const pos = Math.max(0, Math.min(position, text.length));
  let start = pos;
  while (start > 0 && text[start - 1] !== "\n" && !isSentenceTerminator(text, start - 1)) {
    start--;
  }
  let end = pos;
  while (end < text.length && text[end] !== "\n" && !isSentenceTerminator(text, end)) {
    end++;
  }
  if (end < text.length && isSentenceTerminator(text, end)) end++;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

/** 選択があればそのまま、無ければカーソル位置の文を対象範囲にする */
export function selectionOrSentenceRange(
  text: string,
  from: number,
  to: number,
): { start: number; end: number } {
  if (from !== to) {
    return { start: Math.min(from, to), end: Math.max(from, to) };
  }
  return sentenceRange(text, from);
}

/** サンプルのために使う引用文（sample.typ の本文に存在する1文） */
export const SAMPLE_EXACT = "日本語の文章と English text を混ぜて書けます。";
/** 初回サンプルスレッドに同梱する Suggestion（1 クリック採用で本文と PDF が更新される） */
export const SAMPLE_SUGGESTION = "日本語の文章と English text を自然に混ぜて書けます。";

/**
 * 初回表示用のサンプルスレッド。本文に引用文があればそのアンカーでスレッドを作る。
 * 固定 ID のサンプルなので、作り直しても同じファイルになる。
 */
export function sampleThread(text: string): { path: string; thread: ReviewThread } | null {
  const start = text.indexOf(SAMPLE_EXACT);
  if (start === -1) return null;
  const thread = createThread({
    target: "main.typ",
    text,
    start,
    end: start + SAMPLE_EXACT.length,
    body: "PDF の文字や原稿の行を選ぶと、このように位置を紐づけたコメントを付けられます。",
    createdAt: "2026-12-14T00:00:00Z",
    threadId: "thr-000000000001",
    commentId: "cmt-000000000001",
  });
  thread.comments[0] = {
    ...thread.comments[0]!,
    suggestion: SAMPLE_SUGGESTION,
  };
  return { path: threadPath(thread.id), thread };
}
