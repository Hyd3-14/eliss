import { createEffect, createMemo, createSignal, flush, type Accessor } from "solid-js";
import { renameFile, sampleThread, serializeThread } from "../review";
import {
  engineOf,
  binaryTypeOf,
  LEGACY_STORAGE_KEY,
  loadProject,
  MAIN_FILE,
  mainFileOf,
  saveProject,
  STORAGE_KEY,
  TEX_MAIN_FILE,
  type Entry,
  type Files,
  type Project,
} from "../files";
import { t, type Locale } from "../i18n";
import type { Tab } from "../layout";
import {
  PROJECT_TEMPLATES,
  getTemplate,
  readActiveProjectId,
  writeActiveProjectId,
  type ProjectRecord,
  type ProjectRemote,
  type ProjectTemplate,
  type TemplateId,
} from "../projects";
import {
  deleteUserTemplate,
  duplicateTemplate,
  getDefaultTemplateStore,
  listUserTemplates,
  parseTemplateJson,
  renameUserTemplate,
  resolveMainFileFromFiles,
  resolveTemplateName,
  saveUserTemplate,
  type TemplateImportErrorCode,
  type TemplateStore,
} from "../templates";
import { IndexedDbProjectRepository, type ProjectRepository } from "../project-repository";
import texSampleSource from "../sample.tex?raw";
import sampleSource from "../sample.typ?raw";
import type { Settings } from "../settings";
import type { SaveState } from "../status";
import { getDefaultCompileCacheStore, type CompileCacheStore } from "../compile-cache";
import type { CompileInput } from "./use-compiler";

export const DEBOUNCE_MS = 400;

const SAMPLE_PROJECT_TITLE = "Eliss サンプル原稿";

export interface InitialProject {
  files: Files;
  active: string;
  entry: Entry;
}

/**
 * 画面を開いた時点の原稿。初回だけサンプルのコメントを .review/threads/ のファイルとして種付けする。
 * 保存済みのプロジェクトでは勝手に足さない（消したサンプルを復活させないため）
 */
export function loadInitialProject(storage: Storage = localStorage): InitialProject {
  const initial = loadProject(storage, sampleSource);
  const isFresh =
    storage.getItem(STORAGE_KEY) === null && storage.getItem(LEGACY_STORAGE_KEY) === null;
  const sample = isFresh ? sampleThread(initial.files[MAIN_FILE] ?? "") : null;
  const files: Files = sample
    ? { ...initial.files, [sample.path]: serializeThread(sample.thread) }
    : initial.files;
  return { files, active: initial.active, entry: initial.entry ?? MAIN_FILE };
}

/** ログイン不要デモの保存先。初回だけ、単一プロジェクト時代の localStorage から 1 件目を移行する */
export function createLocalDemoRepository(initial: InitialProject): ProjectRepository {
  return new IndexedDbProjectRepository({
    legacy: {
      storage: localStorage,
      defaultMain: sampleSource,
      defaultTitle: SAMPLE_PROJECT_TITLE,
      seedFiles: () => initial.files,
    },
  });
}

export interface ProjectStoreOptions {
  initial: InitialProject;
  repository: ProjectRepository;
  templateStore?: TemplateStore;
  compileCache?: CompileCacheStore;
  compiler: {
    triggerCompile: (input: CompileInput) => void;
    adoptProjectId?: (projectId: string) => void;
    requested: () => CompileInput;
  };
  settings: Accessor<Settings>;
  locale: Accessor<Locale>;
  setTab: (tab: Tab) => void;
}

function sameFiles(a: Files, b: Files): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

function sameProjectSnapshot(record: ProjectRecord, initial: InitialProject): boolean {
  const recEntry = resolveMainFileFromFiles(record.project.files, record.project.entry).mainFile;
  return (
    record.project.active === initial.active &&
    recEntry === initial.entry &&
    sameFiles(record.project.files, initial.files)
  );
}

/**
 * 原稿（files・active・entry）、プロジェクト一覧、保存（localStorage + ProjectRepository）、
 * ファイル操作。保存先の実装は repository の向こう側に閉じる
 */
export function useProjectStore(options: ProjectStoreOptions) {
  const { initial, repository, compiler, settings, locale, setTab } = options;
  const templateStore = options.templateStore ?? getDefaultTemplateStore();
  const compileCache = options.compileCache ?? getDefaultCompileCacheStore();
  const { triggerCompile } = compiler;

  const urlParams = new URLSearchParams(window.location.search);
  const initialView: "editor" | "projects" =
    urlParams.get("view") === "projects" ? "projects" : "editor";
  const [view, setView] = createSignal<"editor" | "projects">(initialView);
  const [projects, setProjects] = createSignal<ProjectRecord[]>([]);
  const [userTemplates, setUserTemplates] = createSignal<ProjectTemplate[]>([]);
  // 初期復元が完了するまで activeProjectId を未確定にし、誤って既存リポジトリへ上書きしない
  const [activeProjectId, setActiveProjectId] = createSignal<string | undefined>(undefined);

  // 原稿の状態はこの3つだけ。コンパイラ層は files と entry を、エディタは active のファイルを見る
  const [files, setFiles] = createSignal<Files>(initial.files);
  const [active, setActive] = createSignal(initial.active);
  const [entry, setEntry] = createSignal<Entry>(initial.entry);
  const engine = () => engineOf(entry())!;
  const [saveState, setSaveState] = createSignal<SaveState>("saved");
  // IndexedDB の初期レコードを画面へ反映し終えるまで、自動保存・flushSave・ユーザー入力を抑止する
  const [storeReadySignal, setStoreReadySignal] = createSignal(false);
  const [storeInitializing, setStoreInitializing] = createSignal(true);
  let storeReady = false;
  const setStoreReady = (ready: boolean) => {
    storeReady = ready;
    setStoreReadySignal(ready);
  };
  // 初期読込に失敗したときは localStorage フォールバックへ保存を続けつつ「保存失敗」を示す
  let initFailed = false;

  const appliedListeners: Array<() => void> = [];
  const recordOpenedListeners: Array<(record: ProjectRecord) => void> = [];
  /** 別のプロジェクトを開いたときに呼ぶ処理を登録する（選択中スレッドの解除など） */
  const onProjectApplied = (listener: () => void) => {
    appliedListeners.push(listener);
  };
  const onRecordOpened = (listener: (record: ProjectRecord) => void) => {
    recordOpenedListeners.push(listener);
  };

  let debounceTimer: ReturnType<typeof setTimeout> | undefined = undefined;

  const persistProject = async (
    project: Project,
    projectId = activeProjectId(),
  ): Promise<{ localOk: boolean; repoOk: boolean }> => {
    let localOk = true;
    if (Object.hasOwn(project.files, MAIN_FILE)) {
      try {
        saveProject(localStorage, project);
      } catch {
        // localStorage が容量超過しても IndexedDB（主作業コピー）への保存は必ず続行する
        localOk = false;
      }
    }
    if (!projectId) return { localOk, repoOk: localOk };
    try {
      await repository.save(projectId, project);
      return { localOk, repoOk: true };
    } catch {
      return { localOk, repoOk: false };
    }
  };

  const flushSave = async (): Promise<boolean> => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (!storeReady) {
      // 初期化中・初期化失敗中は遷移を止め、編集の消失や誤上書きを防ぐ
      if (initFailed) {
        const project: Project = { files: files(), active: active(), entry: entry() };
        try {
          if (Object.hasOwn(project.files, MAIN_FILE)) {
            saveProject(localStorage, project);
          }
        } catch {
          // localStorage も失敗しても状態表示は failed のままにする
        }
        setSaveState("failed");
      }
      return false;
    }
    const project: Project = { files: files(), active: active(), entry: entry() };
    const { repoOk, localOk } = await persistProject(project);
    setSaveState(repoOk && localOk ? "saved" : "failed");
    return repoOk;
  };

  const applyProjectRecord = (record: ProjectRecord, notifyOpened = true) => {
    const nextEntry = resolveMainFileFromFiles(record.project.files, record.project.entry).mainFile;
    setActiveProjectId(record.id);
    writeActiveProjectId(localStorage, record.id);
    for (const listener of appliedListeners) listener();
    setFiles({ ...record.project.files });
    setActive(record.project.active);
    setEntry(nextEntry);
    triggerCompile({ files: record.project.files, entry: nextEntry, projectId: record.id });
    if (notifyOpened) {
      for (const listener of recordOpenedListeners) listener(record);
    }
  };

  const refreshProjects = async () => {
    setProjects(await repository.list());
  };

  const createProjectFromDataAndOpen = async (
    project: Project,
    createOptions: { title: string; remote?: ProjectRemote },
  ): Promise<ProjectRecord | undefined> => {
    if (!repository.createFromData) return undefined;
    const created = await repository.createFromData(project, createOptions);
    applyProjectRecord(created, false);
    syncUrl("editor", created.id);
    setView("editor");
    await refreshProjects();
    return created;
  };

  const saveRemoteSnapshot = async (
    id: string,
    nextProject: Project,
    remote: ProjectRemote,
    applyToEditor = true,
    baseFiles?: Files,
    conflictGuard?: { previousRemote: ProjectRemote; remoteChangedPaths: readonly string[] },
  ): Promise<ProjectRecord | undefined> => {
    if (debounceTimer !== undefined && id === activeProjectId()) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    // IndexedDB 書き込みの await 中に入った入力で巻き戻らないよう、先に同期でエディタ状態へ反映する
    const applySync = (mergedFiles: Files = nextProject.files) => {
      const nextEntry = nextProject.entry ?? nextProject.active;
      setFiles({ ...mergedFiles });
      if (nextProject.active !== active()) setActive(nextProject.active);
      if (nextEntry !== entry()) setEntry(nextEntry);
      triggerCompile({ files: mergedFiles, entry: nextEntry, projectId: id });
      setSaveState("saved");
    };
    const appliedBeforeSave = applyToEditor && id === activeProjectId();
    if (appliedBeforeSave) {
      applySync();
    }
    const updated = repository.saveWithRemote
      ? await repository.saveWithRemote(id, nextProject, remote)
      : await repository.save(id, nextProject);
    // V-4 (RACE4) & P2-G: 非アクティブ時に保存を開始したが await 中に対象プロジェクトへ戻っていた場合、
    // 待機中にローカル編集されたパスは保持したままリモート更新を反映する。
    // リモート更新があったパスにも待機中編集が入った場合は、remote を旧値へ戻して次回の衝突検知へ流す。
    if (!appliedBeforeSave && id === activeProjectId()) {
      const currentFiles = files();
      const mergedFiles: Files = { ...nextProject.files };
      const editedPaths: string[] = [];
      if (baseFiles) {
        for (const path of new Set([...Object.keys(currentFiles), ...Object.keys(baseFiles)])) {
          if (currentFiles[path] !== baseFiles[path]) {
            editedPaths.push(path);
            if (Object.hasOwn(currentFiles, path)) {
              mergedFiles[path] = currentFiles[path]!;
            } else {
              delete mergedFiles[path];
            }
          }
        }
      }
      const remoteChangedSet = new Set(conflictGuard?.remoteChangedPaths ?? []);
      const hasRemoteConflict = editedPaths.some((path) => remoteChangedSet.has(path));
      applySync(mergedFiles);
      if (editedPaths.length > 0) {
        const nextEntry = nextProject.entry ?? nextProject.active;
        const nextProjectMerged: Project = {
          files: mergedFiles,
          active: nextProject.active,
          entry: nextEntry,
        };
        if (hasRemoteConflict && conflictGuard && repository.saveWithRemote) {
          await repository.saveWithRemote(id, nextProjectMerged, conflictGuard.previousRemote);
        } else {
          void persistProject(nextProjectMerged, id);
        }
      }
    }
    await refreshProjects();
    return updated;
  };

  const updateProjectRemoteOnly = async (
    id: string,
    remote: ProjectRemote,
  ): Promise<ProjectRecord | undefined> => {
    const updated = repository.updateRemote ? await repository.updateRemote(id, remote) : undefined;
    await refreshProjects();
    return updated;
  };

  const activeProject = createMemo(() => projects().find((item) => item.id === activeProjectId()));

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
    if (storeReady && currentId) {
      void persistProject({ files: files(), active: active(), entry: entry() }, currentId);
    }
    syncUrl("projects");
    setView("projects");
    void repository.list().then(setProjects);
  };

  const handleOpenProject = async (id: string) => {
    const opened = await repository.open(id);
    if (!opened) return;
    applyProjectRecord(opened);
    syncUrl("editor", opened.id);
    setView("editor");
    setProjects(await repository.list());
  };

  const refreshTemplates = async () => {
    setUserTemplates(await listUserTemplates(templateStore));
  };

  const resolveTemplateById = (templateId: TemplateId): ProjectTemplate => {
    const custom = userTemplates().find((tpl) => tpl.id === templateId);
    if (custom) return custom;
    return PROJECT_TEMPLATES.find((tpl) => tpl.id === templateId) ?? getTemplate(templateId);
  };

  const handleCreateProject = async (templateId: TemplateId, title: string) => {
    const template = resolveTemplateById(templateId);
    const created = await repository.create(template, { title, locale: locale() });
    applyProjectRecord(created);
    syncUrl("editor", created.id);
    setView("editor");
    setProjects(await repository.list());
  };

  const findTemplateByName = (name: string): ProjectTemplate | undefined => {
    const trimmed = name.trim();
    return userTemplates().find((tpl) => typeof tpl.name === "string" && tpl.name === trimmed);
  };

  const handleSaveTemplateFromFiles = async (
    name: string,
    sourceFiles: Files,
    preferredEntry?: string,
  ): Promise<boolean> => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const existing = findTemplateByName(trimmed);
    if (existing && !confirm(t("templates.confirmOverwrite", { name: trimmed }))) {
      return false;
    }
    await saveUserTemplate(trimmed, sourceFiles, {
      entry: preferredEntry,
      overwriteId: existing?.id,
      store: templateStore,
    });
    await refreshTemplates();
    return true;
  };

  const handleSaveCurrentAsTemplate = (name: string) =>
    handleSaveTemplateFromFiles(name, files(), entry());

  const handleSaveProjectAsTemplate = async (projectId: string, name: string): Promise<boolean> => {
    const target = projects().find((item) => item.id === projectId);
    if (!target) return false;
    return handleSaveTemplateFromFiles(name, target.project.files, target.project.entry);
  };

  const handleRenameTemplate = async (id: string, name: string) => {
    const updated = await renameUserTemplate(id, name, { store: templateStore });
    if (!updated) return;
    await refreshTemplates();
  };

  const handleDuplicateTemplate = async (source: ProjectTemplate) => {
    const sourceName = resolveTemplateName(source, locale());
    const copyName = t("templates.copyName", { name: sourceName });
    await duplicateTemplate(source, copyName, { store: templateStore });
    await refreshTemplates();
  };

  const handleDeleteTemplate = async (id: string) => {
    const removed = await deleteUserTemplate(id, { store: templateStore });
    if (!removed) return;
    await refreshTemplates();
  };

  const handleImportTemplate = async (
    jsonText: string,
  ): Promise<
    | { ok: true; template: ProjectTemplate }
    | { ok: false; code: TemplateImportErrorCode; detail?: string }
  > => {
    const result = parseTemplateJson(jsonText);
    if (!result.ok) return result;
    const existing = findTemplateByName(result.value.name);
    if (existing && !confirm(t("templates.confirmOverwrite", { name: result.value.name }))) {
      return { ok: true, template: existing };
    }
    const saved = await saveUserTemplate(result.value.name, result.value.files, {
      entry: result.value.mainFile,
      overwriteId: existing?.id,
      store: templateStore,
    });
    await refreshTemplates();
    return { ok: true, template: saved };
  };

  const handleRenameProject = async (id: string, title: string) => {
    const updated = await repository.rename(id, title);
    if (!updated) return;
    setProjects(await repository.list());
  };

  const handleDeleteProject = async (id: string) => {
    await repository.remove(id);
    await compileCache.deleteByProject(id);
    const remaining = await repository.list();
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
      void refreshTemplates();
      void repository.ensureInitial().then(
        (list) => {
          setProjects(list);
          const requestedId = new URLSearchParams(window.location.search).get("project");
          const preferredId = requestedId ?? readActiveProjectId(localStorage);
          const matched = preferredId ? list.find((item) => item.id === preferredId) : undefined;
          const resolved = matched ?? list[0];
          if (resolved) {
            const untouched =
              files() === initial.files && active() === initial.active && entry() === initial.entry;
            if (requestedId && matched) {
              applyProjectRecord(matched, true);
            } else if (untouched && !sameProjectSnapshot(resolved, initial)) {
              applyProjectRecord(resolved, false);
            } else if (untouched) {
              setActiveProjectId(resolved.id);
              writeActiveProjectId(localStorage, resolved.id);
              compiler.adoptProjectId?.(resolved.id);
              if (requestedId && !matched) {
                triggerCompile({ files: files(), entry: entry(), projectId: resolved.id });
              }
            } else if (sameProjectSnapshot(resolved, initial)) {
              // 初期表示と同じ原稿への編集なら同じ ID を引き継ぐ
              setActiveProjectId(resolved.id);
              writeActiveProjectId(localStorage, resolved.id);
              compiler.adoptProjectId?.(resolved.id);
              if (requestedId && !matched) {
                triggerCompile({ files: files(), entry: entry(), projectId: resolved.id });
              }
            } else if (requestedId && !matched) {
              triggerCompile({ files: files(), entry: entry() });
            }
            // 読み込み中に別原稿へ編集が走った場合は既存レコードの ID を結び付けず保護する
          } else if (requestedId) {
            triggerCompile({ files: files(), entry: entry() });
          }
          setStoreReady(true);
          setStoreInitializing(false);
        },
        () => {
          initFailed = true;
          setStoreReady(false);
          setStoreInitializing(false);
          setSaveState("failed");
          if (new URLSearchParams(window.location.search).get("project")) {
            triggerCompile({ files: files(), entry: entry() });
          }
        },
      );

      const onPopState = () => {
        const params = new URLSearchParams(window.location.search);
        if (params.get("view") === "projects") {
          setView("projects");
          void repository.list().then(setProjects);
          return;
        }
        const nextId = params.get("project");
        if (nextId && nextId !== activeProjectId()) {
          void repository.open(nextId).then((opened) => {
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
    if (storeReady) {
      void persistProject(project).then(({ repoOk, localOk }) => {
        setSaveState(repoOk && localOk ? "saved" : "failed");
      });
    }
    triggerCompile({
      files: project.files,
      entry: project.entry,
      projectId: activeProjectId(),
      force: true,
    });
  };

  // 入力を debounce して保存（IndexedDB / localStorage）と（自動モードなら）再コンパイルへ流す
  // Solid 2.0 の createEffect は compute（追跡側）と apply（副作用側）の分割形式。
  // apply の戻り値が cleanup になり、次の apply の前と破棄時にタイマーを止める
  createEffect(
    () => ({ files: files(), active: active(), entry: entry() }),
    (project) => {
      setSaveState("saving");
      const timer = setTimeout(() => {
        debounceTimer = undefined;
        if (storeReady) {
          void persistProject(project).then(({ repoOk, localOk }) => {
            setSaveState(repoOk && localOk ? "saved" : "failed");
          });
        } else if (initFailed) {
          // 初期化失敗時は localStorage フォールバックへ保存を続けつつ「保存失敗」を表示する
          if (Object.hasOwn(project.files, MAIN_FILE)) {
            try {
              saveProject(localStorage, project);
            } catch {
              // localStorage も失敗しても状態表示は failed のままにする
            }
          }
          setSaveState("failed");
        } else {
          setSaveState("saved");
        }
        const requested = compiler.requested();
        // ファイルの切り替えだけなら再コンパイルしない（compiling が戻らなくなる）
        if (project.files === requested.files && project.entry === requested.entry) return;
        // 手動モードでは編集中に自動コンパイルしない（対象ファイル切り替えのみ再コンパイル）
        if (settings().compileMode === "manual" && project.entry === requested.entry) return;
        triggerCompile({
          files: project.files,
          entry: project.entry,
          projectId: activeProjectId(),
        });
      }, DEBOUNCE_MS);
      debounceTimer = timer;
      return () => {
        clearTimeout(timer);
        if (debounceTimer === timer) debounceTimer = undefined;
      };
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
  const activeIsBinary = () => binaryTypeOf(active()) !== undefined;
  // JSX の中の三項演算子は memo になり、onSettled の中の読み出しで例外になるため関数にする
  const editorText = () => {
    if (activeIsBinary()) return "";
    return files()[active()] ?? "";
  };

  const updateActiveFile = (value: string) => {
    const path = active();
    setFiles((prev) => ({ ...prev, [path]: value }));
  };
  const openFile = (path: string) => {
    setActive(path);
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
  const remapRemotePathMetadata = (mapPath: (path: string) => string) => {
    const current = activeProject();
    if (!current?.remote) return;
    const remote = current.remote;
    let changed = false;

    let nextCrlfPaths: string[] | undefined;
    if (remote.crlfPaths) {
      nextCrlfPaths = remote.crlfPaths
        .map((path) => {
          const mapped = mapPath(path);
          if (mapped !== path) changed = true;
          return mapped;
        })
        .sort();
    }

    let nextMixedEolShas: Record<string, string> | undefined;
    if (remote.mixedEolShas) {
      nextMixedEolShas = {};
      for (const [path, sha] of Object.entries(remote.mixedEolShas)) {
        const mapped = mapPath(path);
        if (mapped !== path) changed = true;
        nextMixedEolShas[mapped] = sha;
      }
    }

    if (!changed) return;
    const { crlfPaths: _oldCrlf, mixedEolShas: _oldMixed, ...baseRemote } = remote;
    const nextRemote: ProjectRemote = {
      ...baseRemote,
      ...(nextCrlfPaths && nextCrlfPaths.length > 0 ? { crlfPaths: nextCrlfPaths } : {}),
      ...(nextMixedEolShas && Object.keys(nextMixedEolShas).length > 0
        ? { mixedEolShas: nextMixedEolShas }
        : {}),
    };
    void updateProjectRemoteOnly(current.id, nextRemote);
  };

  const renamePath = (from: string, to: string) => {
    const wasActive = active() === from;
    const wasEntry = entry() === from;
    setFiles((prev) => renameFile(prev, from, to));
    remapRemotePathMetadata((path) => (path === from ? to : path));
    if (wasActive) setActive(to);
    flush();
    if (wasEntry) setEntry(engineOf(to) ? to : fallbackEntry(from, files()));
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
    remapRemotePathMetadata(mapPath);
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

  return {
    view,
    projects,
    userTemplates,
    activeProjectId,
    activeProject,
    files,
    setFiles,
    active,
    setActive,
    entry,
    setEntry,
    engine,
    saveState,
    storeReady: storeReadySignal,
    storeInitializing,
    paths,
    targets,
    sourcePaths,
    pdfName,
    activeIsBinary,
    editorText,
    onProjectApplied,
    onRecordOpened,
    flushSave,
    refreshProjects,
    createProjectFromDataAndOpen,
    saveRemoteSnapshot,
    updateProjectRemoteOnly,
    openProjectsView,
    handleOpenProject,
    handleCreateProject,
    handleRenameProject,
    handleDeleteProject,
    handleSaveCurrentAsTemplate,
    handleSaveProjectAsTemplate,
    handleRenameTemplate,
    handleDuplicateTemplate,
    handleDeleteTemplate,
    handleImportTemplate,
    runManualCompile,
    updateActiveFile,
    openFile,
    addFile,
    selectEntry,
    deleteFile,
    renamePath,
    duplicateFile,
    renameFolder,
    deleteFolder,
  };
}

export type ProjectStore = ReturnType<typeof useProjectStore>;
