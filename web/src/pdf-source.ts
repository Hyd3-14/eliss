import { extractTexFootnotes, normalize, type NormalizeOptions } from "./assist";
import type { Files } from "./files";
import { CONTEXT_LEN } from "./review";

/** 前後の文脈つきの引用。空白や記法の違いは照合のときに吸収する */
export interface Quote {
  exact: string;
  prefix: string;
  suffix: string;
}

export interface SourceTarget {
  path: string;
  from: number;
  to: number;
  /** false なら、一致する文字列が無く、対応しそうな段落の全体を指す */
  exact: boolean;
}

/** ページ内の範囲。normalize した文字の番号で数えるため、ハイフンの復元の有無で変わらない */
export interface PdfRange {
  /** 0 始まり */
  page: number;
  start: number;
  end: number;
}

/** これより短い引用は偶然の一致が多いため、前後の文脈も求める */
const SHORT_QUOTE = 8;
/** 引用を区切った部分は、ほかの部分との近さでも絞るため、短くてもよい */
const SHORT_PART = 4;
const MIN_CONTEXT = 2;
/** 段落の候補とみなす、選択した文字列との一致の割合 */
const MIN_OVERLAP = 0.5;
/** 直前の文から段落を探すときに使う文字数 */
const LEAD_LENGTH = 12;

interface Candidate {
  /** 探した文書の番号 */
  source: number;
  from: number;
  to: number;
  score: number;
}

/** 最も合う候補。同じ文書の中で決められないときは選ばない。文書どうしは先のものを優先する */
function pick(candidates: Candidate[]): Candidate | undefined {
  const top = candidates.reduce((max, { score }) => Math.max(max, score), 0);
  const best = candidates.filter(({ score }) => score === top);
  return best.filter(({ source }) => source === best[0].source).length === 1 ? best[0] : undefined;
}

function commonLength(a: string, b: string, at: (text: string, index: number) => string): number {
  const max = Math.min(a.length, b.length);
  let length = 0;
  while (length < max && at(a, length) === at(b, length)) length++;
  return length;
}
const fromStart = (text: string, index: number) => text[index];
const fromEnd = (text: string, index: number) => text[text.length - 1 - index];

/** 引用と一致する位置を、前後の文脈が合う長さつきで挙げる。どれも normalize 済みの文字列で渡す */
function findQuote(
  texts: string[],
  { exact, prefix, suffix }: Quote,
  short = SHORT_QUOTE,
): Candidate[] {
  if (exact === "") return [];
  return texts
    .flatMap((text, source) => {
      const found: Candidate[] = [];
      for (let from = text.indexOf(exact); from >= 0; from = text.indexOf(exact, from + 1)) {
        const to = from + exact.length;
        const before = text.slice(Math.max(0, from - prefix.length), from);
        const after = text.slice(to, to + suffix.length);
        const score =
          commonLength(before, prefix, fromEnd) + commonLength(after, suffix, fromStart);
        found.push({ source, from, to, score });
      }
      return found;
    })
    .filter(({ score }) => exact.length >= short || prefix + suffix === "" || score >= MIN_CONTEXT);
}

function normalizeQuote({ exact, prefix, suffix }: Quote, options?: NormalizeOptions): Quote {
  return {
    exact: normalize(exact, options).value,
    prefix: normalize(prefix, options).value,
    suffix: normalize(suffix, options).value,
  };
}

/** normalize 後の範囲を、元の文字列の範囲へ戻す */
export function originalRange(
  text: string,
  at: number[],
  start: number,
  end: number,
): { from: number; to: number } {
  const last = at[end - 1];
  return { from: at[start], to: last + String.fromCodePoint(text.codePointAt(last)!).length };
}

function paragraphsOf(text: string): { from: number; to: number }[] {
  const result: { from: number; to: number }[] = [];
  let offset = 0;
  for (const part of text.split(/(\n\s*\n)/)) {
    const body = part.trim();
    const from = offset + part.indexOf(body);
    if (body !== "") result.push({ from, to: from + body.length });
    offset += part.length;
  }
  return result;
}

function trigrams(text: string): Set<string> {
  return new Set(
    Array.from({ length: Math.max(0, text.length - 2) }, (_, i) => text.slice(i, i + 3)),
  );
}

/**
 * .tex 範囲内の波括弧 { / } の対応が崩れている場合、対応する外側の括弧（と直前の \command）まで広げる。
 * 広げても釣り合わない場合は undefined を返す。
 */
function balanceTexRange(
  text: string,
  from: number,
  to: number,
): { from: number; to: number } | undefined {
  let depth = 0;
  let minDepth = 0;
  for (let i = from; i < to; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === "%") {
      const nl = text.indexOf("\n", i);
      if (nl < 0) break;
      i = nl;
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth < minDepth) minDepth = depth;
    }
  }
  if (depth === 0 && minDepth === 0) return { from, to };

  let nextFrom = from;
  let nextTo = to;

  // 閉じ括弧が先行している分だけ、左へ対応する開き括弧と直前の \command を探す
  let needOpen = -minDepth;
  if (needOpen > 0) {
    let i = nextFrom - 1;
    let skipClose = 0;
    while (i >= 0 && needOpen > 0) {
      const char = text[i];
      if (i > 0 && text[i - 1] === "\\") {
        i -= 2;
        continue;
      }
      if (char === "}") skipClose++;
      else if (char === "{") {
        if (skipClose > 0) skipClose--;
        else needOpen--;
      }
      if (needOpen === 0) {
        nextFrom = i;
        // 直前が \command*?[opt] ならコマンド名まで含める
        const before = text.slice(0, nextFrom);
        const cmdMatch = /\\[a-zA-Z]+\*?(?:\[[^\]]*\])*\s*$/.exec(before);
        if (cmdMatch) nextFrom = cmdMatch.index;
        break;
      }
      i--;
    }
    if (needOpen > 0) return undefined;
  }

  // 開き括弧が閉じられていない分だけ、右へ対応する閉じ括弧を探す
  let needClose = depth - minDepth;
  if (needClose > 0) {
    let i = nextTo;
    let skipOpen = 0;
    while (i < text.length && needClose > 0) {
      const char = text[i];
      if (char === "\\") {
        i += 2;
        continue;
      }
      if (char === "%") {
        const nl = text.indexOf("\n", i);
        if (nl < 0) break;
        i = nl + 1;
        continue;
      }
      if (char === "{") skipOpen++;
      else if (char === "}") {
        if (skipOpen > 0) skipOpen--;
        else needClose--;
      }
      if (needClose === 0) {
        nextTo = i + 1;
        break;
      }
      i++;
    }
    if (needClose > 0) return undefined;
  }

  return { from: nextFrom, to: nextTo };
}

/**
 * PDF 上の選択に対応する原稿の範囲を、paths から探す。
 * 数式や引用番号を含んで一致しないときは、文字が最も重なる段落か、直前の文に続く段落を指す。
 * 決められないときは undefined を返し、推測で選ばない。
 */
export function locateSelection(
  files: Files,
  paths: string[],
  selection: Quote,
): SourceTarget | undefined {
  const quote = normalizeQuote(selection);
  const sources = paths.map((path) => {
    const text = files[path] ?? "";
    return { path, text, ...normalize(text, { tex: path.endsWith(".tex") }) };
  });
  const values = sources.map(({ value }) => value);

  const exact = pick(findQuote(values, quote));
  if (exact) {
    const { path, text, at } = sources[exact.source];
    const range = originalRange(text, at, exact.from, exact.to);
    if (path.endsWith(".tex")) {
      const balanced = balanceTexRange(text, range.from, range.to);
      return balanced ? { path, ...balanced, exact: true } : { path, ...range, exact: false };
    }
    return { path, ...range, exact: true };
  }

  // .tex の \footnote{...} 内は本文ストリームから分離して検索する
  const footnoteSources = paths.flatMap((path) =>
    path.endsWith(".tex")
      ? extractTexFootnotes(files[path] ?? "").map((note) => ({
          path,
          text: files[path] ?? "",
          ...note,
        }))
      : [],
  );
  if (footnoteSources.length > 0) {
    const footExact = pick(
      findQuote(
        footnoteSources.map(({ value }) => value),
        quote,
      ),
    );
    if (footExact) {
      const { path, text, at } = footnoteSources[footExact.source];
      const range = originalRange(text, at, footExact.from, footExact.to);
      const balanced = balanceTexRange(text, range.from, range.to);
      return balanced ? { path, ...balanced, exact: true } : { path, ...range, exact: false };
    }
  }

  const grams = trigrams(quote.exact);
  const overlapping = sources.flatMap(({ path, text }, source) =>
    paragraphsOf(text).flatMap(({ from, to }): Candidate[] => {
      const own = trigrams(normalize(text.slice(from, to), { tex: path.endsWith(".tex") }).value);
      const score = [...grams].filter((gram) => own.has(gram)).length / grams.size;
      return score >= MIN_OVERLAP ? [{ source, from, to, score }] : [];
    }),
  );
  if (overlapping.length > 0) {
    const best = pick(overlapping);
    return best && { path: sources[best.source].path, from: best.from, to: best.to, exact: false };
  }

  const lead = quote.prefix.slice(-LEAD_LENGTH);
  if (lead.length < SHORT_QUOTE) return undefined;
  const previous = pick(findQuote(values, { exact: lead, prefix: "", suffix: "" }));
  if (!previous) return undefined;
  const { path, text, at } = sources[previous.source];
  const next = at[previous.to];
  const paragraph = paragraphsOf(text).find(({ to }) => to > next);
  return paragraph && { path, ...paragraph, exact: false };
}

/** 記法と文の切れ目。数式と命令名は PDF の文字列に現れないため、区切りとして除く */
const SOURCE_BREAK =
  /\$[^$]*\$|\\(?:label|cite[a-z]*|ref|eqref|pageref|autoref|[cC]ref|begin|end|footnote|footnotetext|documentclass|usepackage|input|include|bibliography|bibliographystyle|includegraphics)\*?(?:\[[^\]]*\])*\{[^{}]*\}|[#\\][\w.-]+|[[\](){}<>@=\n]|(?<=[。．！？]|[.!?]\s)/;

/**
 * 原稿の引用に対応する PDF の範囲を、ページごとの文字列から探す。
 * 全体が一致しないときは、文や記法で区切った部分ごとに探す。
 */
export function locateInPdf(
  pages: string[],
  anchor: Quote,
  options?: NormalizeOptions,
): PdfRange[] {
  const values = pages.map((page) => normalize(page).value);
  const document = values.join("");
  const quote = normalizeQuote(anchor, options);
  const whole = pick(findQuote([document], quote));
  let found = whole ? [whole] : [];
  if (!whole) {
    let cursor = 0;
    for (const part of anchor.exact.split(SOURCE_BREAK)) {
      const from = anchor.exact.indexOf(part, cursor);
      const to = from + part.length;
      cursor = to;
      const match = pick(
        findQuote(
          [document],
          normalizeQuote(
            {
              exact: part,
              prefix: (anchor.prefix + anchor.exact.slice(0, from)).slice(-CONTEXT_LEN),
              suffix: (anchor.exact.slice(to) + anchor.suffix).slice(0, CONTEXT_LEN),
            },
            options,
          ),
          SHORT_PART,
        ),
      );
      if (match) found.push(match);
    }
    // 離れた場所にある同じ文を拾わないよう、最も長い一致の近くだけを残す
    const longest = found.reduce<Candidate | undefined>(
      (best, match) => (best && best.to - best.from >= match.to - match.from ? best : match),
      undefined,
    );
    const reach = quote.exact.length * 2;
    found = found.filter(({ from }) => Math.abs(from - longest!.from) <= reach);
  }

  let offset = 0;
  return values.flatMap((value, page) => {
    const base = offset;
    offset += value.length;
    return found.flatMap(({ from, to }) => {
      const start = Math.max(from - base, 0);
      const end = Math.min(to - base, value.length);
      return start < end ? [{ page, start, end }] : [];
    });
  });
}
