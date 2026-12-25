import { createSignal, For, Show } from "solid-js";
import { TagFields } from "./comment-composer";
import { Icon } from "./icons";
import {
  isStaleSuggestion,
  KIND_LABEL,
  reanchorCandidates,
  suggestionRange,
  type ReanchorCandidate,
  type ResolvedThread,
  type ReviewStatus,
  type ReviewTags,
} from "./review";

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
  /** 開いているファイルの本文。修正案を採用できるかの判定に使う */
  text: string;
  /** 他のファイルを対象にするスレッドの件数 */
  otherCount: number;
  selectedId?: string;
  acceptedId?: string;
  /** focus が false なら、エディタへフォーカスを移さずに示す */
  onSelect: (resolved: ResolvedThread, focus?: boolean) => void;
  /** コメントを追加する。失敗したら理由の文字列を返す */
  onAdd: (body: string, tags: ReviewTags) => string | undefined;
  onReply: (resolved: ResolvedThread, body: string) => void;
  onStatusChange: (resolved: ResolvedThread, status: "open" | "resolved") => void;
  onAccept: (resolved: ResolvedThread, suggestion: string) => void;
  /** 孤児を候補の範囲へ付け直す。候補を省くとエディタの選択範囲へ付け直し、失敗したら理由を返す */
  onReanchor: (resolved: ResolvedThread, candidate?: ReanchorCandidate) => string | undefined;
}) {
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [openOnly, setOpenOnly] = createSignal(false);
  const [blockingOnly, setBlockingOnly] = createSignal(false);
  const [kindFilter, setKindFilter] = createSignal("");
  const [tags, setTags] = createSignal<ReviewTags>({});
  const [reanchorError, setReanchorError] = createSignal<string>();
  // 返信の下書きはスレッドごとにパネルで持つ（選択を移しても消さない）
  const [replies, setReplies] = createSignal<Record<string, string>>({});
  const visible = () =>
    props.threads.filter(
      (r) =>
        (!openOnly() || r.status !== "resolved") &&
        (!blockingOnly() || r.thread.blocking === true) &&
        (kindFilter() === "" || r.thread.kind === kindFilter()),
    );
  const kindLabel = (kind: string | undefined) =>
    kind && Object.hasOwn(KIND_LABEL, kind)
      ? KIND_LABEL[kind as keyof typeof KIND_LABEL]
      : undefined;

  // 未対応の巡回は原稿の出現順。末尾の次は先頭、先頭の前は末尾に戻る
  const openThreads = () =>
    visible()
      .filter((r) => r.status === "open")
      .sort((a, b) => a.position.start - b.position.start);
  let list: HTMLUListElement | undefined = undefined;
  const step = (delta: 1 | -1) => {
    const open = openThreads();
    const current = open.findIndex((r) => r.thread.id === props.selectedId);
    const index =
      current === -1 ? (delta === 1 ? 0 : open.length - 1) : current + delta + open.length;
    const next = open[index % open.length];
    if (!next) return;
    props.onSelect(next, false);
    list
      ?.querySelector(`[data-thread-id="${next.thread.id}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };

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
    const problem = props.onAdd(body, tags());
    setError(problem);
    if (!problem) {
      setDraft("");
      setTags({});
    }
  };

  return (
    <section class="review-panel" aria-label="レビューコメント" tabindex={-1}>
      <div class="review-head">
        <h2>コメント（{visible().length}件）</h2>
        <div class="review-nav">
          <button
            type="button"
            class="icon-button"
            aria-label="前の未対応へ"
            title="前の未対応へ"
            disabled={openThreads().length === 0}
            onClick={() => step(-1)}
          >
            <Icon name="chevron-up" />
          </button>
          <button
            type="button"
            class="icon-button"
            aria-label="次の未対応へ"
            title="次の未対応へ"
            disabled={openThreads().length === 0}
            onClick={() => step(1)}
          >
            <Icon name="chevron-down" />
          </button>
        </div>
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
      <div class="review-filters">
        <select
          class="review-select"
          aria-label="種別で絞り込む"
          value={kindFilter()}
          onChange={(event) => setKindFilter(event.currentTarget.value)}
        >
          <option value="">すべての種別</option>
          <For each={Object.entries(KIND_LABEL)}>
            {([value, label]) => <option value={value}>{label}</option>}
          </For>
        </select>
        <button
          type="button"
          class="button review-filter review-filter-blocking"
          aria-pressed={blockingOnly() ? "true" : "false"}
          onClick={() => setBlockingOnly(!blockingOnly())}
        >
          <Icon name="list-filter" />
          ブロッカーのみ
        </button>
      </div>
      <Show
        when={visible().length > 0}
        fallback={
          <p class="review-empty">
            {props.threads.length === 0
              ? "このファイルへのコメントはまだありません。"
              : blockingOnly() || kindFilter() !== ""
                ? "条件に合うコメントはありません。"
                : "未対応のコメントはありません。"}
          </p>
        }
      >
        <ul class="review-list" ref={list}>
          <For each={visible()} keyed={(r) => r.thread.id}>
            {(item) => (
              <li
                class={`review-item status-${item().status}${
                  props.selectedId === item().thread.id ? " selected" : ""
                }${props.acceptedId === item().thread.id ? " is-accepted" : ""}`}
                data-thread-id={item().thread.id}
                data-accepted={props.acceptedId === item().thread.id ? "true" : undefined}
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
                  <Show when={item().thread.blocking === true}>
                    <span class="review-tag review-tag-blocking">ブロッカー</span>
                  </Show>
                  <Show when={kindLabel(item().thread.kind)}>
                    <span class="review-tag">{kindLabel(item().thread.kind)}</span>
                  </Show>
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
                <Show when={item().status === "orphaned" && props.selectedId === item().thread.id}>
                  <div class="review-candidates" role="group" aria-label="再アンカー候補">
                    <For
                      each={reanchorCandidates(props.text, item().thread.anchor, item().position)}
                      fallback={
                        <p class="review-candidates-empty">
                          似た箇所がありません。原稿を選択して付け直すか、解決してください。
                        </p>
                      }
                    >
                      {(candidate) => (
                        <div class="review-candidate">
                          <span class="review-meta">{candidate.line}行目</span>
                          <blockquote class="review-quote-text">{candidate.text}</blockquote>
                          <button
                            type="button"
                            class="button review-accept"
                            onClick={() => setReanchorError(props.onReanchor(item(), candidate))}
                          >
                            ここに再アンカー
                          </button>
                        </div>
                      )}
                    </For>
                    <button
                      type="button"
                      class="button review-status"
                      onClick={() => setReanchorError(props.onReanchor(item()))}
                    >
                      選択範囲に再アンカー
                    </button>
                    <Show when={reanchorError()}>
                      <p class="review-error" role="alert">
                        {reanchorError()}
                      </p>
                    </Show>
                  </div>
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
                        <Show when={comment.suggestion !== undefined}>
                          <div class="review-suggestion" role="group" aria-label="修正案">
                            <del>{comment.suggestion_for ?? item().thread.anchor.exact}</del>
                            <Show
                              when={comment.suggestion !== ""}
                              fallback={<p class="review-suggestion-empty">削除</p>}
                            >
                              <ins>{comment.suggestion}</ins>
                            </Show>
                            <Show when={item().status !== "resolved"}>
                              <button
                                type="button"
                                class="button review-accept"
                                disabled={
                                  isStaleSuggestion(item().thread, comment) ||
                                  !suggestionRange(item(), props.text)
                                }
                                onClick={() => props.onAccept(item(), comment.suggestion!)}
                              >
                                <Icon name="circle-check" />
                                採用
                              </button>
                              <Show
                                when={
                                  isStaleSuggestion(item().thread, comment) ||
                                  !suggestionRange(item(), props.text)
                                }
                              >
                                <p class="review-orphaned-note">
                                  {item().status === "orphaned" ||
                                  isStaleSuggestion(item().thread, comment)
                                    ? "原稿が変わったため採用できません。"
                                    : "引用文の位置を一意に特定できないため採用できません。"}
                                </p>
                              </Show>
                            </Show>
                          </div>
                        </Show>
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
                        {item().status === "resolved"
                          ? "再オープン"
                          : item().status === "orphaned"
                            ? "修正済みとして解決"
                            : "解決"}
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
        <TagFields tags={tags()} onChange={setTags} />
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
