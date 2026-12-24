import { createSignal, For, Show } from "solid-js";
import { Icon } from "./icons";
import type { ResolvedThread, ReviewStatus } from "./review";

const STATUS_LABEL: Record<ReviewStatus, string> = {
  open: "未対応",
  resolved: "解決",
  orphaned: "孤児",
};

function flatQuote(exact: string): string {
  return exact.replace(/\s+/g, " ").trim();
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
  onReply: (resolved: ResolvedThread, body: string) => void;
  onStatusChange: (resolved: ResolvedThread, status: "open" | "resolved") => void;
}) {
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [openOnly, setOpenOnly] = createSignal(false);
  // 返信の下書きはスレッドごとにパネルで持つ（選択を移しても消さない）
  const [replies, setReplies] = createSignal<Record<string, string>>({});
  const visible = () =>
    openOnly() ? props.threads.filter((r) => r.status !== "resolved") : props.threads;

  const submitReply = (event: SubmitEvent, resolved: ResolvedThread) => {
    event.preventDefault();
    const id = resolved.thread.id;
    const body = replies()[id] ?? "";
    if (body.trim() === "") return;
    props.onReply(resolved, body);
    setReplies((prev) => ({ ...prev, [id]: "" }));
  };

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
      <div class="review-head">
        <h2>コメント（{visible().length}件）</h2>
        <button
          type="button"
          class="button review-filter"
          aria-pressed={openOnly() ? "true" : "false"}
          onClick={() => setOpenOnly(!openOnly())}
        >
          <Icon name="list-filter" />
          未対応のみ
        </button>
      </div>
      <Show
        when={visible().length > 0}
        fallback={
          <p class="review-empty">
            {props.threads.length > 0
              ? "未対応のコメントはありません。"
              : "このファイルへのコメントはまだありません。"}
          </p>
        }
      >
        <ul class="review-list">
          <For each={visible()} keyed={(r) => r.thread.id}>
            {(item) => (
              <li
                class={`review-item status-${item().status}${
                  props.selectedId === item().thread.id ? " selected" : ""
                }`}
                data-thread-id={item().thread.id}
              >
                <button
                  type="button"
                  class="review-item-head"
                  aria-current={props.selectedId === item().thread.id ? "true" : undefined}
                  onClick={() => props.onSelect(item())}
                >
                  <span class={`review-badge badge-${item().status}`}>
                    {STATUS_LABEL[item().status]}
                  </span>
                  <span class="review-meta">
                    {item().position.line}行目 · コメント{item().thread.comments.length}件 ·{" "}
                    {formatDateTime(item().thread.created_at)}
                  </span>
                </button>
                <blockquote class="review-quote-text">
                  {flatQuote(item().thread.anchor.exact)}
                </blockquote>
                <Show when={item().status === "orphaned"}>
                  <p class="review-orphaned-note">
                    引用文が原稿から見つかりません（最後に解決できたのは {item().position.line}
                    行目付近です）。
                  </p>
                </Show>
                <ul class="review-comments">
                  <For each={item().thread.comments}>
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
                <Show when={props.selectedId === item().thread.id}>
                  <form class="review-reply" onSubmit={(event) => submitReply(event, item())}>
                    <textarea
                      aria-label="返信"
                      rows={2}
                      value={replies()[item().thread.id] ?? ""}
                      placeholder="返信"
                      onInput={(event) => {
                        const id = item().thread.id;
                        const value = event.currentTarget.value;
                        setReplies((prev) => ({ ...prev, [id]: value }));
                      }}
                    />
                    <div class="review-actions">
                      <button type="submit" class="button">
                        <Icon name="reply" />
                        返信
                      </button>
                      <button
                        type="button"
                        class="button review-status"
                        onClick={() =>
                          props.onStatusChange(
                            item(),
                            item().status === "resolved" ? "open" : "resolved",
                          )
                        }
                      >
                        <Icon name={item().status === "resolved" ? "rotate-ccw" : "circle-check"} />
                        {item().status === "resolved" ? "再オープン" : "解決"}
                      </button>
                    </div>
                  </form>
                </Show>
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
