import { createSignal, For, Show } from "solid-js";
import { TagFields } from "./comment-composer";
import { formatDateTime, t, type MessageKey } from "./i18n";
import { Icon } from "./icons";
import {
  isStaleSuggestion,
  KIND_LABEL,
  reanchorCandidates,
  suggestionRange,
  type ReanchorCandidate,
  type ResolvedThread,
  type ReviewKind,
  type ReviewStatus,
  type ReviewTags,
} from "./review";

const STATUS_KEY: Record<ReviewStatus, MessageKey> = {
  open: "review.status.open",
  resolved: "review.status.resolved",
  orphaned: "review.status.orphaned",
};

const KIND_KEY: Record<ReviewKind, MessageKey> = {
  typo: "review.kind.typo",
  phrasing: "review.kind.phrasing",
  logic: "review.kind.logic",
  citation: "review.kind.citation",
  question: "review.kind.question",
};

function flatQuote(exact: string): string {
  return exact.replace(/\s+/g, " ").trim();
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
    kind && Object.hasOwn(KIND_KEY, kind) ? t(KIND_KEY[kind as ReviewKind]) : undefined;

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
      setError(t("review.error.emptyBody"));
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
    <section class="review-panel" aria-label={t("review.ariaLabel")} tabindex={-1}>
      <div class="review-head">
        <h2>{t("review.heading", { count: visible().length })}</h2>
        <div class="review-nav">
          <button
            type="button"
            class="icon-button"
            aria-label={t("review.prevOpen")}
            title={t("review.prevOpen")}
            disabled={openThreads().length === 0}
            onClick={() => step(-1)}
          >
            <Icon name="chevron-up" />
          </button>
          <button
            type="button"
            class="icon-button"
            aria-label={t("review.nextOpen")}
            title={t("review.nextOpen")}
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
          {t("review.openOnly")}
        </button>
      </div>
      <div class="review-filters">
        <select
          class="review-select"
          aria-label={t("review.filterKindAria")}
          value={kindFilter()}
          onChange={(event) => setKindFilter(event.currentTarget.value)}
        >
          <option value="">{t("review.allKinds")}</option>
          <For each={Object.keys(KIND_LABEL) as ReviewKind[]}>
            {(value) => <option value={value}>{t(KIND_KEY[value])}</option>}
          </For>
        </select>
        <button
          type="button"
          class="button review-filter review-filter-blocking"
          aria-pressed={blockingOnly() ? "true" : "false"}
          onClick={() => setBlockingOnly(!blockingOnly())}
        >
          <Icon name="list-filter" />
          {t("review.blockingOnly")}
        </button>
      </div>
      <Show
        when={visible().length > 0}
        fallback={
          <p class="review-empty">
            {props.threads.length === 0
              ? t("review.empty.none")
              : blockingOnly() || kindFilter() !== ""
                ? t("review.empty.filtered")
                : t("review.empty.noOpen")}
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
                onClick={(event) => {
                  if (
                    (event.target as Element).closest(
                      "button, a, input, textarea, select, label, form",
                    )
                  ) {
                    return;
                  }
                  const selection = window.getSelection();
                  if (
                    selection &&
                    !selection.isCollapsed &&
                    selection.anchorNode &&
                    event.currentTarget.contains(selection.anchorNode)
                  ) {
                    return;
                  }
                  if (props.selectedId === item().thread.id) return;
                  props.onSelect(item());
                }}
              >
                <button
                  type="button"
                  class="review-item-head"
                  aria-current={props.selectedId === item().thread.id ? "true" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onSelect(item());
                  }}
                >
                  <span class={`review-badge badge-${item().status}`}>
                    {t(STATUS_KEY[item().status])}
                  </span>
                  <Show when={item().thread.blocking === true}>
                    <span class="review-tag review-tag-blocking">{t("review.blocking")}</span>
                  </Show>
                  <Show when={kindLabel(item().thread.kind)}>
                    <span class="review-tag">{kindLabel(item().thread.kind)}</span>
                  </Show>
                  <span class="review-meta">
                    {t("review.metaLine", {
                      line: item().position.line,
                      count: item().thread.comments.length,
                    })}
                    {formatDateTime(item().thread.created_at)}
                  </span>
                </button>
                <blockquote class="review-quote-text">
                  {flatQuote(item().thread.anchor.exact)}
                </blockquote>
                <Show when={item().status === "orphaned"}>
                  <p class="review-orphaned-note">
                    {t("review.orphanedNote", { line: item().position.line })}
                  </p>
                </Show>
                <Show when={item().status === "orphaned" && props.selectedId === item().thread.id}>
                  <div
                    class="review-candidates"
                    role="group"
                    aria-label={t("review.reanchorCandidates")}
                  >
                    <For
                      each={reanchorCandidates(props.text, item().thread.anchor, item().position)}
                      fallback={<p class="review-candidates-empty">{t("review.reanchorEmpty")}</p>}
                    >
                      {(candidate) => (
                        <div class="review-candidate">
                          <span class="review-meta">
                            {t("review.line", { line: candidate.line })}
                          </span>
                          <blockquote class="review-quote-text">{candidate.text}</blockquote>
                          <button
                            type="button"
                            class="button review-accept"
                            onClick={(event) => {
                              event.stopPropagation();
                              setReanchorError(props.onReanchor(item(), candidate));
                            }}
                          >
                            {t("review.reanchorHere")}
                          </button>
                        </div>
                      )}
                    </For>
                    <button
                      type="button"
                      class="button review-status"
                      onClick={(event) => {
                        event.stopPropagation();
                        setReanchorError(props.onReanchor(item()));
                      }}
                    >
                      {t("review.reanchorSelection")}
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
                          <div
                            class="review-suggestion"
                            role="group"
                            aria-label={t("review.suggestionAria")}
                          >
                            <del>{comment.suggestion_for ?? item().thread.anchor.exact}</del>
                            <Show
                              when={comment.suggestion !== ""}
                              fallback={
                                <p class="review-suggestion-empty">
                                  {t("review.suggestionDelete")}
                                </p>
                              }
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
                                onClick={(event) => {
                                  event.stopPropagation();
                                  props.onAccept(item(), comment.suggestion!);
                                }}
                              >
                                <Icon name="circle-check" />
                                {t("review.accept")}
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
                                    ? t("review.cannotAcceptChanged")
                                    : t("review.cannotAcceptAmbiguous")}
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
                      aria-label={t("review.reply")}
                      rows={2}
                      value={replies()[item().thread.id] ?? ""}
                      placeholder={t("review.reply")}
                      onInput={(event) => {
                        const id = item().thread.id;
                        const value = event.currentTarget.value;
                        setReplies((prev) => ({ ...prev, [id]: value }));
                      }}
                    />
                    <div class="review-actions">
                      <button type="submit" class="button">
                        <Icon name="reply" />
                        {t("review.reply")}
                      </button>
                      <button
                        type="button"
                        class="button review-status"
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onStatusChange(
                            item(),
                            item().status === "resolved" ? "open" : "resolved",
                          );
                        }}
                      >
                        <Icon name={item().status === "resolved" ? "rotate-ccw" : "circle-check"} />
                        {item().status === "resolved"
                          ? t("review.reopen")
                          : item().status === "orphaned"
                            ? t("review.resolveAsFixed")
                            : t("review.resolve")}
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
        <p class="review-other">{t("review.otherFiles", { count: props.otherCount })}</p>
      </Show>
      <form class="review-add" onSubmit={submit}>
        <label for="review-draft">{t("review.addComment")}</label>
        <textarea
          id="review-draft"
          rows={2}
          value={draft()}
          placeholder={t("review.draftPlaceholder")}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <TagFields tags={tags()} onChange={setTags} />
        <button type="submit" class="button">
          <Icon name="message-square-plus" />
          {t("review.addComment")}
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
