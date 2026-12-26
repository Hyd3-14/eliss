import {
  createDeferred,
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onSettled,
  Show,
} from "solid-js";
import { locateText, outlineOf, replaceInFiles, searchFiles, type Hit } from "./assist";
import { CommandPalette, Outline, SearchPanel, type Command } from "./assist-panels";
import { DiagnosticsPanel, Editor, getSelectionRange, useEditorJump } from "./editor";
import { FileTree } from "./file-tree";
import {
  applyLocale,
  loadLocale,
  LocaleProvider,
  saveLocale,
  setLocale,
  t,
  type Locale,
  type MessageKey,
} from "./i18n";
import { ImagePreview } from "./image-preview";
import { Icon } from "./icons";
import {
  LAYOUT_STORAGE_KEY,
  LIMITS,
  loadLayout,
  MOBILE_QUERY,
  PURPOSES,
  PurposeSwitch,
  ResizeHandle,
  SidebarToggle,
  switchPurpose,
  TabBar,
  type Layout,
  type Purpose,
  type Tab,
  type ViewMode,
} from "./layout";
import {
  engineOf,
  entryFor,
  imageTypeOf,
  LEGACY_STORAGE_KEY,
  loadProject,
  MAIN_FILE,
  mainFileOf,
  saveProject,
  STORAGE_KEY,
  TEX_MAIN_FILE,
  type Engine,
  type Entry,
  type Files,
  type Project,
} from "./files";
import {
  createProjectFromTemplate,
  deleteProject,
  ensureInitialProjects,
  listProjects,
  openProject,
  readActiveProjectId,
  renameProject,
  saveProjectRecord,
  writeActiveProjectId,
  type ProjectRecord,
  type TemplateId,
} from "./projects";
import { ProjectsView } from "./projects-view";
import type { PdfSelection } from "./pdf-selection";
import { locateSelection } from "./pdf-source";
import { PdfViewer, type PdfCommenting, type PdfHighlight } from "./pdf-viewer";
import type { PreflightTarget } from "./preflight";
import { PreflightDialog } from "./preflight-dialog";
import {
  acceptSuggestion,
  addReply,
  createThread,
  DEFAULT_AUTHOR,
  loadThreads,
  reanchorThread,
  renameFile,
  resolveThreads,
  sampleThread,
  selectionOrSentenceRange,
  serializeThread,
  setThreadStatus,
  threadPath,
  withResolvedPosition,
  type ReanchorCandidate,
  type CreateThreadOptions,
  type ResolvedThread,
  type ReviewTags,
  type ReviewThread,
} from "./review";
import { ReviewPanel } from "./review-panel";
import {
  CompileStatus,
  EngineBadge,
  OpenCommentsButton,
  SaveStatus,
  type CompileState,
  type SaveState,
} from "./status";
import texSampleSource from "./sample.tex?raw";
import sampleSource from "./sample.typ?raw";
import { applyEditorSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { SettingsDialog } from "./settings-dialog";
import { compileTex, type TexProgress } from "./tex";
import { applyTheme, loadTheme, nextTheme, saveTheme, THEME_ICON, type Theme } from "./theme";
import { compileToPdf, type CompileOutcome, type Diagnostic } from "./typst";
import "./styles.css";

const DEBOUNCE_MS = 400;

interface CompileInput {
  files: Files;
  entry: Entry;
}

const THEME_KEY: Record<Theme, MessageKey> = {
  light: "theme.light",
  dark: "theme.dark",
  navy: "theme.navy",
};

function progressDetail(progress: TexProgress): string {
  if (progress.stage === "download") return progress.file?.split("/").pop() ?? "";
  if (progress.note) return progress.note;
  return [
    progress.pass && t("compile.progressPass", { pass: progress.pass }),
    progress.pages && t("compile.progressPages", { pages: progress.pages }),
    progress.file,
  ]
    .filter(Boolean)
    .join(" ");
}

export function App() {
  // 表示言語の初期値は保存済みの選択、無ければブラウザ言語（#143）
  const initialLocale = loadLocale(localStorage);
  applyLocale(initialLocale);
  const [appLocale, setAppLocale] = createSignal<Locale>(initialLocale);
  const chooseLocale = (next: Locale) => {
    setAppLocale(next);
    setLocale(next);
    applyLocale(next);
    try {
      saveLocale(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };
  createEffect(
    () => appLocale(),
    (next) => {
      setLocale(next);
      applyLocale(next);
    },
  );

  // テーマの初期値は保存済みの選択、無ければ OS 設定（#50）
  const initialTheme = loadTheme(localStorage);
  applyTheme(initialTheme);
  const [theme, setTheme] = createSignal<Theme>(initialTheme);
  const chooseTheme = (next: Theme) => {
    setTheme(next);
    try {
      saveTheme(localStorage, next);
    } catch {
      // 保存できなくても、画面の切り替え自体は止めない
    }
  };
  const toggleTheme = () => chooseTheme(nextTheme(theme()));

  const initialSettings = loadSettings(localStorage);
  applyEditorSettings(initialSettings);
  const [settings, setSettings] = createSignal<Settings>(initialSettings);
  const updateSettings = (patch: Partial<Settings>) =>
    setSettings((prev) => ({ ...prev, ...patch }));
  createEffect(
    () => settings(),
    (next) => {
      applyEditorSettings(next);
      try {
        saveSettings(localStorage, next);
      } catch {
        // 保存できなくても、画面の切り替え自体は止めない
      }
    },
  );
  const currentAuthor = () => settings().author.trim() || DEFAULT_AUTHOR;

  const [layout, setLayout] = createSignal<Layout>(loadLayout(localStorage));
  const [treeAutoCollapsed, setTreeAutoCollapsed] = createSignal(false);
  const updateLayout = (patch: Partial<Layout>) => setLayout((prev) => ({ ...prev, ...patch }));
  const isMobile = () => window.matchMedia?.(MOBILE_QUERY).matches ?? false;
  const toggleTree = () => {
    setTreeAutoCollapsed(false);
    updateLayout({ treeOpen: !layout().treeOpen });
  };
  const openReview = () => {
    if (!isMobile() && layout().treeOpen) {
      setTreeAutoCollapsed(true);
      updateLayout({ reviewOpen: true, treeOpen: false });
      return;
    }
    updateLayout({ reviewOpen: true });
  };
  const closeReview = () => {
    if (treeAutoCollapsed()) {
      setTreeAutoCollapsed(false);
      updateLayout({ reviewOpen: false, treeOpen: true });
      return;
    }
    updateLayout({ reviewOpen: false });
  };
  const toggleReview = () => {
    if (layout().reviewOpen) closeReview();
    else openReview();
  };
  const changePurpose = (purpose: Purpose) => {
    const prev = layout();
    if (purpose === "review" && prev.purpose !== "review" && prev.treeOpen && !isMobile()) {
      setTreeAutoCollapsed(true);
    } else if (purpose !== "review") {
      setTreeAutoCollapsed(false);
    }
    setLayout((current) => switchPurpose(current, purpose));
  };
  createEffect(
    () => layout(),
    (next) => {
      try {
        localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 保存できなくても、画面の配置の変更は止めない
      }
    },
  );
  const treeSide = () => (layout().swapped ? "right" : "left");
  const reviewSide = () => (layout().swapped ? "left" : "right");
  let editorColumn: HTMLDivElement | undefined = undefined;
  let previewPane: HTMLDivElement | undefined = undefined;
  const percentPx = () =>
    ((editorColumn?.offsetWidth ?? 0) + (previewPane?.offsetWidth ?? 0)) / 100;
  const [tab, setTab] = createSignal<Tab>("edit");
  // エディタへ移動する操作は、エディタが見えない表示では先に見える状態へ戻す。
  // コメントタブはシートの上にエディタが見えるので切り替えない
  const revealEditor = () => {
    if (layout().mode === "preview") updateLayout({ mode: "split" });
    if (tab() === "files" || tab() === "preview") setTab("edit");
    flush();
  };

  const urlParams = new URLSearchParams(window.location.search);
  const initialView: "editor" | "projects" =
    urlParams.get("view") === "projects" ? "projects" : "editor";
  const [view, setView] = createSignal<"editor" | "projects">(initialView);
  const [projects, setProjects] = createSignal<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = createSignal<string | undefined>(
    readActiveProjectId(localStorage),
  );

  const initial = loadProject(localStorage, sampleSource);
  // 初回だけサンプルのコメントを .review/threads/ のファイルとして種付けする。
  // 保存済みのプロジェクトでは勝手に足さない（消したサンプルを復活させないため）
  const isFresh =
    localStorage.getItem(STORAGE_KEY) === null && localStorage.getItem(LEGACY_STORAGE_KEY) === null;
  const sample = isFresh ? sampleThread(initial.files[MAIN_FILE] ?? "") : null;
  const initialFiles: Files = sample
    ? { ...initial.files, [sample.path]: serializeThread(sample.thread) }
    : initial.files;
  // 原稿の状態はこの3つだけ。コンパイラ層は files と entry を、エディタは active のファイルを見る
  const [files, setFiles] = createSignal<Files>(initialFiles);
  const [active, setActive] = createSignal(initial.active);
  const [entry, setEntry] = createSignal<Entry>(initial.entry ?? MAIN_FILE);
  // requested は最新の要求、compileInput は実行中または実行済みの要求
  let requested: CompileInput = { files: initialFiles, entry: initial.entry ?? MAIN_FILE };
  const [compileInput, setCompileInput] = createSignal(requested);
  const running = new Set<Engine>();
  // 対象を切り替えたが、同じコンパイラが前の対象を処理している間
  const [queued, setQueued] = createSignal(false);
  const engine = () => engineOf(entry())!;
  const [selectedThreadId, setSelectedThreadId] = createSignal<string>();
  const [compiling, setCompiling] = createSignal(true);
  const [progress, setProgress] = createSignal<TexProgress>();
  const [saveState, setSaveState] = createSignal<SaveState>("saved");
  const [pdf, setPdf] = createSignal<{ url: string; bytes: Uint8Array }>();
  // outcome（非同期）を消費する effect が通常の signal へ写し、画面は非同期値を読まない。
  // 画面から直接読むと、初回の描画がコンパイルの完了まで遅れる（#6）
  const [result, setResult] = createSignal<CompileOutcome>();
  const diagnostics = () => result()?.diagnostics ?? [];
  const compileStage = () => {
    if (progress()?.stage === "download") return t("compile.downloading");
    return result() || progress() ? t("compile.compiling") : t("compile.loading");
  };
  const compileState = (): CompileState => {
    if (compiling()) return queued() ? "waiting" : "running";
    return result()?.hasError ? "error" : "success";
  };
  const statusText = () => {
    if (compiling()) return queued() ? t("compile.waiting") : compileStage();
    if (!result()?.hasError) return t("compile.success");
    const errors = diagnostics().filter((d) => d.severity === "error").length;
    return errors > 0 ? t("compile.errorCount", { count: errors }) : t("compile.errorGeneric");
  };
  const editorJump = useEditorJump();

  // 切り替えの反映先は html の data-theme 属性だけ。色は CSS 変数が拾う
  createEffect(
    () => theme(),
    (next) => {
      applyTheme(next);
    },
  );

  // 同じコンパイラが実行中なら待ち、終わったときに最新の要求だけを実行する。
  // 途中の要求で結果を捨てると、書き続けている間プレビューが更新されないため
  const startLatest = () => {
    const busy = running.has(engineOf(requested.entry)!);
    setQueued(busy && requested.entry !== compileInput().entry);
    if (requested !== compileInput() && !busy) setCompileInput(requested);
  };

  const triggerCompile = (project: CompileInput) => {
    if (project.files === requested.files && project.entry === requested.entry) return;
    if (project.entry !== requested.entry) {
      // もう一方の原稿の PDF と診断を、切り替え後の結果に見せない
      setResult(undefined);
      setProgress(undefined);
      setPdf(undefined);
    }
    requested = { files: project.files, entry: project.entry };
    setCompiling(true);
    startLatest();
  };

  const persistProject = (project: Project, projectId = activeProjectId()) => {
    if (Object.hasOwn(project.files, MAIN_FILE)) {
      saveProject(localStorage, project);
    }
    if (projectId) {
      void saveProjectRecord(projectId, project);
    }
  };

  const applyProjectRecord = (record: ProjectRecord) => {
    const nextEntry = record.project.entry ?? record.project.active;
    setActiveProjectId(record.id);
    writeActiveProjectId(localStorage, record.id);
    setSelectedThreadId(undefined);
    setFiles({ ...record.project.files });
    setActive(record.project.active);
    setEntry(nextEntry);
    triggerCompile({ files: record.project.files, entry: nextEntry });
  };

  const syncUrl = (nextView: "editor" | "projects", projectId?: string) => {
    const url = new URL(window.location.href);
    if (nextView === "projects") {
      url.searchParams.set("view", "projects");
      url.searchParams.delete("project");
    } else {
      url.searchParams.delete("view");
      if (projectId) url.searchParams.set("project", projectId);
      else url.searchParams.delete("project");
    }
    window.history.pushState({}, "", url.toString());
  };

  const openProjectsView = () => {
    const currentId = activeProjectId();
    if (currentId) {
      persistProject({ files: files(), active: active(), entry: entry() }, currentId);
    }
    syncUrl("projects");
    setView("projects");
    void listProjects().then(setProjects);
  };

  const handleOpenProject = async (id: string) => {
    const opened = await openProject(id);
    if (!opened) return;
    applyProjectRecord(opened);
    syncUrl("editor", opened.id);
    setView("editor");
    setProjects(await listProjects());
  };

  const handleCreateProject = async (templateId: TemplateId, title: string) => {
    const created = await createProjectFromTemplate(templateId, {
      title,
      locale: appLocale(),
    });
    applyProjectRecord(created);
    syncUrl("editor", created.id);
    setView("editor");
    setProjects(await listProjects());
  };

  const handleRenameProject = async (id: string, title: string) => {
    const updated = await renameProject(id, title);
    if (!updated) return;
    setProjects(await listProjects());
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    const remaining = await listProjects();
    setProjects(remaining);
    if (activeProjectId() === id) {
      const next = remaining[0];
      if (next) {
        applyProjectRecord(next);
      } else {
        setActiveProjectId(undefined);
        writeActiveProjectId(localStorage, undefined);
      }
    }
  };

  let projectsInitialized = false;
  createEffect(
    () => undefined,
    () => {
      if (projectsInitialized) return;
      projectsInitialized = true;
      void ensureInitialProjects(localStorage, sampleSource, "Eliss サンプル原稿", {
        seedFiles: () => initialFiles,
      }).then((list) => {
        setProjects(list);
        const requestedId = new URLSearchParams(window.location.search).get("project");
        const preferredId = requestedId ?? readActiveProjectId(localStorage);
        const matched = preferredId ? list.find((item) => item.id === preferredId) : undefined;
        if (requestedId && matched) {
          applyProjectRecord(matched);
          return;
        }
        const resolvedId = matched?.id ?? list[0]?.id;
        if (resolvedId) {
          setActiveProjectId(resolvedId);
          writeActiveProjectId(localStorage, resolvedId);
        }
      });

      const onPopState = () => {
        const params = new URLSearchParams(window.location.search);
        if (params.get("view") === "projects") {
          setView("projects");
          void listProjects().then(setProjects);
          return;
        }
        const nextId = params.get("project");
        if (nextId && nextId !== activeProjectId()) {
          void openProject(nextId).then((opened) => {
            if (opened) applyProjectRecord(opened);
            setView("editor");
          });
          return;
        }
        setView("editor");
      };
      window.addEventListener("popstate", onPopState);
      return () => window.removeEventListener("popstate", onPopState);
    },
  );

  const runManualCompile = () => {
    const project = { files: files(), active: active(), entry: entry() };
    try {
      persistProject(project);
      setSaveState("saved");
    } catch {
      setSaveState("failed");
    }
    triggerCompile({ files: project.files, entry: project.entry });
  };

  // 入力を debounce して保存（IndexedDB / localStorage）と（自動モードなら）再コンパイルへ流す
  // Solid 2.0 の createEffect は compute（追跡側）と apply（副作用側）の分割形式。
  // apply の戻り値が cleanup になり、次の apply の前と破棄時にタイマーを止める
  createEffect(
    () => ({ files: files(), active: active(), entry: entry() }),
    (project) => {
      setSaveState("saving");
      const timer = setTimeout(() => {
        try {
          persistProject(project);
          setSaveState("saved");
        } catch {
          // 容量超過などで保存できなくても、プレビューの更新は止めない
          setSaveState("failed");
        }
        // ファイルの切り替えだけなら再コンパイルしない（compiling が戻らなくなる）
        if (project.files === requested.files && project.entry === requested.entry) return;
        // 手動モードでは編集中に自動コンパイルしない（対象ファイル切り替えのみ再コンパイル）
        if (settings().compileMode === "manual" && project.entry === requested.entry) return;
        triggerCompile({ files: project.files, entry: project.entry });
      }, DEBOUNCE_MS);
      return () => clearTimeout(timer);
    },
  );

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

  const paths = createMemo(() => Object.keys(files()));
  const targets = createMemo(() => {
    const rank = (path: string) => [MAIN_FILE, TEX_MAIN_FILE].indexOf(path) >>> 0;
    const all = paths().filter((path) => engineOf(path));
    if (!all.includes(TEX_MAIN_FILE)) all.push(TEX_MAIN_FILE);
    return all.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  });
  // PDF の文字列に対応する原稿を探すファイル。開いているファイル、対象の順に優先する
  const sourcePaths = () =>
    [active(), entry(), ...paths()].filter(
      (path, i, all) =>
        engineOf(path) === engine() && Object.hasOwn(files(), path) && all.indexOf(path) === i,
    );
  const pdfName = () =>
    entry()
      .replace(/^.*\//, "")
      .replace(/\.[^.]*$/, ".pdf");
  const activeIsImage = () => imageTypeOf(active()) !== undefined;
  // JSX の中の三項演算子は memo になり、onSettled の中の読み出しで例外になるため関数にする
  const editorText = () => {
    if (activeIsImage()) return "";
    return files()[active()] ?? "";
  };
  const activeDiagnostics = createMemo(() => diagnostics().filter((d) => d.path === active()));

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
  let reviewSidebar: HTMLDivElement | undefined = undefined;
  const showReview = () => {
    setTab("comments");
    openReview();
    flush();
    // focus は画面外（狭い画面の縦積み）ならそこまでスクロールもする
    reviewSidebar?.querySelector<HTMLElement>(".review-panel")?.focus();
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
    reviewSidebar?.querySelector(`[data-thread-id="${threadId}"]`)?.scrollIntoView?.({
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
  // 選択中のコメントを PDF の上でも示す。reveal は、選び直すたびに見える位置へ戻すための番号
  const [reveal, setReveal] = createSignal(0);
  const pdfHighlight = (): PdfHighlight | undefined => {
    const thread = resolvedThreads().find((r) => r.thread.id === selectedThreadId())?.thread;
    if (!thread || engineOf(thread.target) !== engine()) return undefined;
    const { exact, prefix, suffix } = thread.anchor;
    return { exact, prefix, suffix, reveal: reveal() };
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

  const updateActiveFile = (value: string) => {
    const path = active();
    setFiles((prev) => ({ ...prev, [path]: value }));
  };
  const openFile = (path: string) => {
    setActive(path);
    setEntry(entryFor(path, files(), entry()));
    setTab("edit");
  };
  const addFile = (path: string, source = "") => {
    setFiles((prev) => ({ ...prev, [path]: source }));
    // openFile が追加後の files を読めるようにする
    flush();
    openFile(path);
  };
  // 対象は、開いているファイルとは別に選べる。main.tex だけは無ければサンプルから作る
  const selectEntry = (next: Entry) => {
    if (!Object.hasOwn(files(), next)) addFile(next, texSampleSource);
    setEntry(next);
  };
  /** 消えた対象の代わり。同じエンジンの main が無ければ main.typ */
  const fallbackEntry = (gone: Entry, rest: Files) => {
    const main = mainFileOf(engineOf(gone)!);
    return Object.hasOwn(rest, main) ? main : MAIN_FILE;
  };
  const deleteFile = (path: string) => {
    if (path === MAIN_FILE || !confirm(t("tree.confirmDeleteFile", { path }))) return;
    const { [path]: _removed, ...rest } = files();
    setFiles(rest);
    const nextEntry = path === entry() ? fallbackEntry(path, rest) : entry();
    setEntry(nextEntry);
    if (active() === path) setActive(nextEntry);
  };
  const renamePath = (from: string, to: string) => {
    const wasActive = active() === from;
    const wasEntry = entry() === from;
    setFiles((prev) => renameFile(prev, from, to));
    if (wasActive) setActive(to);
    flush();
    if (wasEntry) setEntry(engineOf(to) ? to : fallbackEntry(from, files()));
    else if (wasActive) setEntry(entryFor(to, files(), entry()));
  };
  const duplicateFile = (from: string, to: string) => {
    const content = files()[from];
    if (content === undefined) return;
    setFiles((prev) => ({ ...prev, [to]: content }));
    flush();
    openFile(to);
  };
  const renameFolder = (from: string, to: string) => {
    const prefix = `${from}/`;
    const targets = Object.keys(files()).filter((path) => path.startsWith(prefix));
    if (targets.length === 0) return;
    const mapPath = (path: string) =>
      path.startsWith(prefix) ? `${to}/${path.slice(prefix.length)}` : path;
    const prevActive = active();
    const prevEntry = entry();
    setFiles((prev) => {
      let next = prev;
      for (const path of targets) {
        next = renameFile(next, path, mapPath(path));
      }
      return next;
    });
    if (prevActive.startsWith(prefix)) setActive(mapPath(prevActive));
    if (prevEntry.startsWith(prefix)) setEntry(mapPath(prevEntry));
  };
  const deleteFolder = (folderPath: string) => {
    const prefix = `${folderPath}/`;
    const targets = Object.keys(files()).filter((path) => path.startsWith(prefix));
    if (targets.length === 0) return true;
    if (targets.includes(MAIN_FILE)) return false;
    if (!confirm(t("tree.confirmDeleteFolder", { path: folderPath, count: targets.length })))
      return false;
    const rest = Object.fromEntries(
      Object.entries(files()).filter(([path]) => !path.startsWith(prefix)),
    );
    setFiles(rest);
    const prevEntry = entry();
    const nextEntry = prevEntry.startsWith(prefix) ? fallbackEntry(prevEntry, rest) : prevEntry;
    setEntry(nextEntry);
    if (active().startsWith(prefix)) setActive(nextEntry);
    return true;
  };
  const selectDiagnostic = (d: Diagnostic) => {
    if (d.path !== active()) {
      // 削除済みなど、開けないファイルの診断では、開いているファイルの上へ移動しない
      if (!Object.hasOwn(files(), d.path)) return;
      setActive(d.path);
      // エディタが対象ファイルを開き直してから移動する
      flush();
    }
    revealEditor();
    editorJump.jump(d);
  };

  // 開いているファイルを切り替えて、その範囲を選ぶ
  const goTo = (path: string, from: number, to: number) => {
    if (path !== active()) {
      setActive(path);
      flush();
    }
    revealEditor();
    editorJump.jumpToRange(from, to);
  };

  const outline = createMemo(() => outlineOf(active(), editorText()));

  const [searching, setSearching] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const results = createMemo(() => (searching() ? searchFiles(files(), query()) : []));
  let treeSidebar: HTMLDivElement | undefined = undefined;
  const showTreeSidebar = (search: boolean) => {
    setSearching(search);
    setTab("files");
    updateLayout({ treeOpen: true });
    flush();
    treeSidebar?.querySelector<HTMLElement>(search ? ".search-query" : ".outline-item")?.focus();
  };
  const replaceAll = (replacement: string, targetPaths: string[]) => {
    // 開いていないファイルの置換は元に戻せないため、先に確かめる
    const message = t("search.confirmReplace", {
      count: targetPaths.length,
      query: query(),
      replacement,
    });
    if (!confirm(message)) return;
    const updates = replaceInFiles(files(), query(), replacement, targetPaths);
    setFiles((prev) => ({ ...prev, ...updates }));
  };

  // SyncTeX 相当の対応表は無いため、文字列の一致で探す
  const jumpToSource = (text: string) => {
    const found = locateText(files(), sourcePaths(), text);
    if (found) goTo(found.path, found.from, found.to);
  };

  const [paletteOpen, setPaletteOpen] = createSignal(false);
  let focusBeforePalette: HTMLElement | null = null;
  const openPalette = () => {
    if (paletteOpen()) return;
    focusBeforePalette = document.activeElement as HTMLElement | null;
    setPaletteOpen(true);
  };
  const closePalette = () => {
    if (!paletteOpen()) return;
    setPaletteOpen(false);
    flush();
    focusBeforePalette?.focus();
  };
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  let focusBeforeSettings: HTMLElement | null = null;
  const openSettings = () => {
    if (settingsOpen()) return;
    focusBeforeSettings = document.activeElement as HTMLElement | null;
    setSettingsOpen(true);
  };
  const closeSettings = () => {
    if (!settingsOpen()) return;
    setSettingsOpen(false);
    flush();
    focusBeforeSettings?.focus();
  };
  const [preflightOpen, setPreflightOpen] = createSignal(false);
  const maxPages = () => settings().maxPages;
  const changeMaxPages = (value: number | undefined) => {
    updateSettings({ maxPages: value });
  };
  const selectPreflightTarget = (target: PreflightTarget) => {
    setPreflightOpen(false);
    flush();
    if ("diagnostic" in target) {
      selectDiagnostic(target.diagnostic);
      return;
    }
    const { thread } = target.thread;
    if (thread.target !== active()) {
      setActive(thread.target);
      flush();
    }
    selectThreadById(thread.id);
  };
  const jumpToFirstError = () => {
    const first = diagnostics().find((d) => d.severity === "error") ?? diagnostics()[0];
    if (first) selectDiagnostic(first);
  };

  const [overflowOpen, setOverflowOpen] = createSignal(false);
  let overflowContainer: HTMLDivElement | undefined = undefined;
  let overflowButton: HTMLButtonElement | undefined = undefined;
  const closeOverflow = (restoreFocus = false) => {
    if (!overflowOpen()) return;
    setOverflowOpen(false);
    if (restoreFocus) {
      flush();
      overflowButton?.focus();
    }
  };
  onSettled(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!overflowOpen()) return;
      if (overflowContainer && !overflowContainer.contains(event.target as Node)) {
        closeOverflow(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && overflowOpen()) {
        event.preventDefault();
        closeOverflow(true);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  const VIEW_MODES: ReadonlyArray<{ mode: ViewMode; key: MessageKey }> = [
    { mode: "editor", key: "viewMode.editor" },
    { mode: "split", key: "viewMode.split" },
    { mode: "preview", key: "viewMode.preview" },
  ];

  let downloadLink: HTMLAnchorElement | undefined = undefined;
  const commands = (): Command[] => [
    { label: t("palette.cmd.search"), keys: "Ctrl+Shift+F", run: () => showTreeSidebar(true) },
    { label: t("palette.cmd.outline"), run: () => showTreeSidebar(false) },
    {
      label: layout().treeOpen ? t("palette.cmd.closeTree") : t("palette.cmd.openTree"),
      run: toggleTree,
    },
    {
      label: t("palette.cmd.swap"),
      run: () => updateLayout({ swapped: !layout().swapped }),
    },
    ...targets().map((path) => ({
      label: t("palette.cmd.target", { path }),
      run: () => selectEntry(path),
    })),
    {
      label: t("theme.switchTo", { theme: t(THEME_KEY[nextTheme(theme())]) }),
      run: toggleTheme,
    },
    ...PURPOSES.map((item, i) => ({
      label: t("palette.cmd.purpose", { label: t(item.key) }),
      keys: `Ctrl+Shift+${i + 1}`,
      run: () => changePurpose(item.purpose),
    })),
    {
      label: t("palette.cmd.viewMode", { label: t("viewMode.editor") }),
      run: () => updateLayout({ mode: "editor" }),
    },
    {
      label: t("palette.cmd.viewMode", { label: t("viewMode.split") }),
      run: () => updateLayout({ mode: "split" }),
    },
    {
      label: t("palette.cmd.viewMode", { label: t("viewMode.preview") }),
      run: () => updateLayout({ mode: "preview" }),
    },
    { label: t("palette.cmd.showReview"), run: showReview },
    ...(layout().reviewOpen ? [{ label: t("palette.cmd.closeReview"), run: closeReview }] : []),
    { label: t("palette.cmd.savePdf"), run: () => downloadLink?.click() },
    { label: t("palette.cmd.preflight"), run: () => setPreflightOpen(true) },
    { label: t("palette.cmd.manualCompile"), keys: "Ctrl+S", run: runManualCompile },
    { label: t("palette.cmd.projects"), run: openProjectsView },
    { label: t("palette.cmd.openSettings"), keys: "Ctrl+,", run: openSettings },
  ];
  const onShortcut = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (!event.shiftKey) {
      if (event.key === ",") {
        openSettings();
        event.preventDefault();
      } else if (event.key.toLowerCase() === "s") {
        runManualCompile();
        event.preventDefault();
      }
      return;
    }
    const key = event.key.toLowerCase();
    // Shift を押した数字キーの key は記号になるため、code で見る
    const purpose = PURPOSES[["Digit1", "Digit2", "Digit3"].indexOf(event.code)]?.purpose;
    if (purpose) changePurpose(purpose);
    else if (key === "p") openPalette();
    else if (key === "f") showTreeSidebar(true);
    else return;
    event.preventDefault();
  };
  onSettled(() => {
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  });

  let currentUrl: string | undefined;
  createEffect(
    () => outcome(),
    (settled) => {
      if (!settled) return;
      const { input, result } = settled;
      startLatest();
      if (input.entry !== requested.entry) return;
      if (input === requested) setCompiling(false);
      setProgress(undefined);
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

  return (
    <LocaleProvider value={appLocale}>
      <Show
        when={view() === "editor"}
        fallback={
          <ProjectsView
            projects={projects()}
            activeProjectId={activeProjectId()}
            locale={appLocale()}
            onOpen={(id) => void handleOpenProject(id)}
            onCreate={(tpl, title) => void handleCreateProject(tpl, title)}
            onRename={(id, title) => void handleRenameProject(id, title)}
            onDelete={(id) => void handleDeleteProject(id)}
          />
        }
      >
        <div class="app" data-tab={tab()}>
          <header class="app-header">
            <div class="header-group header-brand">
              <button
                type="button"
                class="app-title header-projects-link"
                aria-label={t("header.projectsAria")}
                title={t("header.projectsAria")}
                onClick={openProjectsView}
              >
                <img
                  class="app-logo"
                  src="/favicon.svg"
                  alt=""
                  width="22"
                  height="22"
                  aria-hidden="true"
                />
                <span>Eliss</span>
              </button>
              <button
                type="button"
                class="icon-button header-tree-toggle"
                aria-label={t("header.toggleTree")}
                aria-pressed={layout().treeOpen ? "true" : "false"}
                title={layout().treeOpen ? t("header.closeTree") : t("header.openTree")}
                onClick={toggleTree}
              >
                <Icon name={`panel-${treeSide()}-${layout().treeOpen ? "close" : "open"}`} />
              </button>
              <select
                class="entry-select"
                aria-label={t("header.compileTarget")}
                title={t("header.compileTarget")}
                onChange={(event) => selectEntry(event.currentTarget.value)}
              >
                <For each={targets()}>
                  {(path) => (
                    <option value={path} selected={path === entry()}>
                      {paths().includes(path) ? path : t("header.newEntryOption", { path })}
                    </option>
                  )}
                </For>
              </select>
              <EngineBadge engine={engine()} />
            </div>

            <div class="header-group header-modes">
              <PurposeSwitch purpose={layout().purpose} onChange={changePurpose} />
            </div>

            <div class="header-group header-status">
              <SaveStatus state={saveState()} />
              <CompileStatus
                state={compileState()}
                text={statusText()}
                detail={progress() && progressDetail(progress()!)}
                onErrorClick={jumpToFirstError}
              />
              <Show when={settings().compileMode === "manual"}>
                <button
                  type="button"
                  class="icon-button compile-run"
                  aria-label={t("header.manualCompileButton")}
                  title={t("header.manualCompileTitle")}
                  onClick={runManualCompile}
                >
                  <Icon name="play" />
                </button>
              </Show>
              <OpenCommentsButton count={openCount()} onClick={showReview} />
            </div>

            <div class="header-group header-tools">
              <button
                type="button"
                class="icon-button palette-open"
                aria-label={t("header.palette")}
                title={t("header.paletteTitle")}
                onClick={openPalette}
              >
                <Icon name="command" />
              </button>
              <button
                type="button"
                class="icon-button settings-open"
                aria-label={t("header.settings")}
                title={t("header.settingsTitle")}
                onClick={openSettings}
              >
                <Icon name="settings" />
              </button>
              <div class="overflow-wrap" ref={overflowContainer}>
                <button
                  type="button"
                  class="icon-button overflow-open"
                  ref={overflowButton}
                  aria-label={t("header.overflow")}
                  title={t("header.overflow")}
                  aria-haspopup="menu"
                  aria-expanded={overflowOpen() ? "true" : "false"}
                  onClick={() => setOverflowOpen((prev) => !prev)}
                >
                  <Icon name="ellipsis" />
                </button>
                <Show when={overflowOpen()}>
                  <div class="overflow-menu" role="menu" aria-label={t("header.overflow")}>
                    <div class="overflow-section" role="group" aria-label={t("viewMode.group")}>
                      <For each={VIEW_MODES}>
                        {(item) => (
                          <button
                            type="button"
                            class="overflow-item"
                            role="menuitemradio"
                            data-mode={item.mode}
                            aria-checked={layout().mode === item.mode ? "true" : "false"}
                            onClick={() => {
                              updateLayout({ mode: item.mode });
                              closeOverflow(true);
                            }}
                          >
                            <span class="overflow-check" aria-hidden="true">
                              {layout().mode === item.mode ? "✓" : ""}
                            </span>
                            <span class="overflow-label">{t(item.key)}</span>
                          </button>
                        )}
                      </For>
                    </div>
                    <div class="overflow-divider" role="separator" />
                    <div class="overflow-section">
                      <button
                        type="button"
                        class="overflow-item"
                        role="menuitem"
                        onClick={() => {
                          closeOverflow(false);
                          showTreeSidebar(true);
                        }}
                      >
                        <Icon name="search" />
                        <span class="overflow-label">{t("header.searchAll")}</span>
                        <kbd>Ctrl+Shift+F</kbd>
                      </button>
                      <button
                        type="button"
                        class="overflow-item"
                        role="menuitem"
                        onClick={() => {
                          closeOverflow(false);
                          runManualCompile();
                        }}
                      >
                        <Icon name="play" />
                        <span class="overflow-label">{t("header.manualCompile")}</span>
                        <kbd>Ctrl+S</kbd>
                      </button>
                      <button
                        type="button"
                        class="overflow-item"
                        role="menuitem"
                        onClick={() => {
                          closeOverflow(false);
                          setPreflightOpen(true);
                        }}
                      >
                        <Icon name="list-checks" />
                        <span class="overflow-label">{t("header.preflight")}</span>
                      </button>
                      <button
                        type="button"
                        class="overflow-item"
                        role="menuitem"
                        onClick={() => {
                          updateLayout({ swapped: !layout().swapped });
                          closeOverflow(true);
                        }}
                      >
                        <Icon name="arrow-left-right" />
                        <span class="overflow-label">{t("header.swapSidebars")}</span>
                      </button>
                    </div>
                    <div class="overflow-divider" role="separator" />
                    <div class="overflow-section">
                      <button
                        type="button"
                        class="overflow-item theme-toggle"
                        role="menuitem"
                        aria-label={t("theme.ariaLabel", {
                          current: t(THEME_KEY[theme()]),
                          next: t(THEME_KEY[nextTheme(theme())]),
                        })}
                        onClick={toggleTheme}
                      >
                        <Icon name={THEME_ICON[theme()]} />
                        <span class="overflow-label theme-name">{t(THEME_KEY[theme()])}</span>
                      </button>
                      <a
                        class="overflow-item overflow-download"
                        role="menuitem"
                        href={pdf()?.url}
                        download={pdfName()}
                        aria-disabled={pdf() === undefined ? "true" : "false"}
                        onClick={(event) => {
                          if (pdf() === undefined) {
                            event.preventDefault();
                            return;
                          }
                          closeOverflow(false);
                        }}
                      >
                        <Icon name="download" />
                        <span class="overflow-label">{t("header.savePdf")}</span>
                      </a>
                    </div>
                  </div>
                </Show>
              </div>
              <a
                ref={downloadLink}
                href={pdf()?.url}
                download={pdfName()}
                hidden
                aria-hidden="true"
                tabindex={-1}
              />
            </div>
          </header>
          <main
            class={`panes mode-${layout().mode}${layout().swapped ? " swapped" : ""}`}
            style={{
              "--tree-width": `${layout().treeWidth}px`,
              "--review-width": `${layout().reviewWidth}px`,
              "--editor-grow": layout().editorPercent,
              "--preview-grow": 100 - layout().editorPercent,
            }}
          >
            <div
              class={`sidebar sidebar-tree${layout().treeOpen ? "" : " collapsed"}`}
              ref={treeSidebar}
            >
              <div class="sidebar-head">
                <SidebarToggle
                  name={t("sidebar.files")}
                  side={treeSide()}
                  open={layout().treeOpen}
                  onToggle={toggleTree}
                />
                <button
                  type="button"
                  class="icon-button sidebar-swap"
                  aria-label={t("header.swapSidebars")}
                  title={t("header.swapSidebars")}
                  onClick={() => updateLayout({ swapped: !layout().swapped })}
                >
                  <Icon name="arrow-left-right" />
                </button>
              </div>
              <div class="sidebar-body">
                <Show when={searching()}>
                  <SearchPanel
                    query={query()}
                    results={results()}
                    onQuery={setQuery}
                    onSelect={(path: string, hit: Hit) => goTo(path, hit.from, hit.to)}
                    onReplace={replaceAll}
                    onClose={() => setSearching(false)}
                  />
                </Show>
                <div class="sidebar-files" hidden={searching()}>
                  <FileTree
                    paths={paths()}
                    active={active()}
                    entry={entry()}
                    onSetEntry={selectEntry}
                    onSelect={openFile}
                    onAdd={addFile}
                    onDuplicate={duplicateFile}
                    onRename={renamePath}
                    onDelete={deleteFile}
                    onRenameFolder={renameFolder}
                    onDeleteFolder={deleteFolder}
                  />
                  <Outline
                    headings={outline()}
                    onSelect={(heading) => goTo(active(), heading.from, heading.from)}
                  />
                </div>
              </div>
            </div>
            <Show when={layout().treeOpen}>
              <ResizeHandle
                class="handle-tree"
                label={t("resize.treeWidth")}
                value={layout().treeWidth}
                limits={LIMITS.treeWidth}
                direction={layout().swapped ? -1 : 1}
                onChange={(treeWidth) => updateLayout({ treeWidth })}
              />
            </Show>
            <div
              class={`editor-column${activeIsImage() ? " showing-image" : ""}`}
              ref={editorColumn}
            >
              <Show when={activeIsImage()}>
                <ImagePreview path={active()} content={files()[active()] ?? ""} />
              </Show>
              <Editor
                path={active()}
                files={files()}
                initialValue={editorText()}
                diagnostics={activeDiagnostics()}
                reviewRanges={reviewRanges()}
                theme={theme()}
                tabWidth={settings().tabWidth}
                onChange={updateActiveFile}
                onReady={editorJump.setView}
                onReviewRangeClick={selectThreadById}
                onComment={addReviewComment}
              />
            </div>
            <ResizeHandle
              class="handle-split"
              label={t("resize.splitWidth")}
              value={layout().editorPercent}
              limits={LIMITS.editorPercent}
              direction={1}
              pxPerUnit={percentPx}
              onChange={(editorPercent) => updateLayout({ editorPercent })}
            />
            <div class="preview-pane" ref={previewPane}>
              <Show
                when={pdf()}
                fallback={<div class="preview-empty">{compiling() && compileStage()}</div>}
              >
                {(current) => (
                  <PdfViewer
                    data={current().bytes}
                    onSource={jumpToSource}
                    commenting={pdfCommenting}
                    highlight={pdfHighlight()}
                  />
                )}
              </Show>
            </div>
            <Show when={layout().reviewOpen}>
              <ResizeHandle
                class="handle-review"
                label={t("resize.reviewWidth")}
                value={layout().reviewWidth}
                limits={LIMITS.reviewWidth}
                direction={layout().swapped ? 1 : -1}
                onChange={(reviewWidth) => updateLayout({ reviewWidth })}
              />
            </Show>
            <div
              class={`sidebar sidebar-review${layout().reviewOpen ? "" : " collapsed"}`}
              ref={reviewSidebar}
            >
              <div class="sidebar-head">
                <SidebarToggle
                  name={t("sidebar.comments")}
                  side={reviewSide()}
                  open={layout().reviewOpen}
                  onToggle={toggleReview}
                />
              </div>
              <ReviewPanel
                threads={activeThreads()}
                text={editorText()}
                onAccept={acceptThreadSuggestion}
                otherCount={otherThreadCount()}
                selectedId={selectedThreadId()}
                acceptedId={acceptedThreadId()}
                onSelect={selectThread}
                onAdd={(body, tags) => addReviewComment(body, undefined, tags)}
                onReply={replyToThread}
                onStatusChange={changeThreadStatus}
                onReanchor={reanchor}
              />
            </div>
          </main>
          <DiagnosticsPanel diagnostics={diagnostics()} onSelect={selectDiagnostic} />
          <TabBar tab={tab()} onChange={setTab} />
          <Show when={preflightOpen()}>
            <PreflightDialog
              input={{
                threads: resolvedThreads(),
                diagnostics: diagnostics(),
                compiling: compiling(),
                paths: paths(),
              }}
              pdfBytes={pdf()?.bytes}
              maxPages={maxPages()}
              onMaxPages={changeMaxPages}
              onSelect={selectPreflightTarget}
              onClose={() => setPreflightOpen(false)}
            />
          </Show>
          <Show when={settingsOpen()}>
            <SettingsDialog
              theme={theme()}
              settings={settings()}
              locale={appLocale()}
              onThemeChange={chooseTheme}
              onLocaleChange={chooseLocale}
              onChange={updateSettings}
              onClose={closeSettings}
            />
          </Show>
          <Show when={paletteOpen()}>
            <CommandPalette
              commands={commands()}
              onRun={(command) => {
                closePalette();
                command.run();
              }}
              onClose={closePalette}
            />
          </Show>
        </div>
      </Show>
    </LocaleProvider>
  );
}
