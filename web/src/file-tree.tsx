import { createEffect, createMemo, createSignal, flush, For, onCleanup, Show } from "solid-js";
import {
  binaryTypeOf,
  buildTree,
  duplicatePath,
  engineOf,
  imageTypeOf,
  MAIN_FILE,
  normalizePath,
  TEX_MAIN_FILE,
  toDataUrl,
  validateNewPath,
  type TreeNode,
} from "./files";
import { MAX_REMOTE_FILE_BYTES } from "./github-remote";
import { t } from "./i18n";
import { FileIcon, Icon, type IconName } from "./icons";

/** 改名で越えられない区分。中身の持ち方と開き方が違う */
function kindOf(path: string): "image" | "pdf" | "text" {
  if (imageTypeOf(path)) return "image";
  return binaryTypeOf(path) ? "pdf" : "text";
}

type ContextMenuState = {
  kind: "file" | "folder";
  path: string;
  x: number;
  y: number;
  triggerPath: string;
};

type CreateState = {
  parent: string;
  kind: "file" | "folder";
};

type MenuAction = {
  label: string;
  icon: IconName;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
};

/**
 * 原稿のファイル一覧。パスから導くフォルダ階層で並べ、フォルダは開閉できる。
 * 保存形式はパス→内容のままで、フォルダは表示上の派生にすぎない。
 * main.typ は保存形式の前提なので削除させない。main.typ と main.tex は
 * コンパイルのエントリなので名前を変えさせない。
 */
export function FileTree(props: {
  paths: string[];
  active: string;
  /** コンパイル対象のファイル */
  entry: string;
  showInternalFiles?: boolean;
  onSetEntry: (path: string) => void;
  onSelect: (path: string) => void;
  /** content は素材の取り込みだけが渡す */
  onAdd: (path: string, content?: string) => void;
  onDuplicate?: (from: string, to: string) => void;
  onDelete: (path: string) => void;
  onRename: (from: string, to: string) => void;
  onRenameFolder?: (from: string, to: string) => void;
  onDeleteFolder?: (path: string) => boolean;
}) {
  const [error, setError] = createSignal<string>();
  // 開いたフォルダのパス。既定は空で、全フォルダを閉じた状態にする
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set());
  // 新規フォルダ作成直後など、配下ファイルがまだ無いフォルダの表示用
  const [virtualFolders, setVirtualFolders] = createSignal<readonly string[]>([]);
  // 追加先のフォルダパス（"" はルート）
  const [target, setTarget] = createSignal<string>("");
  // 名前を変更中のファイルまたはフォルダ
  const [renaming, setRenaming] = createSignal<{ kind: "file" | "folder"; path: string }>();
  const [renameError, setRenameError] = createSignal<string>();
  // コンテキストメニューから開始したフォルダ配下の新規作成
  const [creating, setCreating] = createSignal<CreateState>();
  const [createError, setCreateError] = createSignal<string>();
  // 右クリック / Shift+F10 のコンテキストメニュー
  const [menu, setMenu] = createSignal<ContextMenuState>();
  const [menuPos, setMenuPos] = createSignal<{ x: number; y: number }>({ x: 0, y: 0 });

  let input: HTMLInputElement | undefined = undefined;
  let picker: HTMLInputElement | undefined = undefined;
  let nav: HTMLElement | undefined = undefined;
  let menuEl: HTMLDivElement | undefined = undefined;

  // .review/ はレビュー形式が置き場所を決めているため、画面からは名前を変えない
  const isReviewPath = (path: string) => path === ".review" || path.startsWith(".review/");

  // 本文の編集で paths の配列が作り直されても、行（と名前の入力欄）は作り直さない
  const pathKey = createMemo(() => {
    const visible = props.showInternalFiles
      ? props.paths
      : props.paths.filter((path) => !isReviewPath(path));
    return visible.join("\n");
  });
  const tree = createMemo(() => {
    const list = pathKey() === "" ? [] : pathKey().split("\n");
    return buildTree(list, virtualFolders());
  });

  const collectFolderPaths = (nodes: TreeNode[], out = new Set<string>()): Set<string> => {
    for (const node of nodes) {
      if (node.kind === "folder") {
        out.add(node.path);
        collectFolderPaths(node.children, out);
      }
    }
    return out;
  };

  // 追加先のフォルダが配下ファイルの全削除などで消えたら、ルートへ戻す
  createEffect(
    () => ({ target: target(), tree: tree() }),
    ({ target: current, tree: nodes }) => {
      if (current === "") return;
      if (!collectFolderPaths(nodes).has(current)) setTarget("");
    },
  );

  // 配下ファイルが作られた仮想フォルダは、実フォルダ由来で表示されるため一覧から外す
  createEffect(
    () => pathKey(),
    (key) => {
      const current = virtualFolders();
      if (current.length === 0) return;
      const list = key.split("\n");
      const remaining = current.filter(
        (folder) => !list.some((filePath) => filePath.startsWith(`${folder}/`)),
      );
      if (remaining.length !== current.length) setVirtualFolders(remaining);
    },
  );

  const toggleFolder = (path: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const openFolder = (path: string) => {
    setOpened((prev) => {
      if (prev.has(path)) return prev;
      const next = new Set(prev);
      next.add(path);
      return next;
    });
  };

  const openAncestors = (path: string) => {
    const segments = path.split("/");
    for (let i = 1; i < segments.length; i++) openFolder(segments.slice(0, i).join("/"));
  };

  // アクティブなファイルがフォルダ配下へ移ったとき、その親フォルダだけを開く（ルートファイル時は全閉じのまま）
  createEffect(
    () => props.active,
    (activePath) => {
      openAncestors(activePath);
    },
  );

  const addInto = (path: string) => {
    setTarget(path);
    openFolder(path);
    input?.focus();
  };

  const focusPath = (path: string) => {
    for (const button of nav?.querySelectorAll<HTMLElement>("[data-path]") ?? []) {
      if (button.dataset.path === path) {
        button.focus();
        return;
      }
    }
  };

  const canRename = (path: string) =>
    path !== MAIN_FILE && path !== TEX_MAIN_FILE && !isReviewPath(path);
  const canRenameFolder = (path: string) => !isReviewPath(path);
  const canDeleteFolder = (path: string) =>
    !isReviewPath(path) && !props.paths.some((p) => p === MAIN_FILE && p.startsWith(`${path}/`));

  const closeMenu = (restoreFocus = false) => {
    const current = menu();
    if (!current) return;
    setMenu(undefined);
    if (restoreFocus) {
      flush();
      focusPath(current.triggerPath);
    }
  };

  const openContextMenu = (
    kind: "file" | "folder",
    path: string,
    x: number,
    y: number,
    triggerPath = path,
  ) => {
    setMenuPos({ x, y });
    setMenu({ kind, path, x, y, triggerPath });
    flush();
    if (menuEl) {
      const rect = menuEl.getBoundingClientRect();
      const margin = 8;
      const maxX = Math.max(margin, window.innerWidth - rect.width - margin);
      const maxY = Math.max(margin, window.innerHeight - rect.height - margin);
      setMenuPos({
        x: Math.max(margin, Math.min(x, maxX)),
        y: Math.max(margin, Math.min(y, maxY)),
      });
      const firstItem = menuEl.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
      firstItem?.focus();
    }
  };

  // メニューが開いている間だけ、外側クリック・リサイズ・スクロールで閉じる
  createEffect(
    () => menu(),
    (current) => {
      if (!current) return;
      const onPointerDown = (event: PointerEvent) => {
        if (menuEl && menuEl.contains(event.target as Node)) return;
        event.preventDefault();
        closeMenu(true);
      };
      const onResizeOrScroll = () => closeMenu(false);
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("resize", onResizeOrScroll);
      window.addEventListener("scroll", onResizeOrScroll, true);
      onCleanup(() => {
        window.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("resize", onResizeOrScroll);
        window.removeEventListener("scroll", onResizeOrScroll, true);
      });
    },
  );

  const startRename = (path: string, kind: "file" | "folder" = "file") => {
    setCreating(undefined);
    setCreateError(undefined);
    setRenameError(undefined);
    setRenaming({ kind, path });
    flush();
    const field = nav?.querySelector<HTMLInputElement>(".file-rename input");
    if (!field) return;
    // value 属性で束縛すると、エラー表示の再描画で打った内容が元の名前に戻る
    field.value = path;
    field.focus();
    // 打ち直すのは多くがファイル名・フォルダ名なので、拡張子を除いた名前の部分を選んでおく
    const start = path.lastIndexOf("/") + 1;
    const dot = kind === "file" ? path.lastIndexOf(".") : -1;
    field.setSelectionRange(start, dot > start ? dot : path.length);
  };

  const endRename = (focus?: string) => {
    setRenaming(undefined);
    setRenameError(undefined);
    flush();
    if (focus !== undefined) focusPath(focus);
  };

  const submitRename = (event: SubmitEvent, from: string, kind: "file" | "folder") => {
    event.preventDefault();
    const field = (event.currentTarget as HTMLFormElement).querySelector("input");
    const to = normalizePath(field?.value ?? "");
    if (to === from) return endRename(from);

    const existingFolders = [...collectFolderPaths(tree())];
    if (kind === "folder") {
      const problem =
        validateNewPath(to, props.paths, existingFolders) ??
        (to.startsWith(`${from}/`) ? t("tree.error.moveIntoSelf") : undefined);
      setRenameError(problem);
      if (problem) return;
      setOpened((prev) => {
        const next = new Set<string>();
        for (const folder of prev) {
          if (folder === from) next.add(to);
          else if (folder.startsWith(`${from}/`)) next.add(`${to}${folder.slice(from.length)}`);
          else next.add(folder);
        }
        return next;
      });
      openAncestors(to);
      setVirtualFolders((prev) =>
        prev.map((folder) => {
          if (folder === from) return to;
          if (folder.startsWith(`${from}/`)) return `${to}${folder.slice(from.length)}`;
          return folder;
        }),
      );
      if (target() === from || target().startsWith(`${from}/`)) {
        setTarget(`${to}${target().slice(from.length)}`);
      }
      setRenaming(undefined);
      props.onRenameFolder?.(from, to);
      endRename(to);
      return;
    }

    const problem =
      validateNewPath(to, props.paths, existingFolders) ??
      (kindOf(from) !== kindOf(to) ? t("tree.error.swapImageExt") : undefined);
    setRenameError(problem);
    if (problem) return;
    // 移動先のフォルダが閉じていると、変更後の行が見えなくなる
    openAncestors(to);
    setRenaming(undefined);
    props.onRename(from, to);
    endRename(to);
  };

  const startCreateIn = (parent: string, kind: "file" | "folder") => {
    setRenaming(undefined);
    setRenameError(undefined);
    setCreateError(undefined);
    openFolder(parent);
    setCreating({ parent, kind });
    flush();
    nav?.querySelector<HTMLInputElement>(".file-create input")?.focus();
  };

  const endCreate = (focus?: string) => {
    setCreating(undefined);
    setCreateError(undefined);
    flush();
    if (focus !== undefined) focusPath(focus);
  };

  const submitCreate = (event: SubmitEvent, state: CreateState) => {
    event.preventDefault();
    const field = (event.currentTarget as HTMLFormElement).querySelector("input");
    const raw = normalizePath(field?.value ?? "");
    const fullPath = raw === "" ? "" : `${state.parent}/${raw}`;

    const existingFolders = [...collectFolderPaths(tree())];
    if (state.kind === "folder") {
      const problem = validateNewPath(fullPath, props.paths, existingFolders);
      setCreateError(problem);
      if (problem) return;
      openAncestors(fullPath);
      setVirtualFolders((prev) => (prev.includes(fullPath) ? prev : [...prev, fullPath]));
      endCreate(fullPath);
      return;
    }

    const problem =
      validateNewPath(fullPath, props.paths, existingFolders) ??
      (binaryTypeOf(fullPath) ? t("tree.error.importImageBelow") : undefined);
    setCreateError(problem);
    if (problem) return;
    openAncestors(fullPath);
    setCreating(undefined);
    setCreateError(undefined);
    props.onAdd(fullPath);
    flush();
    focusPath(fullPath);
  };

  const handleDuplicate = (path: string) => {
    const copyPath = duplicatePath(path, props.paths);
    openAncestors(copyPath);
    props.onDuplicate?.(path, copyPath);
  };

  const handleCopyPath = (path: string) => {
    void navigator.clipboard?.writeText(path).catch(() => {});
  };

  const handleDeleteFolder = (path: string) => {
    const hasRealFiles = props.paths.some((p) => p.startsWith(`${path}/`));
    if (hasRealFiles) {
      const deleted = props.onDeleteFolder?.(path) ?? false;
      if (!deleted) return;
    }
    setVirtualFolders((prev) =>
      prev.filter((folder) => folder !== path && !folder.startsWith(`${path}/`)),
    );
    if (target() === path || target().startsWith(`${path}/`)) setTarget("");
  };

  const menuActions = createMemo<MenuAction[]>(() => {
    const current = menu();
    if (!current) return [];
    if (current.kind === "folder") {
      return [
        {
          label: t("tree.menu.newFile"),
          icon: "file-plus",
          disabled: isReviewPath(current.path),
          onSelect: () => {
            closeMenu(false);
            startCreateIn(current.path, "file");
          },
        },
        {
          label: t("tree.menu.newFolder"),
          icon: "folder-plus",
          disabled: isReviewPath(current.path),
          onSelect: () => {
            closeMenu(false);
            startCreateIn(current.path, "folder");
          },
        },
        {
          label: t("common.rename"),
          icon: "pencil",
          disabled: !canRenameFolder(current.path),
          separatorBefore: true,
          onSelect: () => {
            closeMenu(false);
            startRename(current.path, "folder");
          },
        },
        {
          label: t("common.delete"),
          icon: "trash-2",
          danger: true,
          disabled: !canDeleteFolder(current.path),
          onSelect: () => {
            closeMenu(false);
            handleDeleteFolder(current.path);
          },
        },
      ];
    }

    const canSetEntry = Boolean(engineOf(current.path));
    const isEntry = current.path === props.entry;
    const actions: MenuAction[] = [
      {
        label: t("common.rename"),
        icon: "pencil",
        disabled: !canRename(current.path),
        onSelect: () => {
          closeMenu(false);
          startRename(current.path, "file");
        },
      },
      {
        label: t("common.duplicate"),
        icon: "copy",
        disabled: isReviewPath(current.path),
        onSelect: () => {
          closeMenu(false);
          handleDuplicate(current.path);
        },
      },
      {
        label: t("common.copyPath"),
        icon: "clipboard",
        separatorBefore: true,
        onSelect: () => {
          closeMenu(true);
          handleCopyPath(current.path);
        },
      },
    ];
    if (canSetEntry) {
      actions.push({
        label: t("tree.menu.setMain"),
        icon: "target",
        disabled: isEntry,
        onSelect: () => {
          closeMenu(true);
          props.onSetEntry(current.path);
        },
      });
    }
    actions.push({
      label: t("common.delete"),
      icon: "trash-2",
      danger: true,
      disabled: current.path === MAIN_FILE,
      separatorBefore: true,
      onSelect: () => {
        closeMenu(false);
        props.onDelete(current.path);
      },
    });
    return actions;
  });

  const onMenuKeyDown = (event: KeyboardEvent) => {
    const items = [
      ...(menuEl?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []),
    ];
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    } else if (event.key === "ArrowDown" && items.length > 0) {
      event.preventDefault();
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp" && items.length > 0) {
      event.preventDefault();
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home" && items.length > 0) {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End" && items.length > 0) {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  // 上下で行を移り、左右でフォルダを開閉し、F2 で名前を変え、Shift+F10 / ContextMenu でメニューを開く
  const onTreeKeyDown = (event: KeyboardEvent) => {
    const row = event.target as HTMLElement;
    const path = row.dataset.path;
    if (path === undefined) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const rows = [...(nav?.querySelectorAll<HTMLElement>("[data-path]") ?? [])];
      rows[rows.indexOf(row) + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
    } else if (event.key === "ArrowLeft" && row.classList.contains("folder-name")) {
      if (opened().has(path)) toggleFolder(path);
    } else if (event.key === "ArrowRight" && row.classList.contains("folder-name")) {
      openFolder(path);
    } else if (event.key === "F2" && row.classList.contains("file-name") && canRename(path)) {
      startRename(path, "file");
    } else if (
      event.key === "F2" &&
      row.classList.contains("folder-name") &&
      canRenameFolder(path)
    ) {
      startRename(path, "folder");
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      const rect = row.getBoundingClientRect();
      const kind = row.classList.contains("folder-name") ? "folder" : "file";
      openContextMenu(kind, path, rect.left + 16, rect.bottom + 4, path);
    } else {
      return;
    }
    event.preventDefault();
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const indent = `padding-left: ${depth * 14}px`;
    if (node.kind === "file") {
      const isRenamingThis = () => renaming()?.kind === "file" && renaming()?.path === node.path;
      return (
        <li
          class={node.path === props.active ? "active" : undefined}
          style={indent}
          onContextMenu={(event) => {
            if (isRenamingThis()) return;
            event.preventDefault();
            openContextMenu("file", node.path, event.clientX, event.clientY, node.path);
          }}
        >
          <Show
            when={isRenamingThis()}
            fallback={
              <>
                <button
                  type="button"
                  class="file-name"
                  data-path={node.path}
                  aria-label={node.path}
                  aria-current={node.path === props.active ? "true" : undefined}
                  onClick={() => props.onSelect(node.path)}
                >
                  <span class="file-icon">
                    <FileIcon path={node.path} />
                  </span>
                  <span class="file-label">{node.name}</span>
                </button>
                <Show when={node.path === props.entry}>
                  <span
                    class="entry-mark"
                    role="img"
                    aria-label={t("tree.entryMark")}
                    title={t("tree.entryMark")}
                  >
                    <Icon name="target" />
                  </span>
                </Show>
                <Show when={node.path !== props.entry && engineOf(node.path)}>
                  <button
                    type="button"
                    class="file-action file-entry-button"
                    aria-label={t("tree.setEntryAria", { path: node.path })}
                    title={t("tree.setEntry")}
                    onClick={() => props.onSetEntry(node.path)}
                  >
                    <Icon name="play" />
                  </button>
                </Show>
                <Show when={canRename(node.path)}>
                  <button
                    type="button"
                    class="file-action file-rename-button"
                    aria-label={t("tree.renameAria", { path: node.path })}
                    title={t("tree.renameTitle")}
                    onClick={() => startRename(node.path, "file")}
                  >
                    <Icon name="pencil" />
                  </button>
                </Show>
                <Show when={node.path !== MAIN_FILE}>
                  <button
                    type="button"
                    class="file-action file-delete"
                    aria-label={t("tree.deleteAria", { path: node.path })}
                    title={t("common.delete")}
                    onClick={() => props.onDelete(node.path)}
                  >
                    <Icon name="x" />
                  </button>
                </Show>
              </>
            }
          >
            <form class="file-rename" onSubmit={(event) => submitRename(event, node.path, "file")}>
              <input
                type="text"
                aria-label={t("tree.newNameAria", { path: node.path })}
                aria-invalid={renameError() ? "true" : undefined}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.isComposing) return;
                  event.preventDefault();
                  endRename(node.path);
                }}
                onBlur={() => {
                  if (renaming()?.kind === "file" && renaming()?.path === node.path) endRename();
                }}
              />
              <Show when={renameError()}>
                <p class="file-error" role="alert">
                  {renameError()}
                </p>
              </Show>
            </form>
          </Show>
        </li>
      );
    }

    const isOpen = () => opened().has(node.path);
    const isRenamingThis = () => renaming()?.kind === "folder" && renaming()?.path === node.path;
    const isCreatingHere = () => creating()?.parent === node.path;

    return (
      <li class="folder">
        <div
          class="folder-row"
          style={indent}
          onClick={(event) => {
            if (isRenamingThis()) return;
            // 行余白クリックでも開閉する（内側の操作ボタンはそれぞれの handler が扱う）
            if (event.target === event.currentTarget) toggleFolder(node.path);
          }}
          onContextMenu={(event) => {
            if (isRenamingThis()) return;
            event.preventDefault();
            openContextMenu("folder", node.path, event.clientX, event.clientY, node.path);
          }}
        >
          <Show
            when={isRenamingThis()}
            fallback={
              <>
                <button
                  type="button"
                  class="folder-toggle"
                  aria-expanded={isOpen() ? "true" : "false"}
                  aria-label={
                    isOpen()
                      ? t("tree.folderCloseAria", { path: node.path })
                      : t("tree.folderOpenAria", { path: node.path })
                  }
                  onClick={() => toggleFolder(node.path)}
                >
                  <Icon name="chevron-right" />
                </button>
                <button
                  type="button"
                  class="folder-name"
                  data-path={node.path}
                  aria-expanded={isOpen() ? "true" : "false"}
                  onClick={() => toggleFolder(node.path)}
                >
                  {node.name}
                </button>
                <Show when={!isReviewPath(node.path)}>
                  <button
                    type="button"
                    class="file-action folder-add"
                    aria-label={t("tree.addFileToFolderAria", { path: node.path })}
                    title={t("tree.addFileToFolderTitle")}
                    onClick={() => addInto(node.path)}
                  >
                    <Icon name="file-plus" />
                  </button>
                </Show>
              </>
            }
          >
            <form
              class="file-rename"
              onSubmit={(event) => submitRename(event, node.path, "folder")}
            >
              <input
                type="text"
                aria-label={t("tree.newNameAria", { path: node.path })}
                aria-invalid={renameError() ? "true" : undefined}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.isComposing) return;
                  event.preventDefault();
                  endRename(node.path);
                }}
                onBlur={() => {
                  if (renaming()?.kind === "folder" && renaming()?.path === node.path) endRename();
                }}
              />
              <Show when={renameError()}>
                <p class="file-error" role="alert">
                  {renameError()}
                </p>
              </Show>
            </form>
          </Show>
        </div>
        <Show when={isOpen()}>
          <ul class="folder-children">
            <Show when={isCreatingHere() && creating()}>
              {(state) => (
                <li class="file-create-row" style={`padding-left: ${(depth + 1) * 14}px`}>
                  <form class="file-create" onSubmit={(event) => submitCreate(event, state())}>
                    <input
                      type="text"
                      placeholder={
                        state().kind === "folder"
                          ? t("tree.newFolderPlaceholder")
                          : props.active.endsWith(".tex")
                            ? "chapter.tex"
                            : "chapter.typ"
                      }
                      aria-label={
                        state().kind === "folder"
                          ? t("tree.createFolderAria", { path: state().parent })
                          : t("tree.createFileAria", { path: state().parent })
                      }
                      aria-invalid={createError() ? "true" : undefined}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape" || event.isComposing) return;
                        event.preventDefault();
                        endCreate(state().parent);
                      }}
                      onBlur={() => {
                        if (creating()) endCreate();
                      }}
                    />
                    <Show when={createError()}>
                      <p class="file-error" role="alert">
                        {createError()}
                      </p>
                    </Show>
                  </form>
                </li>
              )}
            </Show>
            <For each={node.children}>{(child) => renderNode(child, depth + 1)}</For>
          </ul>
        </Show>
      </li>
    );
  };

  const inTarget = (name: string) => {
    const dest = target();
    return dest !== "" && !name.startsWith(`${dest}/`) ? `${dest}/${name}` : name;
  };

  const importFiles = async (picker: HTMLInputElement) => {
    const problems: string[] = [];
    const picked = [...(picker.files ?? [])];
    // 同じファイルを選び直しても change が出るようにする
    picker.value = "";
    // 読み込み中に追加先を変えても、選んだ時点のフォルダへ入れる
    const sources = picked.map((file) => ({ file, path: inTarget(file.name) }));
    for (const { file, path } of sources) {
      const type = binaryTypeOf(path);
      if (!type && !path.endsWith(".bib") && !path.endsWith(".bst")) {
        problems.push(t("tree.error.unsupportedFile", { name: file.name }));
        continue;
      }
      // 超える PDF と画像は GitHub へ保存できず、次の取り込みでも読み込まれない
      if (type && file.size > MAX_REMOTE_FILE_BYTES) {
        problems.push(t("tree.error.fileTooLarge", { name: file.name }));
        continue;
      }
      try {
        const content = type
          ? toDataUrl(type, new Uint8Array(await file.arrayBuffer()))
          : await file.text();
        const problem = validateNewPath(path, props.paths, [...collectFolderPaths(tree())]);
        if (problem) problems.push(problem);
        else props.onAdd(path, content);
      } catch {
        problems.push(t("tree.error.readFailed", { name: file.name }));
      }
    }
    setError(problems.join(t("tree.error.separator")) || undefined);
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!input) return;
    const path = inTarget(normalizePath(input.value));
    const problem =
      validateNewPath(path, props.paths, [...collectFolderPaths(tree())]) ??
      (binaryTypeOf(path) ? t("tree.error.importImageRight") : undefined);
    setError(problem);
    if (problem) return;
    openAncestors(path);
    input.value = "";
    props.onAdd(path);
  };

  return (
    <nav ref={nav} class="file-tree" aria-label={t("tree.ariaLabel")}>
      <ul onKeyDown={onTreeKeyDown}>
        <For each={tree()}>{(node) => renderNode(node, 0)}</For>
      </ul>
      <Show when={target()}>
        {(dest) => <p class="file-add-target">{t("tree.addTarget", { path: dest() })}</p>}
      </Show>
      <form class="file-add" onSubmit={submit}>
        <input
          ref={input}
          type="text"
          placeholder={props.active.endsWith(".tex") ? "chapter.tex" : "chapter.typ"}
          aria-label={t("tree.newFileAria")}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing) return;
            event.currentTarget.value = "";
            setTarget("");
            setError(undefined);
          }}
        />
        <button type="submit">
          <Icon name="file-plus" />
          {t("common.add")}
        </button>
        <button
          type="button"
          class="file-import"
          aria-label={t("tree.importAria")}
          title={t("tree.importAria")}
          onClick={() => picker?.click()}
        >
          <Icon name="image-plus" />
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf,.pdf,.bib,.bst"
          onChange={(event) => void importFiles(event.currentTarget)}
        />
      </form>
      <Show when={error()}>
        <p class="file-error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={menu()}>
        {(current) => (
          <div
            ref={menuEl}
            class="tree-context-menu"
            role="menu"
            aria-label={t("tree.menuAria", { path: current().path })}
            style={`left: ${menuPos().x}px; top: ${menuPos().y}px`}
            onKeyDown={onMenuKeyDown}
          >
            <For each={menuActions()}>
              {(action) => (
                <>
                  <Show when={action.separatorBefore}>
                    <div class="tree-context-separator" role="separator" />
                  </Show>
                  <button
                    type="button"
                    role="menuitem"
                    class={action.danger ? "tree-context-item is-danger" : "tree-context-item"}
                    disabled={action.disabled}
                    aria-disabled={action.disabled ? "true" : "false"}
                    onClick={() => {
                      if (!action.disabled) action.onSelect();
                    }}
                  >
                    <Icon name={action.icon} />
                    <span>{action.label}</span>
                  </button>
                </>
              )}
            </For>
          </div>
        )}
      </Show>
    </nav>
  );
}
