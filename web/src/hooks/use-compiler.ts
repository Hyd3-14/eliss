import { createDeferred, createEffect, createSignal, onSettled } from "solid-js";
import { engineOf, type Engine, type Entry, type Files } from "../files";
import { t } from "../i18n";
import type { CompileState } from "../status";
import { compileTex, type TexProgress } from "../tex";
import { compileToPdf, type CompileOutcome } from "../typst";

export interface CompileInput {
  files: Files;
  entry: Entry;
  projectId?: string;
}

/** コンパイルの要求・実行・結果。Typst と TeX は別々のコンパイラとして、同じエンジンの同時実行だけを避ける */
export function useCompiler(initial: CompileInput) {
  // requested は最新の要求、compileInput は実行中または実行済みの要求
  let requested: CompileInput = initial;
  const [compileInput, setCompileInput] = createSignal(requested);
  const running = new Set<Engine>();
  // 対象を切り替えたが、同じコンパイラが前の対象を処理している間
  const [queued, setQueued] = createSignal(false);
  const [compiling, setCompiling] = createSignal(true);
  const [progress, setProgress] = createSignal<TexProgress>();
  const [pdf, setPdf] = createSignal<{ url: string; bytes: Uint8Array }>();
  // outcome（非同期）を消費する effect が通常の signal へ写し、画面は非同期値を読まない。
  // 画面から直接読むと、初回の描画がコンパイルの完了まで遅れる（#6）
  const [result, setResult] = createSignal<CompileOutcome>();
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

  // 同じコンパイラが実行中なら待ち、終わったときに最新の要求だけを実行する。
  // 途中の要求で結果を捨てると、書き続けている間プレビューが更新されないため
  const startLatest = () => {
    const busy = running.has(engineOf(requested.entry)!);
    setQueued(busy && requested.entry !== compileInput().entry);
    if (requested !== compileInput() && !busy) setCompileInput(requested);
  };

  const triggerCompile = (project: CompileInput) => {
    if (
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
    requested = { files: project.files, entry: project.entry, projectId: project.projectId };
    setCompiling(true);
    startLatest();
  };

  // Solid 2.0 の async な deferred memo。再計算中は直前の結果を保持する
  const outcome = createDeferred(
    async (): Promise<{ input: CompileInput; result: CompileOutcome }> => {
      const input = compileInput();
      const target = engineOf(input.entry)!;
      running.add(target);
      try {
        const result =
          target === "tex"
            ? await compileTex(input.files, {
                entry: input.entry,
                projectId: input.projectId,
                onProgress: (next) => {
                  if (requested.entry === input.entry) setProgress(next);
                },
              })
            : await compileToPdf(input.files, input.entry);
        return { input, result };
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
      const { input, result } = settled;
      startLatest();
      if (input.entry !== requested.entry) return;
      if (input === requested) setCompiling(false);
      setProgress((last) => last && { ...last, endedAt: Date.now() });
      setResult(result);
      if (result.pdf) {
        const url = URL.createObjectURL(
          new Blob([result.pdf as BlobPart], { type: "application/pdf" }),
        );
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        currentUrl = url;
        setPdf({ url, bytes: result.pdf });
      }
    },
  );
  onSettled(() => () => {
    if (currentUrl) URL.revokeObjectURL(currentUrl);
  });

  return {
    triggerCompile,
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
