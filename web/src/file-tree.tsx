import { createSignal, For, Show } from "solid-js";
import { MAIN_FILE, normalizePath, validateNewPath } from "./files";

/**
 * 原稿のファイル一覧。パスは "dir/file.typ" の形のまま1階層の一覧で並べる。
 * main.typ はコンパイルのエントリなので削除させない。
 */
export function FileTree(props: {
  paths: string[];
  active: string;
  onSelect: (path: string) => void;
  onAdd: (path: string) => void;
  onDelete: (path: string) => void;
}) {
  const [error, setError] = createSignal<string>();
  let input: HTMLInputElement | undefined = undefined;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!input) return;
    const path = normalizePath(input.value);
    const problem = validateNewPath(path, props.paths);
    setError(problem);
    if (problem) return;
    input.value = "";
    props.onAdd(path);
  };

  return (
    <nav class="file-tree" aria-label="ファイル">
      <ul>
        <For each={props.paths}>
          {(path) => (
            <li class={path === props.active ? "active" : undefined}>
              <button
                type="button"
                class="file-name"
                aria-current={path === props.active ? "true" : undefined}
                onClick={() => props.onSelect(path)}
              >
                {path}
              </button>
              <Show when={path !== MAIN_FILE}>
                <button
                  type="button"
                  class="file-delete"
                  aria-label={`${path} を削除`}
                  onClick={() => props.onDelete(path)}
                >
                  ×
                </button>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <form class="file-add" onSubmit={submit}>
        <input
          ref={input}
          type="text"
          placeholder="chapter.typ"
          aria-label="新しいファイルのパス"
        />
        <button type="submit">追加</button>
      </form>
      <Show when={error()}>
        <p class="file-error" role="alert">
          {error()}
        </p>
      </Show>
    </nav>
  );
}
