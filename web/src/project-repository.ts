/**
 * ローカル作業コピーの保存先を差し替えるための境界（#156）。
 *
 * 画面側の状態フックはこのインターフェースだけを見る。自動保存（400ms）は常に
 * ローカル作業コピー（既定は IndexedDbProjectRepository）へ書き込み、
 * GitHub 連携（#9）は別モジュールの GitHubRemote と useGitSync で明示同期する。
 */

import {
  createProjectFromData,
  createProjectFromTemplate,
  deleteProject,
  ensureInitialProjects,
  getDefaultProjectStore,
  listProjects,
  openProject,
  renameProject,
  saveProjectRecord,
  updateProjectRemote,
  type ProjectRecord,
  type ProjectRemote,
  type ProjectStore,
  type ProjectTemplate,
} from "./projects";
import type { Files, Project } from "./files";

export interface CreateProjectOptions {
  title?: string;
  locale?: "ja" | "en";
}

export interface ProjectRepository {
  list(): Promise<ProjectRecord[]>;
  /** 保存先が空なら初期プロジェクトを用意して返す。空でなければ list と同じ */
  ensureInitial(): Promise<ProjectRecord[]>;
  create(template: ProjectTemplate, options?: CreateProjectOptions): Promise<ProjectRecord>;
  /** 任意のファイル群（GitHub リポジトリ取得・衝突退避など）からプロジェクトを作る */
  createFromData?(
    project: Project,
    options: { title: string; remote?: ProjectRemote },
  ): Promise<ProjectRecord>;
  /** 開いた記録（最終オープン時刻の更新を含む）を返す。無ければ undefined */
  open(id: string): Promise<ProjectRecord | undefined>;
  save(id: string, project: Project): Promise<ProjectRecord | undefined>;
  saveWithRemote?(
    id: string,
    project: Project,
    remote: ProjectRemote,
  ): Promise<ProjectRecord | undefined>;
  updateRemote?(id: string, remote: ProjectRemote): Promise<ProjectRecord | undefined>;
  rename(id: string, title: string): Promise<ProjectRecord | undefined>;
  remove(id: string): Promise<void>;
}

/** 初回起動時に、単一プロジェクト時代の localStorage から 1 件目を移行するための入力 */
export interface LegacyProjectSeed {
  storage: Storage;
  defaultMain: string;
  defaultTitle: string;
  seedFiles?: (project: Project, isFresh: boolean) => Files;
}

export interface IndexedDbProjectRepositoryOptions {
  store?: ProjectStore;
  legacy?: LegacyProjectSeed;
}

export class IndexedDbProjectRepository implements ProjectRepository {
  readonly #store: ProjectStore;
  readonly #legacy: LegacyProjectSeed | undefined;

  constructor(options: IndexedDbProjectRepositoryOptions = {}) {
    this.#store = options.store ?? getDefaultProjectStore();
    this.#legacy = options.legacy;
  }

  list() {
    return listProjects(this.#store);
  }

  ensureInitial() {
    const legacy = this.#legacy;
    if (!legacy) return this.list();
    return ensureInitialProjects(legacy.storage, legacy.defaultMain, legacy.defaultTitle, {
      store: this.#store,
      seedFiles: legacy.seedFiles,
    });
  }

  create(template: ProjectTemplate, options: CreateProjectOptions = {}) {
    return createProjectFromTemplate(template, { ...options, store: this.#store });
  }

  createFromData(project: Project, options: { title: string; remote?: ProjectRemote }) {
    return createProjectFromData(project, { ...options, store: this.#store });
  }

  open(id: string) {
    return openProject(id, { store: this.#store });
  }

  save(id: string, project: Project) {
    return saveProjectRecord(id, project, { store: this.#store });
  }

  saveWithRemote(id: string, project: Project, remote: ProjectRemote) {
    return saveProjectRecord(id, project, { store: this.#store, remote });
  }

  updateRemote(id: string, remote: ProjectRemote) {
    return updateProjectRemote(id, remote, { store: this.#store });
  }

  rename(id: string, title: string) {
    return renameProject(id, title, { store: this.#store });
  }

  remove(id: string) {
    return deleteProject(id, { store: this.#store });
  }
}
