import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { t } from "./i18n";
import { PDF_MB, type ResolvedThread } from "./review";
import type { Diagnostic } from "./typst";

/**
 * 提出前検査（#107）。判定は純粋関数で、PDF の読み取りだけが pdf.js に依存する。
 * 容量の 1MB（PDF_MB）は CLI の `--max-size-mb` と共通の値を使う。
 */

export const MAX_SIZE_MB_STORAGE_KEY = "eliss-web:max-size-mb";

export interface PdfFacts {
  pages: number;
  sizeBytes: number;
  /** 本文に「??」が残るページ番号 */
  unresolvedPages: number[];
}

export type PreflightTarget = { thread: ResolvedThread } | { diagnostic: Diagnostic };

export interface PreflightItem {
  label: string;
  /** 移動先が無い項目（開けないファイルなど）は省く */
  target?: PreflightTarget;
}

export interface PreflightCheck {
  id: "compile" | "warnings" | "references" | "open" | "orphaned" | "pages" | "size";
  label: string;
  ok: boolean;
  /** コンパイル中・PDF 検査中など、まだ判定が確定していない中立状態 */
  pending?: boolean;
  detail: string;
  items: PreflightItem[];
}

export interface PreflightInput {
  threads: ResolvedThread[];
  diagnostics: Diagnostic[];
  compiling: boolean;
  /** 読み取り中、または PDF が無ければ undefined */
  pdf?: PdfFacts;
  maxPages?: number;
  /** PDF 容量の上限（MB） */
  maxSizeMb?: number;
  /** 開けるファイル。ここに無い対象へは移動できない */
  paths: readonly string[];
}

/** Typst と LaTeX (retex) の未解決の参照・文献の診断 */
const UNRESOLVED =
  /label .*does not exist|does not exist in the (document|bibliography)|(reference|citation)[^\n]*undefined|undefined (reference|citation)/i;

export function checkPreflight(input: PreflightInput): PreflightCheck[] {
  const { diagnostics, paths, compiling, pdf, maxPages, maxSizeMb } = input;
  const checks: PreflightCheck[] = [];
  const add = (
    id: PreflightCheck["id"],
    label: string,
    ok: boolean,
    detail: string,
    items: PreflightItem[] = [],
    pending?: boolean,
  ) => checks.push({ id, label, ok, ...(pending ? { pending: true } : {}), detail, items });

  const diagnosticItem = (d: Diagnostic): PreflightItem => ({
    label: `${d.path}${d.line ? `:${d.line}` : ""} ${d.message}`.trim(),
    target: paths.includes(d.path) ? { diagnostic: d } : undefined,
  });
  const threadItem = (r: ResolvedThread): PreflightItem => ({
    label: `${r.thread.blocking === true ? t("preflight.blockingTag") : ""}${r.thread.target}:${
      r.position.line
    } ${r.thread.comments[0]?.body ?? ""}`,
    target: paths.includes(r.thread.target) ? { thread: r } : undefined,
  });

  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity !== "error");
  // コンパイル中や失敗の間は、診断や PDF が今の原稿のものとは限らないため OK にしない
  const failedCompile = !compiling && errors.length > 0;
  const stale = compiling
    ? t("preflight.compiling")
    : failedCompile
      ? t("preflight.compileFailed")
      : "";
  add(
    "compile",
    t("preflight.label.compile"),
    !compiling && errors.length === 0,
    compiling ? t("preflight.compiling") : t("preflight.count", { count: errors.length }),
    errors.map(diagnosticItem),
    compiling,
  );
  add(
    "warnings",
    t("preflight.label.warnings"),
    !compiling && warnings.length === 0,
    compiling ? t("preflight.compiling") : t("preflight.count", { count: warnings.length }),
    warnings.map(diagnosticItem),
    compiling,
  );

  const references = [
    ...diagnostics.filter((d) => UNRESOLVED.test(d.message)).map(diagnosticItem),
    ...(pdf?.unresolvedPages ?? []).map((page) => ({
      label: t("preflight.unresolvedPage", { page }),
    })),
  ];
  const referencesUnknown =
    references.length === 0 && (stale || (!pdf && t("preflight.checkingPdf")));
  const referencesPending = references.length === 0 && (compiling || (!failedCompile && !pdf));
  add(
    "references",
    t("preflight.label.references"),
    references.length === 0 && !referencesUnknown,
    referencesUnknown || t("preflight.count", { count: references.length }),
    references,
    referencesPending,
  );

  const open = input.threads.filter((r) => r.status === "open");
  const blocking = open.filter((r) => r.thread.blocking === true);
  add(
    "open",
    t("preflight.label.open"),
    open.length === 0,
    t("preflight.openDetail", { open: open.length, blocking: blocking.length }),
    [...blocking, ...open.filter((r) => r.thread.blocking !== true)].map(threadItem),
  );
  const orphaned = input.threads.filter((r) => r.status === "orphaned");
  add(
    "orphaned",
    t("preflight.label.orphaned"),
    orphaned.length === 0,
    t("preflight.count", { count: orphaned.length }),
    orphaned.map(threadItem),
  );

  const pdfPending = compiling || (!failedCompile && !pdf);
  const unknown = stale || (!pdf && t("preflight.checkingPdf"));
  const over = pdf !== undefined && maxPages !== undefined && pdf.pages > maxPages;
  add(
    "pages",
    t("preflight.label.pages"),
    !unknown && !over,
    unknown ||
      (maxPages === undefined
        ? t("preflight.pages", { pages: pdf!.pages })
        : t("preflight.pagesWithLimit", { pages: pdf!.pages, maxPages })),
    [],
    pdfPending,
  );

  const sizeMb = pdf ? pdf.sizeBytes / PDF_MB : 0;
  const tooBig = maxSizeMb !== undefined && sizeMb > maxSizeMb;
  const size = sizeMb.toFixed(2);
  add(
    "size",
    t("preflight.label.size"),
    !unknown && !tooBig,
    unknown ||
      (maxSizeMb === undefined
        ? t("preflight.size", { size })
        : t("preflight.sizeWithLimit", { size, maxSizeMb })),
    [],
    pdfPending,
  );
  return checks;
}

export function normalizeMaxSizeMb(value: unknown): number | undefined {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) && num > 0 ? num : undefined;
}

export function loadMaxSizeMb(storage: Storage): number | undefined {
  try {
    return normalizeMaxSizeMb(storage.getItem(MAX_SIZE_MB_STORAGE_KEY));
  } catch {
    return undefined;
  }
}

export function saveMaxSizeMb(storage: Storage, value: number | undefined): void {
  try {
    storage.setItem(MAX_SIZE_MB_STORAGE_KEY, String(value ?? ""));
  } catch {
    // 保存できなくても、その回の検査には使える
  }
}

/** PDF のページ数・容量と「??」の残るページ。ビューワとは別に読む */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfFacts> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  // PDF.js は渡したバッファを Worker へ移して空にするため、写しを渡す
  const loading = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const doc = await loading.promise;
    const unresolvedPages: number[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const content = await (await doc.getPage(number)).getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str : "")).join("");
      if (text.includes("??")) unresolvedPages.push(number);
    }
    return { pages: doc.numPages, sizeBytes: bytes.byteLength, unresolvedPages };
  } finally {
    void loading.destroy();
  }
}
