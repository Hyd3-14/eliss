import type { PDFPageProxy } from "pdfjs-dist";
import type {
  DocCaret,
  DocumentSelection,
  NormalizedRect,
  PageLayout,
  RegisteredPageHandle,
  Utf16Interval,
} from "textglide";
import { CONTEXT_LEN } from "./review";

/** PDF 上で選択している範囲。位置はどれも表示倍率に依存しない */
export interface PdfSelection {
  /** コピーされる文字列。行の折り返しと行末のハイフンはつながっている */
  text: string;
  /** 同じページで直前にある文字列。同じ文字列が原稿に複数あるときに見分ける */
  prefix: string;
  suffix: string;
  pages: {
    /** 1 始まり */
    page: number;
    /** ページの左上を原点とし、幅と高さを 1 とした割合 */
    rects: NormalizedRect[];
    /** readText の items を順につないだ文字列（hasEOL は1文字）での UTF-16 の範囲 */
    ranges: Utf16Interval[];
  }[];
  /** 選択に含まれるが、まだ文字を読み込めていないページ。読み終えると改めて通知される */
  incompletePages: number[];
}

/** pdf.js の PermissionFlag.COPY */
const PERMISSION_COPY = 0x10;

/** permissions は PDF.js の getPermissions の結果。制限の無い PDF では null になる */
export function canCopy(permissions: ReadonlySet<number> | null): boolean {
  return permissions?.has(PERMISSION_COPY) ?? true;
}

const JAPANESE = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\uFF00-\uFFEF]`;
const JAPANESE_GAP = new RegExp(`(?<=${JAPANESE}) +(?=${JAPANESE})`, "gu");

/** textglide は行を空白でつなぐため、和文の折り返しに入った空白を詰める */
export function joinJapanese(text: string): string {
  return text.replace(JAPANESE_GAP, "");
}

/**
 * measured の段落を、exact でも段落が変わる行で分ける。
 * textglide 0.1.0 は表示中のページの段落を、代替フォントの箱の高さから決める。箱は文字より高いため、
 * Typst の既定の段落間隔では隣の段落とつながる。PDF の文字の大きさから作った exact にはこのずれが無い。
 */
export function splitParagraphs(measured: PageLayout, exact: PageLayout): void {
  const exactParagraph = (runIndex: number) =>
    exact.runs[exact.itemToRun.get(measured.runs[runIndex].itemIndex) ?? -1]?.paragraphId;
  const paragraphs: PageLayout["paragraphs"] = [];
  for (const paragraph of measured.paragraphs) {
    let previous: number | undefined;
    paragraph.lineIds.forEach((lineId, index) => {
      const line = measured.lines[lineId];
      const current = exactParagraph(line.runIndices[0]);
      if (index === 0 || current !== previous) {
        const paragraphId = paragraphs.length;
        paragraphs.push({ ...paragraph, paragraphId, lineIds: [], runIndices: [] });
      }
      previous = current;
      const target = paragraphs[paragraphs.length - 1];
      target.lineIds.push(lineId);
      target.runIndices.push(...line.runIndices);
      line.paragraphId = target.paragraphId;
      for (const runIndex of line.runIndices) {
        measured.runs[runIndex].paragraphId = target.paragraphId;
      }
    });
  }
  measured.paragraphs = paragraphs;
  for (const block of measured.blocks) {
    block.paragraphIds = paragraphs
      .filter(({ blockId }) => blockId === block.blockId)
      .map(({ paragraphId }) => paragraphId);
  }
}

/** 選択が決まるか無くなるたびに onSelect を呼ぶ。ドラッグの途中では呼ばない */
export function startSelection(
  textglide: typeof import("textglide"),
  scroller: HTMLElement,
  pages: Pick<PDFPageProxy, "getTextContent" | "getViewport">[],
  onSelect: (selection: PdfSelection | null) => void,
) {
  /** 登録の途中で届いた変更。段落を分け終えるまで本文を読まない */
  let held = false;
  let registering = false;
  const textAround = ({ page, runIndex, offset }: DocCaret, side: "before" | "after") => {
    const texts = controller.getPageLayout(page)?.runs.map((run) => run.text) ?? [];
    const split = texts.slice(0, runIndex).join("").length + offset;
    const text = texts.join("");
    return side === "before"
      ? text.slice(0, split).slice(-CONTEXT_LEN)
      : text.slice(split, split + CONTEXT_LEN);
  };
  const notify = (selection: DocumentSelection | null) => {
    if (registering) held = true;
    if (registering || selection?.isDragging) return;
    onSelect(
      selection && {
        text: joinJapanese(selection.text),
        prefix: textAround(selection.start, "before"),
        suffix: textAround(selection.end, "after"),
        pages: selection.pages.map(({ page, rects, utf16Ranges }) => ({
          page,
          rects,
          ranges: [...utf16Ranges],
        })),
        incompletePages: selection.incompletePages,
      },
    );
  };
  const controller = textglide.createPdfSelection({
    scroller,
    pageCount: pages.length,
    loadPageLayout: async (page) => {
      const proxy = pages[page - 1];
      return textglide.buildPageLayoutFromTextContent(
        page,
        await proxy.getTextContent(),
        proxy.getViewport({ scale: 1 }),
      );
    },
    onChange: notify,
    // コメントの入力を押しても、対象の選択を消さない
    shouldIgnoreTarget: (target) => target instanceof Element && !!target.closest(".pdf-comment"),
  });
  const registerPage = (
    handle: RegisteredPageHandle & Required<Pick<RegisteredPageHandle, "items" | "styles">>,
  ) => {
    held = false;
    registering = true;
    const unregister = controller.registerPage(handle);
    registering = false;
    const measured = controller.getPageLayout(handle.page);
    if (measured) {
      const viewport = pages[handle.page - 1].getViewport({ scale: 1 });
      splitParagraphs(
        measured,
        textglide.buildPageLayoutFromTextContent(handle.page, handle, viewport),
      );
    }
    if (held) notify(controller.getSelection());
    return unregister;
  };
  // textglide も document の capture で書き込むため、後から登録したこちらが続けて呼ばれる
  const onCopy = (event: ClipboardEvent) => {
    if (!event.defaultPrevented || !controller.getSelection()) return;
    const text = event.clipboardData?.getData("text/plain");
    if (text) event.clipboardData?.setData("text/plain", joinJapanese(text));
  };
  document.addEventListener("copy", onCopy, true);
  return {
    controller,
    registerPage,
    stop: () => {
      controller.clear();
      controller.destroy();
      document.removeEventListener("copy", onCopy, true);
    },
  };
}
