import { createSignal, For, Show } from "solid-js";
import { Icon } from "./icons";
import type { ResolvedThread, ReviewStatus } from "./review";

const STATUS_LABEL: Record<ReviewStatus, string> = {
  open: "未対応",
  resolved: "解決",
  orphaned: "孤児",
};

function shortQuote(exact: string): string {
  const flat = exact.replace(/\s+/g, " ").trim();
  return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
}

/** ISO 8601 の日時を「12/16 19:05」の形にする。解釈できなければ元の文字列を返す */
function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * 開いているファイル宛てのレビューコメント一覧と、追加フォーム。
 * 対象範囲の決定（選択範囲、無ければカーソル位置の文）は呼び出し側が行い、
 * ここは本文の入力と表示だけを担う。
 */
export function ReviewPanel(props: {
  /** 開いているファイルを対象にするスレッド（解決し直した結果つき） */
  threads: ResolvedThread[];
  /** 他のファイルを対象にするスレッドの件数 */
  otherCount: number;
  selectedId?: string;
  onSelect: (resolved: ResolvedThread) => void;
  /** コメントを追加する。失敗したら理由の文字列を返す */
  onAdd: (body: string) => string | undefined;
}) {
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal<string>();

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const body = draft();
    if (body.trim() === "") {
      setError("コメント本文を入力してください");
      return;
    }
    const problem = props.onAdd(body);
    setError(problem);
    if (!problem) setDraft("");
  };

  return (
    <section class="review-panel" aria-label="レビューコメント">
      <h2>コメント（{props.threads.length}件）</h2>
      <Show
        when={props.threads.length > 0}
        fallback={<p class="review-empty">このファイルへのコメントはまだありません。</p>}
      >
        <ul class="review-list">
          <For each={props.threads}>
            {(resolved) => (
              <li
                class={`review-item status-${resolved.status}${
                  props.selectedId === resolved.thread.id ? " selected" : ""
                }`}
                data-thread-id={resolved.thread.id}
              >
                <button
                  type="button"
                  class="review-item-head"
                  aria-current={props.selectedId === resolved.thread.id ? "true" : undefined}
                  onClick={() => props.onSelect(resolved)}
                >
                  <span class={`review-badge badge-${resolved.status}`}>
                    {STATUS_LABEL[resolved.status]}
                  </span>
                  <span class="review-meta">
                    {resolved.position.line}行目 · コメント{resolved.thread.comments.length}件 ·{" "}
                    {formatDateTime(resolved.thread.created_at)}
                  </span>
                </button>
                <blockquote class="review-quote-text">
                  {shortQuote(resolved.thread.anchor.exact)}
                </blockquote>
                <Show when={resolved.status === "orphaned"}>
                  <p class="review-orphaned-note">
                    引用文が原稿から見つかりません（最後に解決できたのは {resolved.position.line}
                    行目付近です）。
                  </p>
                </Show>
                <ul class="review-comments">
                  <For each={resolved.thread.comments}>
                    {(comment) => (
                      <li>
                        <div class="review-comment-meta">
                          <span class="review-author">{comment.author}</span>
                          <time datetime={comment.created_at}>
                            {formatDateTime(comment.created_at)}
                          </time>
                        </div>
                        <p class="review-body">{comment.body}</p>
                      </li>
                    )}
                  </For>
                </ul>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.otherCount > 0}>
        <p class="review-other">
          他のファイルを対象にするコメントが {props.otherCount}{" "}
          件あります（そのファイルを開くと表示されます）。
        </p>
      </Show>
      <form class="review-add" onSubmit={submit}>
        <label for="review-draft">コメントを付ける</label>
        <textarea
          id="review-draft"
          rows={2}
          value={draft()}
          placeholder="選択した範囲（無ければカーソルのある文）へのコメント"
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <button type="submit" class="button">
          <Icon name="message-square-plus" />
          コメントを付ける
        </button>
        <Show when={error()}>
          <p class="review-error" role="alert">
            {error()}
          </p>
        </Show>
      </form>
    </section>
  );
}
