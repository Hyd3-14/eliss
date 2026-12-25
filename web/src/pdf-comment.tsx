import { Show, untrack } from "solid-js";
import { CommentComposer, CommentTrigger } from "./comment-composer";
import { t } from "./i18n";
import { Icon } from "./icons";
import type { ReviewTags } from "./review";

/** コメントを付ける先の原稿 */
export interface CommentTarget {
  /** 対象にする原稿の文字列 */
  quote: string;
  /** false なら、選んだ文字列と一致せず段落で代えている */
  exact: boolean;
}

export interface PdfCommentProps {
  /** 原稿に対応する箇所が無ければ undefined */
  target: CommentTarget | undefined;
  /** 保存する。失敗したら理由の文字列を返す */
  onSave: (body: string, tags: ReviewTags) => string | undefined;
  /** 原稿の側で範囲を選び直す */
  onEditor: () => void;
  onClose: () => void;
}

/** PDF 上の選択に付けるコメントの入口と入力 */
export function PdfComment(props: PdfCommentProps & { open: boolean; onOpen: () => void }) {
  return (
    <Show when={props.open} fallback={<CommentTrigger onOpen={() => props.onOpen()} />}>
      <OpenComment
        target={props.target}
        onSave={props.onSave}
        onEditor={props.onEditor}
        onClose={props.onClose}
      />
    </Show>
  );
}

function OpenComment(props: PdfCommentProps) {
  // 入力中に原稿が変わって対象を失っても、下書きのあるフォームを消さない
  const found = untrack(() => props.target) !== undefined;
  return (
    <Show
      when={found}
      fallback={
        <div
          class="comment-composer"
          role="group"
          aria-label={t("review.composerAria")}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            props.onClose();
          }}
        >
          <p class="comment-note" role="alert">
            {t("review.pdfNoteNotFound")}
          </p>
          <div class="review-actions">
            <button type="button" class="button" onClick={() => props.onEditor()}>
              {t("review.pickInEditor")}
            </button>
            <button
              type="button"
              class="icon-button"
              aria-label={t("common.close")}
              onClick={() => props.onClose()}
            >
              <Icon name="x" />
            </button>
          </div>
        </div>
      }
    >
      <CommentComposer
        note={
          <Show when={props.target?.exact === false}>
            <p class="comment-note" role="alert">
              {t("review.pdfNoteFallback")}
            </p>
            <blockquote class="review-quote-text">{props.target?.quote}</blockquote>
          </Show>
        }
        onSave={props.onSave}
        onClose={props.onClose}
      />
    </Show>
  );
}
