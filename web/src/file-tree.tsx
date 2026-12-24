import { createEffect, createMemo, createSignal, flush, For, Show } from "solid-js";
import { Icon } from "./icons";
import {
  buildTree,
  engineOf,
  imageTypeOf,
  MAIN_FILE,
  normalizePath,
  TEX_MAIN_FILE,
  toDataUrl,
  validateNewPath,
  type TreeNode,
} from "./files";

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
  onSetEntry: (path: string) => void;
  onSelect: (path: string) => void;
  /** content は素材の取り込みだけが渡す */
  onAdd: (path: string, content?: string) => void;
  onDelete: (path: string) => void;
  onRename: (from: string, to: string) => void;
}) {
  const [error, setError] = createSignal<string>();
  // 閉じたフォルダのパス。既定は空で、全フォルダを開いた状態にする
  const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set());
  // 追加先のフォルダパス（"" はルート）
  const [target, setTarget] = createSignal<string>("");
  // 名前を変更中のファイルパス
  const [renaming, setRenaming] = createSignal<string>();
  const [renameError, setRenameError] = createSignal<string>();
  let input: HTMLInputElement | undefined = undefined;
  let picker: HTMLInputElement | undefined = undefined;
  let nav: HTMLElement | undefined = undefined;

  // 本文の編集で paths の配列が作り直されても、行（と名前の入力欄）は作り直さない
  const pathKey = createMemo(() => props.paths.join("\n"));
  const tree = createMemo(() => buildTree(pathKey().split("\n")));

  // 追加先のフォルダが配下ファイルの全削除などで消えたら、ルートへ戻す
  createEffect(
    () => ({ target: target(), tree: tree() }),
    ({ target: current, tree: nodes }) => {
      if (current === "") return;
      const folderPaths = new Set<string>();
      const walk = (level: TreeNode[]): void => {
        for (const node of level) {
          if (node.kind === "folder") {
            folderPaths.add(node.path);
            walk(node.children);
          }
        }
      };
      walk(nodes);
      if (!folderPaths.has(current)) setTarget("");
    },
  );

  const toggleFolder = (path: string) => {
    setClosed((prev) => {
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
    setClosed((prev) => {
      if (!prev.has(path)) return prev;
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
  };

  const addInto = (path: string) => {
    setTarget(path);
    openFolder(path);
    input?.focus();
  };

  const focusPath = (path: string) => {
    for (const button of nav?.querySelectorAll<HTMLElement>("[data-path]") ?? []) {
      if (button.dataset.path === path) button.focus();
    }
  };

  const startRename = (path: string) => {
    setRenameError(undefined);
    setRenaming(path);
    flush();
    const field = nav?.querySelector<HTMLInputElement>(".file-rename input");
    if (!field) return;
    // value 属性で束縛すると、エラー表示の再描画で打った内容が元の名前に戻る
    field.value = path;
    field.focus();
    // 打ち直すのは多くがファイル名なので、拡張子を除いた名前の部分を選んでおく
    const start = path.lastIndexOf("/") + 1;
    const dot = path.lastIndexOf(".");
    field.setSelectionRange(start, dot > start ? dot : path.length);
  };

  const endRename = (focus?: string) => {
    setRenaming(undefined);
    setRenameError(undefined);
    flush();
    if (focus !== undefined) focusPath(focus);
  };

  const submitRename = (event: SubmitEvent, from: string) => {
    event.preventDefault();
    const field = (event.currentTarget as HTMLFormElement).querySelector("input");
    const to = normalizePath(field?.value ?? "");
    if (to === from) return endRename(from);
    const problem =
      validateNewPath(to, props.paths) ??
      (!imageTypeOf(from) !== !imageTypeOf(to)
        ? "画像とそれ以外の拡張子は入れ替えられません"
        : undefined);
    setRenameError(problem);
    if (problem) return;
    // 移動先のフォルダが閉じていると、変更後の行が見えなくなる
    const segments = to.split("/");
    for (let i = 1; i < segments.length; i++) openFolder(segments.slice(0, i).join("/"));
    setRenaming(undefined);
    props.onRename(from, to);
    endRename(to);
  };

  // 上下で行を移り、左右でフォルダを開閉し、F2 で名前を変える
  const onTreeKeyDown = (event: KeyboardEvent) => {
    const row = event.target as HTMLElement;
    const path = row.dataset.path;
    if (path === undefined) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const rows = [...(nav?.querySelectorAll<HTMLElement>("[data-path]") ?? [])];
      rows[rows.indexOf(row) + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
    } else if (event.key === "ArrowLeft" && row.classList.contains("folder-name")) {
      if (!closed().has(path)) toggleFolder(path);
    } else if (event.key === "ArrowRight" && row.classList.contains("folder-name")) {
      openFolder(path);
    } else if (event.key === "F2" && canRename(path) && row.classList.contains("file-name")) {
      startRename(path);
    } else {
      return;
    }
    event.preventDefault();
  };

  // .review/ はレビュー形式が置き場所を決めているため、画面からは名前を変えない
  const canRename = (path: string) =>
    path !== MAIN_FILE && path !== TEX_MAIN_FILE && !path.startsWith(".review/");

  const selectTarget = (path: string) => {
    // 選択中のフォルダをもう一度選んだら解除し、追加先をルートへ戻す
    if (target() === path) {
      setTarget("");
      return;
    }
    setTarget(path);
    // 閉じていたら開く。開いていればそのまま閉じない
    openFolder(path);
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const indent = `padding-left: ${depth * 14}px`;
    if (node.kind === "file") {
      return (
        <li class={node.path === props.active ? "active" : undefined} style={indent}>
          <Show
            when={renaming() === node.path}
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
                  {node.name}
                </button>
                <Show when={node.path === props.entry}>
                  <span
                    class="entry-mark"
                    role="img"
                    aria-label="コンパイル対象"
                    title="コンパイル対象"
                  >
                    <Icon name="target" />
                  </span>
                </Show>
                <Show when={node.path !== props.entry && engineOf(node.path)}>
                  <button
                    type="button"
                    class="file-action file-entry-button"
                    aria-label={`${node.path} をコンパイル対象にする`}
                    title="コンパイル対象にする"
                    onClick={() => props.onSetEntry(node.path)}
                  >
                    <Icon name="play" />
                  </button>
                </Show>
                <Show when={canRename(node.path)}>
                  <button
                    type="button"
                    class="file-action file-rename-button"
                    aria-label={`${node.path} の名前を変更`}
                    title="名前を変更（F2）"
                    onClick={() => startRename(node.path)}
                  >
                    <Icon name="pencil" />
                  </button>
                </Show>
                <Show when={node.path !== MAIN_FILE}>
                  <button
                    type="button"
                    class="file-action file-delete"
                    aria-label={`${node.path} を削除`}
                    title="削除"
                    onClick={() => props.onDelete(node.path)}
                  >
                    <Icon name="x" />
                  </button>
                </Show>
              </>
            }
          >
            <form class="file-rename" onSubmit={(event) => submitRename(event, node.path)}>
              <input
                type="text"
                aria-label={`${node.path} の新しい名前`}
                aria-invalid={renameError() ? "true" : undefined}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.isComposing) return;
                  event.preventDefault();
                  endRename(node.path);
                }}
                onBlur={() => {
                  if (renaming() === node.path) endRename();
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
    const isOpen = () => !closed().has(node.path);
    return (
      <li class="folder">
        <div class="folder-row" style={indent}>
          <button
            type="button"
            class="folder-toggle"
            aria-expanded={isOpen() ? "true" : "false"}
            aria-label={isOpen() ? `${node.path} を閉じる` : `${node.path} を開く`}
            onClick={() => toggleFolder(node.path)}
          >
            <Show when={isOpen()} fallback={<Icon name="chevron-right" />}>
              <Icon name="chevron-down" />
            </Show>
          </button>
          <button
            type="button"
            class="folder-name"
            data-path={node.path}
            aria-pressed={target() === node.path ? "true" : "false"}
            onClick={() => selectTarget(node.path)}
          >
            {node.name}
          </button>
          <Show when={!`${node.path}/`.startsWith(".review/")}>
            <button
              type="button"
              class="file-action folder-add"
              aria-label={`${node.path} にファイルを追加`}
              title="ファイルを追加"
              onClick={() => addInto(node.path)}
            >
              <Icon name="file-plus" />
            </button>
          </Show>
        </div>
        <Show when={isOpen()}>
          <ul>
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
      const type = imageTypeOf(path);
      if (!type && !path.endsWith(".bib")) {
        problems.push(`${file.name} は画像でも .bib でもありません`);
        continue;
      }
      try {
        const content = type
          ? toDataUrl(type, new Uint8Array(await file.arrayBuffer()))
          : await file.text();
        const problem = validateNewPath(path, props.paths);
        if (problem) problems.push(problem);
        else props.onAdd(path, content);
      } catch {
        problems.push(`${file.name} を読み込めませんでした`);
      }
    }
    setError(problems.join("、") || undefined);
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!input) return;
    const path = inTarget(normalizePath(input.value));
    const problem =
      validateNewPath(path, props.paths) ??
      (imageTypeOf(path) ? "画像は右のボタンから取り込んでください" : undefined);
    setError(problem);
    if (problem) return;
    input.value = "";
    props.onAdd(path);
  };

  return (
    <nav ref={nav} class="file-tree" aria-label="ファイル">
      <ul onKeyDown={onTreeKeyDown}>
        <For each={tree()}>{(node) => renderNode(node, 0)}</For>
      </ul>
      <Show when={target()}>{(dest) => <p class="file-add-target">追加先: {dest()}/</p>}</Show>
      <form class="file-add" onSubmit={submit}>
        <input
          ref={input}
          type="text"
          placeholder={props.active.endsWith(".tex") ? "chapter.tex" : "chapter.typ"}
          aria-label="新しいファイルのパス"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing) return;
            event.currentTarget.value = "";
            setTarget("");
            setError(undefined);
          }}
        />
        <button type="submit">
          <Icon name="file-plus" />
          追加
        </button>
        <button
          type="button"
          class="file-import"
          aria-label="画像・bibを取り込む"
          title="画像・bibを取り込む"
          onClick={() => picker?.click()}
        >
          <Icon name="image-plus" />
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.bib"
          onChange={(event) => void importFiles(event.currentTarget)}
        />
      </form>
      <Show when={error()}>
        <p class="file-error" role="alert">
          {error()}
        </p>
      </Show>
    </nav>
  );
}
