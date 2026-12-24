import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Icon } from "./icons";
import { buildTree, MAIN_FILE, normalizePath, validateNewPath, type TreeNode } from "./files";

/**
 * 原稿のファイル一覧。パスから導くフォルダ階層で並べ、フォルダは開閉できる。
 * 保存形式はパス→内容のままで、フォルダは表示上の派生にすぎない。
 * main.typ は保存形式の前提なので削除させない。
 */
export function FileTree(props: {
  paths: string[];
  active: string;
  onSelect: (path: string) => void;
  onAdd: (path: string) => void;
  onDelete: (path: string) => void;
}) {
  const [error, setError] = createSignal<string>();
  // 閉じたフォルダのパス。既定は空で、全フォルダを開いた状態にする
  const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set());
  // 追加先のフォルダパス（"" はルート）
  const [target, setTarget] = createSignal<string>("");
  let input: HTMLInputElement | undefined = undefined;

  const tree = createMemo(() => buildTree(props.paths));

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

  const selectTarget = (path: string) => {
    // 選択中のフォルダをもう一度選んだら解除し、追加先をルートへ戻す
    if (target() === path) {
      setTarget("");
      return;
    }
    setTarget(path);
    // 閉じていたら開く。開いていればそのまま閉じない
    setClosed((prev) => {
      if (!prev.has(path)) return prev;
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const indent = `padding-left: ${depth * 14}px`;
    if (node.kind === "file") {
      return (
        <li class={node.path === props.active ? "active" : undefined} style={indent}>
          <button
            type="button"
            class="file-name"
            aria-label={node.path}
            aria-current={node.path === props.active ? "true" : undefined}
            onClick={() => props.onSelect(node.path)}
          >
            {node.name}
          </button>
          <Show when={node.path !== MAIN_FILE}>
            <button
              type="button"
              class="file-delete"
              aria-label={`${node.path} を削除`}
              onClick={() => props.onDelete(node.path)}
            >
              <Icon name="x" />
            </button>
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
            aria-pressed={target() === node.path ? "true" : "false"}
            onClick={() => selectTarget(node.path)}
          >
            {node.name}
          </button>
        </div>
        <Show when={isOpen()}>
          <ul>
            <For each={node.children}>{(child) => renderNode(child, depth + 1)}</For>
          </ul>
        </Show>
      </li>
    );
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!input) return;
    const normalized = normalizePath(input.value);
    const dest = target();
    const path =
      dest !== "" && !normalized.startsWith(`${dest}/`) ? `${dest}/${normalized}` : normalized;
    const problem = validateNewPath(path, props.paths);
    setError(problem);
    if (problem) return;
    input.value = "";
    props.onAdd(path);
  };

  return (
    <nav class="file-tree" aria-label="ファイル">
      <ul>
        <For each={tree()}>{(node) => renderNode(node, 0)}</For>
      </ul>
      <Show when={target()}>{(dest) => <p class="file-add-target">追加先: {dest()}/</p>}</Show>
      <form class="file-add" onSubmit={submit}>
        <input
          ref={input}
          type="text"
          placeholder={props.active.endsWith(".tex") ? "chapter.tex" : "chapter.typ"}
          aria-label="新しいファイルのパス"
        />
        <button type="submit">
          <Icon name="file-plus" />
          追加
        </button>
      </form>
      <Show when={error()}>
        <p class="file-error" role="alert">
          {error()}
        </p>
      </Show>
    </nav>
  );
}
