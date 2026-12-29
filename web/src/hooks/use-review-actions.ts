import { createEffect, createMemo, createSignal, flush, type Accessor } from "solid-js";
import { getSelectionRange, type useEditorJump } from "../editor";
import { engineOf } from "../files";
import { t } from "../i18n";
import type { PdfSelection } from "../pdf-selection";
import { locateSelection } from "../pdf-source";
import type { PdfCommenting, PdfHighlight } from "../pdf-viewer";
import {
  acceptSuggestion,
  addReply,
  createThread,
  loadThreads,
  reanchorThread,
  resolveThreads,
  selectionOrSentenceRange,
  serializeThread,
  setThreadStatus,
  threadPath,
  withResolvedPosition,
  type CreateThreadOptions,
  type ReanchorCandidate,
  type ResolvedThread,
  type ReviewTags,
  type ReviewThread,
} from "../review";
import type { Files } from "../files";
import { DEBOUNCE_MS, type ProjectStore } from "./use-project-store";
import type { WorkspaceLayout } from "./use-workspace-layout";

export interface ReviewActionsOptions {
  store: Pick<
    ProjectStore,
    "files" | "setFiles" | "active" | "setActive" | "engine" | "sourcePaths" | "onProjectApplied"
  >;
  workspace: Pick<
    WorkspaceLayout,
    "layout" | "tab" | "setTab" | "isMobile" | "openReview" | "revealEditor"
  >;
  editorJump: ReturnType<typeof useEditorJump>;
  currentAuthor: Accessor<string>;
  reviewSidebar: () => HTMLElement | undefined;
}

/** .review/threads/*.json の読み出しと、コメント・返信・状態変更・再アンカー・Suggestion 採用 */
export function useReviewActions(options: ReviewActionsOptions) {
  const { store, workspace, editorJump, currentAuthor, reviewSidebar } = options;
  const { files, setFiles, active, setActive, engine, sourcePaths } = store;
  const { layout, tab, setTab, isMobile, openReview, revealEditor } = workspace;

  const [selectedThreadId, setSelectedThreadId] = createSignal<string>();
  store.onProjectApplied(() => setSelectedThreadId(undefined));

  // 再アンカー結果の書き戻し。本文の編集に追従して、解決後の位置と状態
  // （孤児化を含む）をスレッド JSON へ反映する。位置・状態が変わらなければ書かないため、
  // 書き戻し自体が次の実行で無限に続くことはない
  createEffect(
    () => files(),
    (snapshot) => {
      const timer = setTimeout(() => {
        const resolved = resolveThreads(loadThreads(snapshot), snapshot);
        const updates: Files = {};
        for (const entry of resolved) {
          const updated = withResolvedPosition(entry);
          if (updated) updates[entry.path] = serializeThread(updated);
        }
        if (Object.keys(updates).length > 0) {
          setFiles({ ...snapshot, ...updates });
        }
      }, DEBOUNCE_MS);
      return () => clearTimeout(timer);
    },
  );

  // .review/threads/*.json をプロジェクトファイルとして読み、現在の本文で解決し直す。
  // 編集のたびにアンカーが追従し、見つからなければ orphaned として表示される
  const resolvedThreads = createMemo(() => resolveThreads(loadThreads(files()), files()));
  const activeThreads = createMemo(() =>
    resolvedThreads().filter((r) => r.thread.target === active()),
  );
  const otherThreadCount = createMemo(
    () => resolvedThreads().filter((r) => r.thread.target !== active()).length,
  );
  const openCount = createMemo(() => resolvedThreads().filter((r) => r.status === "open").length);
  const showReview = () => {
    setTab("comments");
    openReview();
    flush();
    // focus は画面外（狭い画面の縦積み）ならそこまでスクロールもする
    reviewSidebar()?.querySelector<HTMLElement>(".review-panel")?.focus();
  };
  const reviewRanges = createMemo(() =>
    activeThreads()
      .filter((r) => r.range !== null)
      .map((r) => ({
        from: r.range!.start,
        to: r.range!.end,
        threadId: r.thread.id,
        status: r.status,
        selected: selectedThreadId() === r.thread.id,
      })),
  );

  // 選択中のコメントを PDF の上でも示す。reveal は、選び直すたびに見える位置へ戻すための番号
  const [reveal, setReveal] = createSignal(0);

  // focus を false にするのは巡回用。ボタンを続けて押せるようにし、キー入力が選択範囲を上書きしないようにする
  const selectThread = (resolved: ResolvedThread, focus = true) => {
    setSelectedThreadId(resolved.thread.id);
    setReveal((count) => count + 1);
    if (resolved.range) {
      // 添削モードはPDFを読みながら指摘を捌くので、スレッドを選んでもエディタへ移らない
      if (layout().purpose !== "review" || layout().mode !== "preview") revealEditor();
      // スマホのシートから選んだときは、キーボードを出さないようフォーカスを移さない
      const keepFocus = tab() === "comments" && isMobile();
      editorJump.jumpToRange(resolved.range.start, resolved.range.end, focus && !keepFocus);
    }
  };
  const selectThreadById = (threadId: string) => {
    const resolved = activeThreads().find((r) => r.thread.id === threadId);
    if (!resolved) return;
    setTab("comments");
    openReview();
    selectThread(resolved);
    flush();
    reviewSidebar()?.querySelector(`[data-thread-id="${threadId}"]`)?.scrollIntoView?.({
      block: "nearest",
    });
  };

  const addThread = (options: CreateThreadOptions): string | undefined => {
    let thread: ReviewThread;
    try {
      do thread = createThread({ author: currentAuthor(), ...options });
      while (Object.hasOwn(files(), threadPath(thread.id)));
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    const serialized = serializeThread(thread);
    setFiles((prev) => ({ ...prev, [threadPath(thread.id)]: serialized }));
    setSelectedThreadId(thread.id);
    return undefined;
  };

  // 指定の範囲、無ければエディタの選択範囲かカーソル位置の文を対象に、新しいスレッドを足す
  const addReviewComment = (
    body: string,
    target?: { from: number; to: number },
    tags?: ReviewTags,
  ): string | undefined => {
    const view = editorJump.getView();
    if (!view) return t("review.error.editorNotReady");
    const text = view.state.doc.toString();
    const { from, to } = target ?? getSelectionRange(view);
    const range = selectionOrSentenceRange(text, from, to);
    if (range.start >= range.end || text.slice(range.start, range.end).trim() === "") {
      return t("review.error.emptyTarget");
    }
    return addThread({ target: active(), text, ...range, body, tags });
  };

  // PDF 上の選択は、対応する原稿の範囲を探してコメントを付ける
  const locatePdfSelection = ({ text: exact, prefix, suffix }: PdfSelection) =>
    locateSelection(files(), sourcePaths(), { exact, prefix, suffix });
  const pdfCommenting: PdfCommenting = {
    target: (selection) => {
      const found = locatePdfSelection(selection);
      return (
        found && { quote: files()[found.path].slice(found.from, found.to), exact: found.exact }
      );
    },
    onSave: (body, tags, selection) => {
      const found = locatePdfSelection(selection);
      if (!found) {
        return t("review.error.pdfTargetMissing");
      }
      const { path, from, to } = found;
      const problem = addThread({
        target: path,
        text: files()[path],
        start: from,
        end: to,
        body,
        tags,
      });
      if (problem) return problem;
      // コメント欄とエディタは、開いているファイルのコメントだけを示す
      setActive(path);
      flush();
      editorJump.jumpToRange(from, to, false);
      return undefined;
    },
    onEditor: () => {
      revealEditor();
      editorJump.getView()?.focus();
    },
  };
  const pdfHighlight = (): PdfHighlight | undefined => {
    const thread = resolvedThreads().find((r) => r.thread.id === selectedThreadId())?.thread;
    if (!thread || engineOf(thread.target) !== engine()) return undefined;
    const { exact, prefix, suffix } = thread.anchor;
    return { exact, prefix, suffix, reveal: reveal(), tex: thread.target.endsWith(".tex") };
  };

  const updateThread = (resolved: ResolvedThread, next: ReviewThread) => {
    const serialized = serializeThread(next);
    setFiles((prev) => ({ ...prev, [resolved.path]: serialized }));
  };
  const replyToThread = (resolved: ResolvedThread, body: string) =>
    updateThread(resolved, addReply(resolved.thread, body, undefined, currentAuthor()));
  const changeThreadStatus = (resolved: ResolvedThread, status: "open" | "resolved") =>
    updateThread(resolved, setThreadStatus(resolved.thread, status));
  const reanchor = (resolved: ResolvedThread, candidate?: ReanchorCandidate) => {
    const view = editorJump.getView();
    if (!view) return t("review.error.editorNotReady");
    const text = view.state.doc.toString();
    const { from, to } = candidate
      ? { from: candidate.start, to: candidate.end }
      : getSelectionRange(view);
    const quote = text.slice(from, to);
    // 表示後に原稿が変わった候補へは付け直さない
    if (candidate && quote !== candidate.text) return t("review.error.candidateChanged");
    if (quote.trim() === "") return t("review.error.emptySelection");
    const next = reanchorThread(resolved.thread, text, from, to);
    updateThread(resolved, next);
    flush();
    selectThread({ ...resolved, thread: next, status: "open", range: { start: from, end: to } });
    return undefined;
  };
  const [acceptedThreadId, setAcceptedThreadId] = createSignal<string>();
  createEffect(acceptedThreadId, (id) => {
    if (!id) return;
    const timer = setTimeout(() => setAcceptedThreadId(undefined), 1600);
    return () => clearTimeout(timer);
  });
  // 本文の置換と解決を1回の更新にする。再コンパイルは files の変化で走る
  const acceptThreadSuggestion = (resolved: ResolvedThread, suggestion: string) => {
    const target = resolved.thread.target;
    const accepted = acceptSuggestion(resolved, files()[target] ?? "", suggestion);
    if (!accepted) return;
    setFiles((prev) => ({
      ...prev,
      [target]: accepted.text,
      [resolved.path]: serializeThread(accepted.thread),
    }));
    setAcceptedThreadId(resolved.thread.id);
  };

  return {
    selectedThreadId,
    resolvedThreads,
    activeThreads,
    otherThreadCount,
    openCount,
    reviewRanges,
    showReview,
    selectThread,
    selectThreadById,
    addReviewComment,
    pdfCommenting,
    pdfHighlight,
    replyToThread,
    changeThreadStatus,
    reanchor,
    acceptedThreadId,
    acceptThreadSuggestion,
  };
}
