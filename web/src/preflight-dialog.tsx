import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { t } from "./i18n";
import { Icon } from "./icons";
import {
  checkPreflight,
  inspectPdf,
  loadMaxSizeMb,
  normalizeMaxSizeMb,
  saveMaxSizeMb,
  type PdfFacts,
  type PreflightInput,
  type PreflightTarget,
} from "./preflight";

/** 提出前検査の一覧（#107）。開いている間だけ PDF を読む */
export function PreflightDialog(props: {
  input: Omit<PreflightInput, "pdf" | "maxPages" | "maxSizeMb">;
  pdfBytes?: Uint8Array;
  maxPages?: number;
  onMaxPages: (value: number | undefined) => void;
  onSelect: (target: PreflightTarget) => void;
  onClose: () => void;
}) {
  let dialog: HTMLDialogElement | undefined = undefined;
  // 入力欄は初期値だけを渡す。小数の入力途中（「1.」）を値で上書きしないため
  const initialMaxSizeMb = loadMaxSizeMb(localStorage);
  const [maxSizeMb, setMaxSizeMb] = createSignal(initialMaxSizeMb);
  const [facts, setFacts] = createSignal<{ bytes: Uint8Array; pdf?: PdfFacts }>();
  createEffect(
    () => props.pdfBytes,
    (bytes) => {
      if (!bytes) return;
      inspectPdf(bytes).then(
        (pdf) => setFacts({ bytes, pdf }),
        (error: unknown) => {
          console.error(error);
          setFacts({ bytes });
        },
      );
    },
  );
  const checks = () => {
    const current = facts();
    return checkPreflight({
      ...props.input,
      // 差し替え前の PDF の結果は使わない
      pdf: current && current.bytes === props.pdfBytes ? current.pdf : undefined,
      maxPages: props.maxPages,
      maxSizeMb: maxSizeMb(),
    });
  };
  const failed = () => checks().filter((c) => !c.ok && !c.pending).length;
  const pendingCount = () => checks().filter((c) => c.pending).length;
  onSettled(() => {
    dialog?.showModal?.();
  });
  return (
    <dialog
      class="preflight"
      aria-labelledby="preflight-title"
      ref={dialog}
      onClose={() => props.onClose()}
      onClick={(event) => {
        // 背景のクリックは dialog 自身が対象になる
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div class="preflight-head">
        <h2 id="preflight-title">{t("preflight.title")}</h2>
        <button
          type="button"
          class="icon-button"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={() => props.onClose()}
        >
          <Icon name="x" />
        </button>
      </div>
      <p class="preflight-summary" role="status">
        {failed() > 0
          ? t("preflight.ngCount", { count: failed() })
          : pendingCount() > 0
            ? t("preflight.checking")
            : t("preflight.allOk")}
      </p>
      <ul class="preflight-list">
        <For each={checks()} keyed={(c) => c.id}>
          {(check) => (
            <li
              data-check={check().id}
              data-ok={check().ok ? "true" : "false"}
              data-pending={check().pending ? "true" : undefined}
            >
              <div class="preflight-row">
                <span class="preflight-mark">
                  <Icon
                    name={
                      check().pending ? "loader-circle" : check().ok ? "circle-check" : "circle-x"
                    }
                  />
                  {check().pending
                    ? t("preflight.pendingMark")
                    : check().ok
                      ? t("common.ok")
                      : t("common.ng")}
                </span>
                <span>{check().label}</span>
                <span class="preflight-detail">{check().detail}</span>
              </div>
              <Show when={check().items.length > 0}>
                <ul class="preflight-items">
                  <For each={check().items}>
                    {(item) => (
                      <li>
                        <Show
                          when={item.target}
                          fallback={<span class="preflight-item">{item.label}</span>}
                        >
                          <button
                            type="button"
                            class="preflight-item"
                            onClick={() => props.onSelect(item.target!)}
                          >
                            {item.label}
                          </button>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <label class="preflight-limit">
        {t("preflight.pageLimit")}
        <input
          type="number"
          min="1"
          inputmode="numeric"
          value={props.maxPages ?? ""}
          onInput={(event) => {
            const value = Number(event.currentTarget.value);
            props.onMaxPages(Number.isInteger(value) && value > 0 ? value : undefined);
          }}
        />
      </label>
      <label class="preflight-limit">
        {t("preflight.sizeLimit")}
        <input
          type="number"
          min="0"
          step="any"
          inputmode="decimal"
          value={initialMaxSizeMb ?? ""}
          onInput={(event) => {
            const value = normalizeMaxSizeMb(event.currentTarget.value);
            setMaxSizeMb(value);
            saveMaxSizeMb(localStorage, value);
          }}
        />
      </label>
    </dialog>
  );
}
