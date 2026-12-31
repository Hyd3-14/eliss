import { createMemo, createSignal, flush, onSettled, Show } from "solid-js";
import { locateText, outlineOf, replaceInFiles, searchFiles, type Hit } from "./assist";
import { CommandPalette, Outline, SearchPanel, type Command } from "./assist-panels";
import { getDefaultCompileCacheStore, type CompileCacheStore } from "./compile-cache";
import { CompileProgress } from "./compile-progress";
import { AppHeader, THEME_KEY } from "./app-header";
import { DiagnosticsPanel, Editor, useEditorJump } from "./editor";
import { FileTree } from "./file-tree";
import { LocaleProvider, t } from "./i18n";
import { ImagePreview } from "./image-preview";
import { Icon } from "./icons";
import { isMarkdownPath, MarkdownPreview } from "./markdown-preview";
import { LIMITS, PURPOSES, ResizeHandle, SidebarToggle, TabBar } from "./layout";
import { readActiveProjectId } from "./projects";
import { ProjectsView } from "./projects-view";
import { PdfViewer } from "./pdf-viewer";
import type { PreflightTarget } from "./preflight";
import { PreflightDialog } from "./preflight-dialog";
import {
  createLocalDemoRepository,
  loadInitialProject,
  useProjectStore,
} from "./hooks/use-project-store";
import { useCompiler } from "./hooks/use-compiler";
import { usePreferences } from "./hooks/use-preferences";
import { useReviewActions } from "./hooks/use-review-actions";
import { useWorkspaceLayout } from "./hooks/use-workspace-layout";
import type { ProjectRepository } from "./project-repository";
import { ReviewPanel } from "./review-panel";
import { DEFAULT_FONT_SIZE, stepFontSize } from "./settings";
import { GuideDialog } from "./guide-dialog";
import { SettingsDialog } from "./settings-dialog";
import { SaveTemplateDialog } from "./template-dialogs";
import { CheckpointSaveDialog, GitConflictDialog } from "./git-sync-dialogs";
import type { GitHubRemote } from "./github-remote";
import { useGitSync } from "./hooks/use-git-sync";
import { nextTheme } from "./theme";
import type { Diagnostic } from "./typst";
import "./styles.css";

export interface AppProps {
  /** プロジェクトの保存先。省略時はログイン不要デモの IndexedDB 実装 */
  repository?: ProjectRepository;
  /** コンパイル結果キャッシュの保存先。省略時は IndexedDB 既定実装 */
  compileCache?: CompileCacheStore;
  /** GitHub App 中継 API クライアント。省略時は /api/* を呼ぶ既定実装 */
  gitRemote?: GitHubRemote;
}

export function App(props: AppProps) {
  const {
    appLocale,
    chooseLocale,
    theme,
    chooseTheme,
    toggleTheme,
    settings,
    updateSettings,
    currentAuthor,
  } = usePreferences();
  const workspace = useWorkspaceLayout();
  const {
    layout,
    updateLayout,
    toggleTree,
    closeReview,
    toggleReview,
    changePurpose,
    treeSide,
    reviewSide,
    tab,
    setTab,
    revealEditor,
  } = workspace;
  let editorColumn: HTMLDivElement | undefined = undefined;
  let previewPane: HTMLDivElement | undefined = undefined;
  const percentPx = () =>
    ((editorColumn?.offsetWidth ?? 0) + (previewPane?.offsetWidth ?? 0)) / 100;

  const initial = loadInitialProject();
  const savedActiveProjectId = readActiveProjectId(localStorage);
  const requestedProjectId = new URLSearchParams(window.location.search).get("project");
  const deferInitialCompile = Boolean(
    requestedProjectId && requestedProjectId !== savedActiveProjectId,
  );
  const initialProjectId = deferInitialCompile ? undefined : savedActiveProjectId;
  const compileCache = props.compileCache ?? getDefaultCompileCacheStore();
  const repository = props.repository ?? createLocalDemoRepository(initial);
  const compiler = useCompiler(
    { files: initial.files, entry: initial.entry, projectId: initialProjectId },
    { cache: compileCache, deferInitial: deferInitialCompile },
  );
  const {
    compiling,
    progress,
    pdf,
    diagnostics,
    compileStage,
    compileState,
    isStalePdf,
    statusText,
  } = compiler;
  const store = useProjectStore({
    initial,
    repository,
    compileCache,
    compiler,
    settings,
    locale: appLocale,
    setTab,
  });
  const gitSync = useGitSync({
    remote: props.gitRemote,
    repository,
    projects: store.projects,
    activeProject: store.activeProject,
    files: store.files,
    active: store.active,
    entry: store.entry,
    flushSave: store.flushSave,
    refreshProjects: store.refreshProjects,
    createProjectFromDataAndOpen: store.createProjectFromDataAndOpen,
    saveRemoteSnapshot: store.saveRemoteSnapshot,
    updateProjectRemoteOnly: store.updateProjectRemoteOnly,
    openProjectById: store.handleOpenProject,
    pullOnOpenExisting: false,
  });
  store.onRecordOpened((record) => {
    if (record.remote) {
      void gitSync.pullUpdatesIfNeeded(record);
    }
  });
  const {
    view,
    projects,
    userTemplates,
    activeProjectId,
    files,
    active,
    setActive,
    entry,
    engine,
    saveState,
    paths,
    targets,
    pdfName,
    activeIsBinary,
    editorText,
    runManualCompile,
    openProjectsView,
    selectEntry,
    setFiles,
    sourcePaths,
  } = store;
  const editorJump = useEditorJump();
  let reviewSidebar: HTMLDivElement | undefined = undefined;
  const review = useReviewActions({
    store,
    workspace,
    editorJump,
    currentAuthor,
    reviewSidebar: () => reviewSidebar,
  });
  const { selectedThreadId, resolvedThreads, activeThreads, selectThreadById, showReview } = review;
  const activeDiagnostics = createMemo(() => diagnostics().filter((d) => d.path === active()));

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
  const [guideOpen, setGuideOpen] = createSignal(false);
  let focusBeforeGuide: HTMLElement | null = null;
  const openGuide = () => {
    if (guideOpen()) return;
    focusBeforeGuide = document.activeElement as HTMLElement | null;
    setGuideOpen(true);
  };
  const closeGuide = () => {
    if (!guideOpen()) return;
    setGuideOpen(false);
    flush();
    focusBeforeGuide?.focus();
  };
  const [preflightOpen, setPreflightOpen] = createSignal(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = createSignal(false);
  const [checkpointOpen, setCheckpointOpen] = createSignal(false);
  const [promoteOpen, setPromoteOpen] = createSignal(false);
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

  const zoomInEditor = () => updateSettings({ fontSize: stepFontSize(settings().fontSize, 1) });
  const zoomOutEditor = () => updateSettings({ fontSize: stepFontSize(settings().fontSize, -1) });
  const resetEditorZoom = () => updateSettings({ fontSize: DEFAULT_FONT_SIZE });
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
    ...(store.activeProject()?.remote
      ? [
          {
            label:
              gitSync.localDiff().changedPaths.length > 0
                ? t("gitSync.checkpointWithCount", {
                    count: gitSync.localDiff().changedPaths.length,
                  })
                : t("gitSync.checkpoint"),
            run: () => setCheckpointOpen(true),
          },
        ]
      : []),
    { label: t("palette.cmd.zoomIn"), keys: "Ctrl++", run: zoomInEditor },
    { label: t("palette.cmd.zoomOut"), keys: "Ctrl+-", run: zoomOutEditor },
    { label: t("palette.cmd.zoomReset"), keys: "Ctrl+0", run: resetEditorZoom },
    { label: t("palette.cmd.manualCompile"), keys: "Ctrl+S", run: runManualCompile },
    { label: t("palette.cmd.projects"), run: openProjectsView },
    { label: t("palette.cmd.openSettings"), keys: "Ctrl+,", run: openSettings },
  ];
  const isEditorFocused = () => {
    const active = document.activeElement;
    return active instanceof Element && active.closest(".cm-editor") !== null;
  };
  const onShortcut = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (isEditorFocused()) {
      if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") {
        zoomInEditor();
        event.preventDefault();
        return;
      }
      if (!event.shiftKey && (event.key === "-" || event.code === "NumpadSubtract")) {
        zoomOutEditor();
        event.preventDefault();
        return;
      }
      if (event.key === "_") {
        zoomOutEditor();
        event.preventDefault();
        return;
      }
      if (!event.shiftKey && (event.key === "0" || event.code === "Numpad0")) {
        resetEditorZoom();
        event.preventDefault();
        return;
      }
    }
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

  return (
    <LocaleProvider value={appLocale}>
      <Show
        when={view() === "editor"}
        fallback={
          <ProjectsView
            projects={projects()}
            userTemplates={userTemplates()}
            activeProjectId={activeProjectId()}
            locale={appLocale()}
            githubSession={gitSync.session()}
            githubSessionLoading={gitSync.sessionLoading()}
            githubRepos={gitSync.repos()}
            githubHasAllReposSelection={gitSync.hasAllRepositoriesSelection()}
            githubReposLoading={gitSync.reposLoading()}
            githubReposError={gitSync.reposError()}
            githubSyncError={gitSync.syncError()}
            githubOpeningRepoFullName={gitSync.openingRepoFullName()}
            onGitHubConnect={() => void gitSync.connectGitHub("/?view=projects")}
            onGitHubDisconnect={() => void gitSync.disconnectGitHub()}
            onGitHubRefreshRepos={() => void gitSync.refreshRepos()}
            onGitHubLoadSubdirs={(repo) => gitSync.listRepoSubdirs(repo)}
            onGitHubOpenRepo={(repo, rootPath) => void gitSync.openRemoteRepo(repo, rootPath)}
            onOpenGuide={openGuide}
            onOpen={(id) => void store.handleOpenProject(id)}
            onCreate={(tpl, title) => void store.handleCreateProject(tpl, title)}
            onRename={(id, title) => void store.handleRenameProject(id, title)}
            onDelete={(id) => void store.handleDeleteProject(id)}
            onSaveAsTemplate={(id, name) => store.handleSaveProjectAsTemplate(id, name)}
            onRenameTemplate={(id, name) => store.handleRenameTemplate(id, name)}
            onDuplicateTemplate={(tpl) => store.handleDuplicateTemplate(tpl)}
            onDeleteTemplate={(id) => store.handleDeleteTemplate(id)}
            onImportTemplate={(jsonText) => store.handleImportTemplate(jsonText)}
          />
        }
      >
        <div class="app" data-tab={tab()}>
          <AppHeader
            layout={layout()}
            treeSide={treeSide()}
            targets={targets()}
            paths={paths()}
            entry={entry()}
            engine={engine()}
            saveState={saveState()}
            compileState={compileState()}
            statusText={statusText()}
            progress={progress()}
            compileMode={settings().compileMode}
            openCount={review.openCount()}
            theme={theme()}
            pdfUrl={pdf()?.url}
            pdfName={pdfName()}
            downloadLinkRef={(element) => (downloadLink = element)}
            onOpenProjects={openProjectsView}
            onToggleTree={toggleTree}
            onSelectEntry={selectEntry}
            onChangePurpose={changePurpose}
            onErrorClick={jumpToFirstError}
            onManualCompile={runManualCompile}
            onShowReview={showReview}
            onOpenPalette={openPalette}
            onOpenGuide={openGuide}
            onOpenSettings={openSettings}
            onLayoutChange={updateLayout}
            onSearchAll={() => showTreeSidebar(true)}
            onPreflight={() => setPreflightOpen(true)}
            onSaveAsTemplate={() => setSaveTemplateOpen(true)}
            onToggleTheme={toggleTheme}
            hasRemote={store.activeProject()?.remote !== undefined}
            repoName={
              store.activeProject()?.remote
                ? `${store.activeProject()!.remote!.owner}/${store.activeProject()!.remote!.repo}`
                : store.activeProject()?.title
            }
            remoteDirtyCount={gitSync.localDiff().changedPaths.length}
            onOpenCheckpoint={() => setCheckpointOpen(true)}
            onOpenPromote={() => {
              gitSync.clearSyncFeedback();
              void gitSync.refreshSession();
              setPromoteOpen(true);
            }}
          />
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
                    showInternalFiles={settings().showInternalFiles}
                    onSetEntry={selectEntry}
                    onSelect={store.openFile}
                    onAdd={store.addFile}
                    onDuplicate={store.duplicateFile}
                    onRename={store.renamePath}
                    onDelete={store.deleteFile}
                    onRenameFolder={store.renameFolder}
                    onDeleteFolder={store.deleteFolder}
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
              class={`editor-column${activeIsBinary() ? " showing-image" : ""}`}
              ref={editorColumn}
            >
              <Show when={activeIsBinary()}>
                <ImagePreview path={active()} content={files()[active()] ?? ""} />
              </Show>
              <Editor
                path={active()}
                files={files()}
                entry={entry()}
                initialValue={editorText()}
                diagnostics={activeDiagnostics()}
                reviewRanges={review.reviewRanges()}
                theme={theme()}
                tabWidth={settings().tabWidth}
                readOnly={store.storeInitializing()}
                onChange={store.updateActiveFile}
                onReady={editorJump.setView}
                onReviewRangeClick={selectThreadById}
                onComment={review.addReviewComment}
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
            <div
              class={`preview-pane${isMarkdownPath(active()) ? " showing-markdown" : ""}${
                isStalePdf() ? " has-compile-error" : ""
              }`}
              ref={previewPane}
            >
              <Show when={isMarkdownPath(active())}>
                <MarkdownPreview path={active()} content={editorText()} />
              </Show>
              <Show
                when={pdf()}
                fallback={
                  <div
                    class="preview-empty"
                    data-state={!compiling() && compileState() === "error" ? "error" : undefined}
                  >
                    <Show
                      when={compiling() && progress()}
                      fallback={
                        compiling()
                          ? compileStage()
                          : compileState() === "error"
                            ? t("diagnostics.previewError", {
                                count: Math.max(
                                  diagnostics().filter((d) => d.severity === "error").length,
                                  1,
                                ),
                              })
                            : null
                      }
                    >
                      {(current) => <CompileProgress progress={current()} title={statusText()} />}
                    </Show>
                  </div>
                }
              >
                {(current) => (
                  <>
                    <Show when={isStalePdf()}>
                      <div class="preview-stale-note">
                        {t("diagnostics.previewError", {
                          count: Math.max(
                            diagnostics().filter((d) => d.severity === "error").length,
                            1,
                          ),
                        })}
                      </div>
                    </Show>
                    <PdfViewer
                      data={current().bytes}
                      onSource={jumpToSource}
                      commenting={review.pdfCommenting}
                      highlight={review.pdfHighlight()}
                      maxFitScale={layout().purpose === "review" ? 1.1 : undefined}
                    />
                  </>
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
                onAccept={review.acceptThreadSuggestion}
                otherCount={review.otherThreadCount()}
                selectedId={selectedThreadId()}
                acceptedId={review.acceptedThreadId()}
                onSelect={review.selectThread}
                onAdd={(body, tags) => review.addReviewComment(body, undefined, tags)}
                onReply={review.replyToThread}
                onStatusChange={review.changeThreadStatus}
                onReanchor={review.reanchor}
              />
            </div>
          </main>
          <DiagnosticsPanel
            diagnostics={diagnostics()}
            entry={entry()}
            onSelect={selectDiagnostic}
          />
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
          <SaveTemplateDialog
            open={saveTemplateOpen()}
            defaultName={projects().find((item) => item.id === activeProjectId())?.title ?? ""}
            onSave={(name) => store.handleSaveCurrentAsTemplate(name)}
            onClose={() => setSaveTemplateOpen(false)}
          />
          <CheckpointSaveDialog
            open={
              (checkpointOpen() && store.activeProject()?.remote !== undefined) ||
              (promoteOpen() && store.activeProject()?.remote === undefined)
            }
            promoteMode={promoteOpen() && store.activeProject()?.remote === undefined}
            repoFullName={
              store.activeProject()?.remote
                ? `${store.activeProject()!.remote!.owner}/${store.activeProject()!.remote!.repo}`
                : ""
            }
            branch={store.activeProject()?.remote?.branch ?? ""}
            rootPath={store.activeProject()?.remote?.rootPath}
            diff={gitSync.localDiff()}
            files={store.files()}
            unloadedPaths={store.activeProject()?.remote?.unloadedPaths}
            syncState={gitSync.syncState()}
            error={gitSync.syncError()}
            githubSession={gitSync.session()}
            githubRepos={gitSync.repos()}
            githubReposLoading={gitSync.reposLoading()}
            onSave={(message) => gitSync.checkpointSave(message)}
            onPromote={async (repo, message, rootPath) => {
              const ok = await gitSync.promoteToGitHub(repo, message, rootPath);
              if (ok) setPromoteOpen(false);
              return ok;
            }}
            onLoadSubdirs={(repo) => gitSync.listRepoSubdirs(repo)}
            onReconnect={() =>
              void gitSync.connectGitHub(window.location.pathname + window.location.search)
            }
            onClose={() => {
              setCheckpointOpen(false);
              setPromoteOpen(false);
              gitSync.clearSyncFeedback();
            }}
          />
          <Show when={gitSync.lastBackupTitle()}>
            {(title) => (
              <div class="git-backup-banner" role="status">
                <span>{t("gitSync.backupCreated", { title: title() })}</span>
                <button
                  type="button"
                  class="icon-button"
                  aria-label={t("common.close")}
                  onClick={() => gitSync.clearBackupNotice()}
                >
                  <Icon name="x" />
                </button>
              </div>
            )}
          </Show>
          <GitConflictDialog
            conflict={gitSync.conflict()}
            busy={gitSync.syncState() === "syncing"}
            error={gitSync.syncError()}
            onTakeRemote={() => gitSync.resolveConflictTakeRemote()}
            onCancel={() => gitSync.cancelConflict()}
          />
        </div>
      </Show>
      <Show when={guideOpen()}>
        <GuideDialog
          repoName={
            store.activeProject()?.remote
              ? `${store.activeProject()!.remote!.owner}/${store.activeProject()!.remote!.repo}`
              : store.activeProject()?.title
          }
          rootPath={store.activeProject()?.remote?.rootPath}
          onClose={closeGuide}
        />
      </Show>
    </LocaleProvider>
  );
}
