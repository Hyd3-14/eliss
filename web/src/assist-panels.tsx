import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { FileHits, Heading, Hit } from "./assist";
import { t } from "./i18n";
import { Icon } from "./icons";

export function Outline(props: { headings: Heading[]; onSelect: (heading: Heading) => void }) {
  return (
    <Show when={props.headings.length > 0}>
      <nav class="outline" aria-label={t("outline.title")}>
        <h2 class="panel-title">{t("outline.title")}</h2>
        <ul>
          <For each={props.headings}>
            {(heading) => (
              <li>
                <button
                  type="button"
                  class="outline-item"
                  style={{ "padding-left": `${8 + (heading.level - 1) * 10}px` }}
                  title={heading.title}
                  onClick={() => props.onSelect(heading)}
                >
                  {heading.title}
                </button>
              </li>
            )}
          </For>
        </ul>
      </nav>
    </Show>
  );
}

export function SearchPanel(props: {
  query: string;
  results: FileHits[];
  onQuery: (query: string) => void;
  onSelect: (path: string, hit: Hit) => void;
  onReplace: (replacement: string, paths: string[]) => void;
  onClose: () => void;
}) {
  const [replacement, setReplacement] = createSignal("");
  const total = () => props.results.reduce((sum, file) => sum + file.hits.length, 0);
  return (
    <section
      class="search-panel"
      aria-label={t("search.ariaLabel")}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
      }}
    >
      <div class="search-head">
        <h2 class="panel-title">{t("search.title")}</h2>
        <button
          type="button"
          class="icon-button"
          aria-label={t("search.close")}
          onClick={props.onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <input
        class="search-query"
        aria-label={t("search.queryLabel")}
        placeholder={t("search.queryPlaceholder")}
        value={props.query}
        onInput={(event) => props.onQuery(event.currentTarget.value)}
      />
      <input
        class="search-replacement"
        aria-label={t("search.replaceLabel")}
        placeholder={t("search.replacePlaceholder")}
        onInput={(event) => setReplacement(event.currentTarget.value)}
      />
      <div class="search-summary">
        <Show when={props.query !== ""}>
          <span role="status">
            {t("search.summary", { total: total(), files: props.results.length })}
          </span>
          <button
            type="button"
            class="button search-replace-all"
            disabled={total() === 0}
            onClick={() =>
              props.onReplace(
                replacement(),
                props.results.map((file) => file.path),
              )
            }
          >
            {t("search.replaceAll")}
          </button>
        </Show>
      </div>
      <ul class="search-results">
        <For each={props.results}>
          {(file) => (
            <li>
              <div class="search-file">
                <span class="search-path" title={file.path}>
                  {file.path}
                </span>
                <span class="search-count">{file.hits.length}</span>
                <button
                  type="button"
                  class="icon-button"
                  aria-label={t("search.replaceFile", { path: file.path })}
                  title={t("search.replaceFile", { path: file.path })}
                  onClick={() => props.onReplace(replacement(), [file.path])}
                >
                  <Icon name="replace" />
                </button>
              </div>
              <ul>
                {/* shortcut: 1ファイル100件まで表示する。全件を辿る必要が出たら仮想化する */}
                <For each={file.hits.slice(0, 100)}>
                  {(hit) => (
                    <li>
                      <button
                        type="button"
                        class="search-hit"
                        onClick={() => props.onSelect(file.path, hit)}
                      >
                        <span class="search-line">{hit.line}</span>
                        {hit.before}
                        <mark>{hit.match}</mark>
                        {hit.after}
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}

export interface Command {
  label: string;
  /** キー操作の表示 */
  keys?: string;
  run: () => void;
}

/** 開いている間だけマウントする。空白区切りの語をすべて含む操作に絞る */
export function CommandPalette(props: {
  commands: Command[];
  onRun: (command: Command) => void;
  onClose: () => void;
}) {
  let dialog: HTMLDialogElement | undefined = undefined;
  let input: HTMLInputElement | undefined = undefined;
  const [query, setQuery] = createSignal("");
  const [index, setIndex] = createSignal(0);
  const matches = createMemo(() => {
    const words = query().toLowerCase().split(/\s+/);
    return props.commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
  });
  onSettled(() => {
    dialog?.showModal?.();
    input?.focus();
  });
  return (
    <dialog
      class="command-palette"
      aria-label={t("palette.ariaLabel")}
      ref={dialog}
      onClose={() => props.onClose()}
      onClick={(event) => {
        // 背景のクリックは dialog 自身が対象になる
        if (event.target === event.currentTarget) props.onClose();
      }}
      onKeyDown={(event) => {
        // 日本語入力の確定の Enter は操作の実行にしない
        if (event.isComposing) return;
        const count = matches().length;
        const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (move && count > 0) setIndex((index() + move + count) % count);
        else if (event.key === "Enter" && matches()[index()]) props.onRun(matches()[index()]);
        else if (event.key === "Escape") props.onClose();
        else return;
        event.preventDefault();
      }}
    >
      <input
        class="command-input"
        aria-label={t("palette.placeholder")}
        placeholder={t("palette.placeholder")}
        ref={input}
        onInput={(event) => {
          setQuery(event.currentTarget.value);
          setIndex(0);
        }}
      />
      <ul class="command-list">
        <For each={matches()}>
          {(command, i) => (
            <li>
              <button
                type="button"
                class="command-item"
                aria-current={i() === index() ? "true" : undefined}
                onClick={() => props.onRun(command)}
              >
                <span>{command.label}</span>
                <Show when={command.keys}>
                  <kbd>{command.keys}</kbd>
                </Show>
              </button>
            </li>
          )}
        </For>
      </ul>
    </dialog>
  );
}
