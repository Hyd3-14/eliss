import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import type { RegisteredPageHandle } from "textglide";
import "textglide/styles.css";
import { Icon, type IconName } from "./icons";
import { canCopy, startSelection, type PdfSelection } from "./pdf-selection";
import { readText } from "./pdf-text";

/** 倍率。文字列はペインの大きさに合わせ続けるモード */
export type Zoom = "width" | "page" | number;

export interface PdfView {
  page: number;
  total: number;
  /** 1 が 100%（96dpi） */
  scale: number;
  zoom: Zoom;
}

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const CSS_PX_PER_PT = 96 / 72;
/** .pdf-pages の余白 */
const PAGE_MARGIN = 16;
/** pdf.js のビューワと同じ上限。超えるとブラウザが canvas を描けないことがある */
const MAX_CANVAS_PIXELS = 2 ** 25;

export function stepZoom(scale: number, direction: 1 | -1): number {
  const next =
    direction === 1
      ? ZOOM_STEPS.find((step) => step > scale + 0.005)
      : ZOOM_STEPS.filter((step) => step < scale - 0.005).at(-1);
  return next ?? scale;
}

async function initPdfjs() {
  // 標準ビルドは公開直後の JS 機能（Map.getOrInsertComputed など）が要るため、legacy を使う
  const [pdfjs, textglide] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("textglide"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  // 渡さないと getDocument のたびに Worker を起動し直す
  return { pdfjs, textglide, worker: new pdfjs.PDFWorker() };
}

let pdfjsPromise: ReturnType<typeof initPdfjs> | undefined;

function loadPdfjs() {
  pdfjsPromise ??= initPdfjs().catch((error: unknown) => {
    pdfjsPromise = undefined;
    throw error;
  });
  return pdfjsPromise;
}

interface Page {
  proxy: PDFPageProxy;
  element: HTMLDivElement;
  /** pt */
  width: number;
  /** pt */
  height: number;
  canvas?: HTMLCanvasElement;
  text?: HTMLDivElement;
  /** 文字の層を作り終えると入る */
  letters?: Pick<Required<RegisteredPageHandle>, "items" | "styles" | "textDivs">;
  /** 選択の対象として登録したときの canvas */
  registered?: HTMLCanvasElement;
  unregister?: () => void;
  task?: RenderTask;
  /** 描画済みか描画中の、1pt あたりの画素数 */
  resolution?: number;
}

function createPage(proxy: PDFPageProxy): Page {
  const { width, height } = proxy.getViewport({ scale: 1 });
  const element = document.createElement("div");
  element.className = "pdf-page";
  // TextLayer が付ける大きさと同じ式にして、文字の位置をそろえる
  element.style.width = `round(down, var(--total-scale-factor) * ${width}px, 1px)`;
  element.style.height = `round(down, var(--total-scale-factor) * ${height}px, 1px)`;
  return { proxy, element, width, height };
}

function clearPage(page: Page) {
  page.task?.cancel();
  page.unregister?.();
  page.canvas?.remove();
  page.text?.remove();
  page.task = page.canvas = page.text = page.resolution = undefined;
  page.letters = page.registered = page.unregister = undefined;
}

/** 新しい canvas に描き終えてから差し替える。それまでは前の描画を引き伸ばして見せる */
async function drawPage(page: Page, factor: number): Promise<void> {
  const cssWidth = Math.floor(page.width * factor);
  const cssHeight = Math.floor(page.height * factor);
  const ratio = Math.min(
    window.devicePixelRatio || 1,
    Math.sqrt(MAX_CANVAS_PIXELS / (cssWidth * cssHeight)),
  );
  const resolution = factor * ratio;
  if (page.resolution === resolution) return;
  page.task?.cancel();
  page.resolution = resolution;
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(cssWidth * ratio);
  canvas.height = Math.floor(cssHeight * ratio);
  const task = page.proxy.render({
    canvas,
    viewport: page.proxy.getViewport({ scale: resolution }),
  });
  page.task = task;
  try {
    await task.promise;
  } catch (error) {
    // 取り消された描画
    if (page.task !== task) return;
    page.resolution = undefined;
    throw error;
  }
  if (page.task !== task) return;
  page.canvas?.remove();
  page.canvas = canvas;
  page.element.prepend(canvas);
}

async function drawText(page: Page, factor: number): Promise<void> {
  if (page.text) return;
  const container = document.createElement("div");
  container.className = "textLayer";
  page.text = container;
  page.element.append(container);
  const { pdfjs } = await loadPdfjs();
  try {
    const content = await readText(pdfjs, page.proxy);
    const layer = new pdfjs.TextLayer({
      textContentSource: content,
      container,
      viewport: page.proxy.getViewport({ scale: factor }),
    });
    await layer.render();
    if (page.text !== container) return;
    page.letters = { items: content.items, styles: content.styles, textDivs: layer.textDivs };
  } catch (error) {
    // 読み込みの途中で文書が差し替わった
    if (page.text !== container) return;
    throw error;
  }
}

/**
 * PDF.js で canvas に描くプレビュー。data が差し替わっても、見ている位置と倍率を保つ。
 */
export function PdfViewer(props: {
  data: Uint8Array;
  /** Alt+クリックした文字列から原稿へ戻る */
  onSource?: (text: string) => void;
  /** 選択が決まるか無くなるたびに呼ぶ。コピーを禁じた PDF では選択があっても呼ばない */
  onSelect?: (selection: PdfSelection | null) => void;
}) {
  let scroller: HTMLDivElement | undefined = undefined;
  let host: HTMLDivElement | undefined = undefined;
  let state: PdfView = { page: 1, total: 0, scale: 1, zoom: "width" };
  const [view, setView] = createSignal(state);
  const [failed, setFailed] = createSignal(false);
  const update = (patch: Partial<PdfView>) => {
    state = { ...state, ...patch };
    setView(state);
  };

  let doc: PDFDocumentProxy | undefined;
  let pages: Page[] = [];
  /** コピーを禁じた PDF では undefined にし、ブラウザの選択のままにする */
  let selection: ReturnType<typeof startSelection> | undefined;
  // 表示領域の中央が指す位置。ページの大きさに対する割合で持ち、倍率が変わっても戻せるようにする
  let anchor = { index: 0, x: 0.5, y: 0 };

  const viewport = () => ({
    top: scroller!.scrollTop,
    left: scroller!.scrollLeft,
    width: scroller!.clientWidth,
    height: scroller!.clientHeight,
  });
  /** 「エディタのみ」の間は大きさが 0 になり、位置も倍率も測れない */
  const isHidden = () => !scroller?.clientHeight;

  const visibleRatio = ({ element }: Page) => {
    const { top, height } = viewport();
    const start = Math.max(element.offsetTop, top);
    const end = Math.min(element.offsetTop + element.offsetHeight, top + height);
    return Math.max(0, end - start) / element.offsetHeight;
  };

  const readAnchor = () => {
    const { top, left, width, height } = viewport();
    const y = top + height / 2;
    const index = Math.max(0, pages.filter((page) => page.element.offsetTop <= y).length - 1);
    const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = pages[index].element;
    anchor = {
      index,
      x: (left + width / 2 - offsetLeft) / offsetWidth,
      y: (y - offsetTop) / offsetHeight,
    };
  };

  const scaleFor = (target: Page[]) => {
    if (typeof state.zoom === "number") return state.zoom;
    if (isHidden()) return state.scale;
    const { width, height } = viewport();
    const fit = (size: number, key: "width" | "height") =>
      Math.max(0.1, (size - PAGE_MARGIN * 2) / CSS_PX_PER_PT) /
      Math.max(...target.map((page) => page[key]));
    const byWidth = fit(width, "width");
    return state.zoom === "width" ? byWidth : Math.min(byWidth, fit(height, "height"));
  };

  /** canvas と文字の層がそろったページを選択の対象にする。canvas が替わったら登録し直す */
  const register = (page: Page) => {
    const { canvas, letters, text } = page;
    if (!selection || !canvas || !letters || !text || page.registered === canvas) return;
    // 隠れている間は大きさを測れない。再び表示したときの refresh で登録する
    if (isHidden()) return;
    page.registered = canvas;
    page.unregister = selection.registerPage({
      page: page.proxy.pageNumber,
      pageElement: page.element,
      textLayer: text,
      canvas,
      ...letters,
    });
  };

  /** 表示中とその前後1画面分だけを描き、離れたページの canvas は捨てる */
  const refresh = () => {
    if (pages.length === 0 || isHidden()) return;
    // 全体が見えている間は、ページ移動で選んだページを現在のページのままにする
    if (visibleRatio(pages[state.page - 1]) < 0.999) {
      const ratios = pages.map(visibleRatio);
      const page = ratios.indexOf(Math.max(...ratios)) + 1;
      if (page !== state.page) update({ page });
    }
    const { top, height } = viewport();
    const near = pages.map(
      ({ element }) =>
        element.offsetTop < top + height * 2 &&
        element.offsetTop + element.offsetHeight > top - height,
    );
    const factor = state.scale * CSS_PX_PER_PT;
    pages.forEach((page, index) => {
      if (!near[index]) return clearPage(page);
      for (const drawing of [drawPage(page, factor), drawText(page, factor)]) {
        drawing.then(() => register(page)).catch(console.error);
      }
    });
  };

  const layout = () => {
    if (pages.length === 0 || isHidden()) return;
    const scale = scaleFor(pages);
    host!.style.setProperty("--total-scale-factor", String(scale * CSS_PX_PER_PT));
    if (scale !== state.scale) update({ scale });
    const { element } = pages[Math.min(anchor.index, pages.length - 1)];
    const { width, height } = viewport();
    scroller!.scrollTop = element.offsetTop + anchor.y * element.offsetHeight - height / 2;
    scroller!.scrollLeft = element.offsetLeft + anchor.x * element.offsetWidth - width / 2;
    refresh();
  };

  const goTo = (page: number) => {
    if (isHidden() || !pages[page - 1]) return;
    update({ page });
    scroller!.scrollTop = pages[page - 1].element.offsetTop - PAGE_MARGIN;
    readAnchor();
    refresh();
  };

  const changeZoom = (zoom: Zoom) => {
    update({ zoom });
    layout();
    if (zoom === "page") goTo(state.page);
  };

  let disposed = false;
  const show = async (data: Uint8Array) => {
    const { pdfjs, textglide, worker } = await loadPdfjs();
    // PDF.js は渡したバッファを Worker へ移して空にするため、写しを渡す
    const loading = pdfjs.getDocument({ data: data.slice(), worker });
    try {
      const nextDoc = await loading.promise;
      const next = (
        await Promise.all(
          Array.from({ length: nextDoc.numPages }, (_, index) => nextDoc.getPage(index + 1)),
        )
      ).map(createPage);
      const copyable = canCopy(await nextDoc.getPermissions());
      if (!disposed && !isHidden()) {
        // 見えているページを描き終えてから差し替え、白い画面を挟まない
        const visible = pages.flatMap((page, index) => (visibleRatio(page) > 0 ? [index] : []));
        const targets = new Set(
          [anchor.index, ...visible].map((index) => Math.min(index, next.length - 1)),
        );
        const factor = scaleFor(next) * CSS_PX_PER_PT;
        await Promise.all([...targets].map((index) => drawPage(next[index], factor)));
      }
      if (disposed) {
        void loading.destroy();
        return;
      }
      const previous = doc;
      selection?.stop();
      pages.forEach(clearPage);
      doc = nextDoc;
      pages = next;
      selection = copyable
        ? startSelection(
            textglide,
            scroller!,
            next.map(({ proxy }) => ({
              getTextContent: () => readText(pdfjs, proxy),
              getViewport: (options) => proxy.getViewport(options),
            })),
            (selected) => props.onSelect?.(selected),
          )
        : undefined;
      host!.replaceChildren(...next.map((page) => page.element));
      update({ total: next.length, page: Math.min(state.page, next.length) });
      layout();
      void previous?.loadingTask.destroy();
    } catch (error) {
      void loading.destroy();
      throw error;
    }
  };

  // 途中で打ち切ると、書き続けている間プレビューが更新されない。1つずつ最後まで処理し、次は最新だけを見る
  let pending: Uint8Array | undefined;
  let running = false;
  const showLatest = async () => {
    if (running) return;
    running = true;
    while (pending && !disposed) {
      const data = pending;
      pending = undefined;
      try {
        await show(data);
        setFailed(false);
      } catch (error) {
        console.error(error);
        setFailed(true);
      }
    }
    running = false;
  };
  createEffect(
    () => props.data,
    (data) => {
      pending = data;
      void showLatest();
    },
  );

  onSettled(() => {
    const observer = new ResizeObserver(layout);
    observer.observe(scroller!);
    return () => {
      disposed = true;
      observer.disconnect();
      selection?.stop();
      pages.forEach(clearPage);
      void doc?.loadingTask.destroy();
    };
  });

  return (
    <div class="pdf-viewer">
      <PdfToolbar view={view()} onPage={goTo} onZoom={changeZoom} />
      <Show when={failed()}>
        <div class="preview-empty" role="alert">
          PDFを表示できません
        </div>
      </Show>
      <div
        class="pdf-scroll"
        role="region"
        aria-label="PDFプレビュー"
        tabindex={0}
        hidden={failed()}
        ref={scroller}
        // textglide が script でフォーカスを移すため、押しただけでもキーボード用の枠が出る
        onPointerDown={() => (scroller!.style.outline = "none")}
        onBlur={() => (scroller!.style.outline = "")}
        onClick={(event) => {
          // クリックと範囲選択は文字のコピーに使うため、Alt を押したときだけ原稿へ戻る
          if (!event.altKey) return;
          const span = (event.target as Element).closest(".textLayer span");
          // 行末のハイフンは原稿に無い
          if (span?.textContent) props.onSource?.(span.textContent.replace(/-$/, ""));
        }}
        onScroll={() => {
          if (pages.length === 0 || isHidden()) return;
          readAnchor();
          refresh();
        }}
      >
        <div class="pdf-pages" ref={host} />
      </div>
    </div>
  );
}

function ToolbarButton(props: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="icon-button"
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed === undefined ? undefined : props.pressed ? "true" : "false"}
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      <Icon name={props.icon} />
    </button>
  );
}

export function PdfToolbar(props: {
  view: PdfView;
  onPage: (page: number) => void;
  onZoom: (zoom: Zoom) => void;
}) {
  const zoomBy = (direction: 1 | -1) => stepZoom(props.view.scale, direction);
  return (
    <div class="pdf-toolbar" role="toolbar" aria-label="PDFの表示">
      <div class="pdf-toolbar-group">
        <ToolbarButton
          icon="chevron-up"
          label="前のページ"
          disabled={props.view.page <= 1}
          onClick={() => props.onPage(props.view.page - 1)}
        />
        <span class="pdf-page-count">
          {props.view.total === 0 ? "–" : `${props.view.page} / ${props.view.total}`}
        </span>
        <ToolbarButton
          icon="chevron-down"
          label="次のページ"
          disabled={props.view.page >= props.view.total}
          onClick={() => props.onPage(props.view.page + 1)}
        />
      </div>
      <div class="pdf-toolbar-group">
        <ToolbarButton
          icon="minus"
          label="縮小"
          disabled={zoomBy(-1) === props.view.scale}
          onClick={() => props.onZoom(zoomBy(-1))}
        />
        <span class="pdf-zoom">{Math.round(props.view.scale * 100)}%</span>
        <ToolbarButton
          icon="plus"
          label="拡大"
          disabled={zoomBy(1) === props.view.scale}
          onClick={() => props.onZoom(zoomBy(1))}
        />
        <ToolbarButton
          icon="move-horizontal"
          label="幅に合わせる"
          pressed={props.view.zoom === "width"}
          onClick={() => props.onZoom("width")}
        />
        <ToolbarButton
          icon="maximize"
          label="ページ全体"
          pressed={props.view.zoom === "page"}
          onClick={() => props.onZoom("page")}
        />
      </div>
    </div>
  );
}
