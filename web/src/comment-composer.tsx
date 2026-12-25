import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { render, type JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { t, type MessageKey } from "./i18n";
import { Icon } from "./icons";
import { KIND_LABEL, type ReviewKind, type ReviewTags } from "./review";

const KIND_KEY: Record<ReviewKind, MessageKey> = {
  typo: "review.kind.typo",
  phrasing: "review.kind.phrasing",
  logic: "review.kind.logic",
  citation: "review.kind.citation",
  question: "review.kind.question",
};

/** 種別とブロッカーの任意指定。コメントを足すフォームで共用する */
export function TagFields(props: { tags: ReviewTags; onChange: (tags: ReviewTags) => void }) {
  return (
    <div class="review-tags">
      <select
        class="review-select"
        aria-label={t("review.kindAria")}
        value={props.tags.kind ?? ""}
        onChange={(event) =>
          props.onChange({
            ...props.tags,
            kind: (event.currentTarget.value || undefined) as ReviewKind | undefined,
          })
        }
      >
        <option value="">{t("review.noKind")}</option>
        <For each={Object.keys(KIND_LABEL) as ReviewKind[]}>
          {(value) => <option value={value}>{t(KIND_KEY[value])}</option>}
        </For>
      </select>
      <label class="review-check">
        <input
          type="checkbox"
          checked={props.tags.blocking ?? false}
          onChange={(event) =>
            props.onChange({ ...props.tags, blocking: event.currentTarget.checked })
          }
        />
        {t("review.blocking")}
      </label>
    </div>
  );
}

/** 選択範囲の上に出す「コメントを付ける」ボタン */
export function CommentTrigger(props: { onOpen: () => void }) {
  return (
    <button type="button" class="button comment-trigger" onClick={() => props.onOpen()}>
      <Icon name="message-square-plus" />
      {t("review.addComment")}
    </button>
  );
}

/** 原稿の上で本文を入力する小さなフォーム。Escape で閉じる */
export function CommentComposer(props: {
  /** 保存する。失敗したら理由の文字列を返す */
  onSave: (body: string, tags: ReviewTags) => string | undefined;
  onClose: () => void;
  /** 対象についての断り。入力欄の上に出す */
  note?: JSX.Element;
}) {
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [tags, setTags] = createSignal<ReviewTags>({});

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (draft().trim() === "") {
      setError(t("review.error.emptyBody"));
      return;
    }
    setError(props.onSave(draft(), tags()));
  };

  return (
    <form
      class="comment-composer"
      aria-label={t("review.composerAria")}
      onSubmit={submit}
      onKeyDown={(event) => {
        // IME の変換を取り消す Escape では閉じない
        if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        props.onClose();
      }}
    >
      {props.note}
      <textarea
        aria-label={t("review.bodyAria")}
        rows={3}
        value={draft()}
        onInput={(event) => setDraft(event.currentTarget.value)}
      />
      <TagFields tags={tags()} onChange={setTags} />
      <div class="review-actions">
        <button type="submit" class="button">
          <Icon name="message-square-plus" />
          {t("common.save")}
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label={t("common.close")}
          onClick={props.onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <Show when={error()}>
        <p class="review-error" role="alert">
          {error()}
        </p>
      </Show>
    </form>
  );
}

interface Target {
  from: number;
  to: number;
  open: boolean;
}

const targetMark = Decoration.mark({ class: "cm-comment-target" });
const openComposer = StateEffect.define<null>();
const closeComposer = StateEffect.define<null>();

/**
 * 利用者が選んだ範囲にだけ入力の入口を出す CodeMirror 拡張。
 * スレッドへの移動などプログラムからの選択では出さない。
 * 入力を開いている間は対象範囲を固定し、下書きを消さない。
 */
export function commentComposer(
  onSave: (
    body: string,
    range: { from: number; to: number },
    tags: ReviewTags,
  ) => string | undefined,
): Extension {
  const close = (view: EditorView) => {
    view.dispatch({ effects: closeComposer.of(null) });
    view.focus();
  };

  const tooltipView = (content: () => ReturnType<typeof CommentTrigger>) => {
    const dom = document.createElement("div");
    dom.className = "comment-tooltip";
    let dispose: (() => void) | undefined;
    let destroyed = false;
    // render は Solid の保留中の effect も流す。CodeMirror の更新中に流れると
    // そこからの dispatch が例外になるため、更新が終わってから描画する
    queueMicrotask(() => {
      if (destroyed) return;
      dispose = render(content, dom);
      dom.querySelector("textarea")?.focus();
    });
    return {
      dom,
      destroy: () => {
        destroyed = true;
        // 閉じる操作は CodeMirror の更新中に届くため、破棄も後で行う
        queueMicrotask(() => dispose?.());
      },
    };
  };
  const createTrigger = (view: EditorView) =>
    tooltipView(() => (
      <CommentTrigger onOpen={() => view.dispatch({ effects: openComposer.of(null) })} />
    ));
  const createComposer = (view: EditorView) =>
    tooltipView(() => (
      <CommentComposer
        onSave={(body, tags) => {
          const target = view.state.field(field);
          if (!target) return undefined;
          const problem = onSave(body, target, tags);
          if (!problem) close(view);
          return problem;
        }}
        onClose={() => close(view)}
      />
    ));

  const field: StateField<Target | null> = StateField.define<Target | null>({
    create: () => null,
    update(value, tr) {
      if (tr.effects.some((e) => e.is(closeComposer))) return null;
      if (value && tr.effects.some((e) => e.is(openComposer))) return { ...value, open: true };
      if (value?.open) {
        if (!tr.docChanged) return value;
        const from = tr.changes.mapPos(value.from, 1);
        const to = tr.changes.mapPos(value.to, -1);
        return from < to ? { from, to, open: true } : null;
      }
      if (!tr.selection && !tr.docChanged) return value;
      const { from, to } = tr.state.selection.main;
      if (!tr.isUserEvent("select") || tr.state.sliceDoc(from, to).trim() === "") return null;
      return { from, to, open: false };
    },
    // 行の背景（.cm-activeLine）は選択の層より手前に塗られるため、対象は文字側にも示す
    provide: (f) => [
      EditorView.decorations.from(f, (target) =>
        target ? Decoration.set(targetMark.range(target.from, target.to)) : Decoration.none,
      ),
      showTooltip.from(f, (target): Tooltip | null =>
        target
          ? {
              pos: target.from,
              end: target.to,
              above: true,
              create: target.open ? createComposer : createTrigger,
            }
          : null,
      ),
    ],
  });

  return [
    field,
    Prec.high(
      keymap.of([
        {
          key: "Escape",
          run: (view) => {
            if (!view.state.field(field)) return false;
            close(view);
            return true;
          },
        },
      ]),
    ),
  ];
}
