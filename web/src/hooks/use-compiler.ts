import { createDeferred, createEffect, createSignal, onSettled } from "solid-js";
import {
  compileCacheKey,
  computeCompileHash,
  getDefaultCompileCacheStore,
  normalizeCacheProjectId,
  type CompileCacheStore,
} from "../compile-cache";
import { engineOf, type Engine, type Entry, type Files } from "../files";
import { t } from "../i18n";
import type { CompileState } from "../status";
import { compileTex, type CompileTex, type TexProgress } from "../tex";
import { compileToPdf, type CompileOutcome } from "../typst";

export interface CompileInput {
  files: Files;
  entry: Entry;
  projectId?: string;
  /** true のときはキャッシュを無視して必ず再コンパイルする（手動コンパイル用） */
  force?: boolean;
}

export interface UseCompilerOptions {
  cache?: CompileCacheStore;
  /** true のときは初期入力のコンパイルを保留し、最初の triggerCompile まで待つ */
  deferInitial?: boolean;
  compileTypst?: (files: Files, entry?: string) => Promise<CompileOutcome>;
  compileLatex?: CompileTex;
}

/** コンパイルの要求・実行・結果。Typst と TeX は別々のコンパイラとして、同じエンジンの同時実行だけを避ける */
export function useCompiler(initial: CompileInput, options: UseCompilerOptions = {}) {
  const cache = options.cache ?? getDefaultCompileCacheStore();
  const cacheEnabled = cache.enabled !== false;
  const compileTypst = options.compileTypst ?? compileToPdf;
  const compileLatex = options.compileLatex ?? compileTex;

  // requested は最新の要求、compileInput は実行中または実行済みの要求
  let requested: CompileInput = { ...initial };
  const [compileInput, setCompileInput] = createSignal<CompileInput | undefined>(
    options.deferInitial ? undefined : requested,
  );
  const running = new Set<Engine>();
  // 対象を切り替えたが、同じコンパイラが前の対象を処理している間
  const [queued, setQueued] = createSignal(false);
  const [compiling, setCompiling] = createSignal(true);
  const [progress, setProgress] = createSignal<TexProgress>();
  const [pdf, setPdf] = createSignal<{ url: string; bytes: Uint8Array }>();
  // outcome（非同期）を消費する effect が通常の signal へ写し、画面は非同期値を読まない。
  // 画面から直接読むと、初回の描画がコンパイルの完了まで遅れる（#6）
  const [result, setResult] = createSignal<CompileOutcome>();
  let lastSettled: { input: CompileInput; result: CompileOutcome } | undefined;

  const diagnostics = () => result()?.diagnostics ?? [];
  const compileStage = () => {
    // 終了した実行の経過は一覧のために残るので、実行中の表示には使わない
    const live = progress()?.endedAt === undefined ? progress() : undefined;
    if (live?.stage === "download") return t("compile.downloading");
    const started = live?.steps.some((step) => step.kind !== "engine");
    return result() || started ? t("compile.compiling") : t("compile.loading");
  };
  const compileState = (): CompileState => {
    if (compiling()) return queued() ? "waiting" : "running";
    return result()?.hasError ? "error" : "success";
  };
  /** 今回のコンパイルで PDF が生成されず、直前の成功 PDF を保持している状態 */
  const isStalePdf = () => compileState() === "error" && !result()?.pdf && Boolean(pdf());
  const statusText = () => {
    if (compiling()) return queued() ? t("compile.waiting") : compileStage();
    if (!result()?.hasError) return t("compile.success");
    const errors = diagnostics().filter((d) => d.severity === "error").length;
    return errors > 0 ? t("compile.errorCount", { count: errors }) : t("compile.errorGeneric");
  };

  const persistCacheIfValid = (input: CompileInput, outcomeResult: CompileOutcome) => {
    if (!cacheEnabled) return;
    if (!outcomeResult.pdf || outcomeResult.pdf.byteLength === 0 || outcomeResult.hasError) return;
    const target = engineOf(input.entry);
    if (!target) return;
    const projectId = input.projectId;
    void computeCompileHash(input.files, input.entry, target).then((hash) => {
      if (!hash) return;
      return cache.put({
        key: compileCacheKey(projectId, input.entry),
        projectId: normalizeCacheProjectId(projectId),
        entry: input.entry,
        engine: target,
        hash,
        pdf: outcomeResult.pdf!,
        diagnostics: outcomeResult.diagnostics,
        hasError: outcomeResult.hasError,
        updatedAt: Date.now(),
      });
    });
  };

  // 同じコンパイラが実行中なら待ち、終わったときに最新の要求だけを実行する。
  // 途中の要求で結果を捨てると、書き続けている間プレビューが更新されないため
  const startLatest = () => {
    const busy = running.has(engineOf(requested.entry)!);
    const current = compileInput();
    setQueued(busy && current !== undefined && requested.entry !== current.entry);
    if (requested !== current && !busy) setCompileInput(requested);
  };

  const triggerCompile = (project: CompileInput) => {
    if (
      !project.force &&
      compileInput() !== undefined &&
      project.files === requested.files &&
      project.entry === requested.entry &&
      project.projectId === requested.projectId
    ) {
      return;
    }
    if (project.entry !== requested.entry) {
      // もう一方の原稿の PDF と診断を、切り替え後の結果に見せない
      setResult(undefined);
      setProgress(undefined);
      setPdf(undefined);
    }
    requested = {
      files: project.files,
      entry: project.entry,
      projectId: project.projectId,
      force: project.force,
    };
    setCompiling(true);
    startLatest();
  };

  /**
   * 初期表示の projectId が未確定だったときに、IndexedDB 復元で確定した ID を引き継ぐ。
   * 実行中なら同一オブジェクトの projectId を更新し、完了済みなら同じ結果を確定 ID 側にも保存する。
   */
  const adoptProjectId = (projectId: string) => {
    if (requested.projectId === projectId) return;
    const prevProjectId = requested.projectId;
    requested.projectId = projectId;
    if (prevProjectId !== undefined) return;
    if (lastSettled && lastSettled.input === requested) {
      persistCacheIfValid(requested, lastSettled.result);
    }
  };

  // Solid 2.0 の async な deferred memo。再計算中は直前の結果を保持する
  const outcome = createDeferred(
    async (): Promise<{ input: CompileInput; result: CompileOutcome } | undefined> => {
      const input = compileInput();
      if (!input) return undefined;
      const target = engineOf(input.entry)!;
      let hash: string | undefined;

      if (cacheEnabled) {
        hash = await computeCompileHash(input.files, input.entry, target);
        if (hash && !input.force) {
          try {
            const cached = await cache.get(compileCacheKey(input.projectId, input.entry));
            if (cached && cached.hash === hash && cached.engine === target) {
              return {
                input,
                result: {
                  pdf: cached.pdf,
                  diagnostics: cached.diagnostics,
                  hasError: cached.hasError,
                },
              };
            }
          } catch {
            // キャッシュ読み込みに失敗しても通常コンパイルへフォールバックする
          }
        }
      }

      running.add(target);
      try {
        const compiled =
          target === "tex"
            ? await compileLatex(input.files, {
                entry: input.entry,
                projectId: input.projectId,
                onProgress: (next) => {
                  if (requested.entry === input.entry) setProgress(next);
                },
              })
            : await compileTypst(input.files, input.entry);
        if (
          cacheEnabled &&
          hash &&
          compiled.pdf &&
          compiled.pdf.byteLength > 0 &&
          !compiled.hasError
        ) {
          void cache
            .put({
              key: compileCacheKey(input.projectId, input.entry),
              projectId: normalizeCacheProjectId(input.projectId),
              entry: input.entry,
              engine: target,
              hash,
              pdf: compiled.pdf,
              diagnostics: compiled.diagnostics,
              hasError: compiled.hasError,
              updatedAt: Date.now(),
            })
            .catch(() => {});
        }
        return { input, result: compiled };
      } finally {
        running.delete(target);
        // 実行中に対象のエンジンが変わった結果は下の effect に届かないため、ここで次を始める
        if (compileInput() !== input) startLatest();
      }
    },
  );

  let currentUrl: string | undefined;
  createEffect(
    () => outcome(),
    (settled) => {
      if (!settled) return;
      const { input, result: settledResult } = settled;
      lastSettled = settled;
      startLatest();
      if (input.entry !== requested.entry) return;
      if (input === requested) setCompiling(false);
      setProgress((last) => last && { ...last, endedAt: Date.now() });
      setResult(settledResult);
      if (settledResult.pdf) {
        const url = URL.createObjectURL(
          new Blob([settledResult.pdf as BlobPart], { type: "application/pdf" }),
        );
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        currentUrl = url;
        setPdf({ url, bytes: settledResult.pdf });
      }
    },
  );
  onSettled(() => () => {
    if (currentUrl) URL.revokeObjectURL(currentUrl);
  });

  return {
    triggerCompile,
    adoptProjectId,
    /** 最新の要求。再代入される値なので、値ではなく関数として渡す */
    requested: () => requested,
    compiling,
    progress,
    pdf,
    diagnostics,
    compileStage,
    compileState,
    isStalePdf,
    statusText,
  };
}

export type Compiler = ReturnType<typeof useCompiler>;
