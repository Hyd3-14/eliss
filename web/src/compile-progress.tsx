import { createEffect, createSignal, For, Show } from "solid-js";
import { t } from "./i18n";
import { Icon } from "./icons";
import { currentStepIndex, type TexPackage, type TexProgress, type TexStep } from "./tex-progress";

function formatBytes(bytes: number): string {
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`;
}

function stepLabel(step: TexStep): string {
  switch (step.kind) {
    case "engine":
      return t("compile.step.engine");
    case "packages":
      return t("compile.step.packages");
    case "format":
      return t("compile.step.format");
    case "preamble":
      return t("compile.step.preamble");
    case "imageSave":
      return t("compile.step.imageSave");
    case "imageRestore":
      return t("compile.step.imageRestore");
    case "typeset":
      return t(step.crossReference ? "compile.step.crossReference" : "compile.step.typeset", {
        pass: step.pass ?? 1,
      });
  }
}

/** ファイル名は組版中の行にだけ出す。終わった回に残しても意味がない */
function stepDetail(step: TexStep, active: boolean): string {
  if (step.kind !== "typeset") return "";
  return [step.pages && t("compile.progressPages", { pages: step.pages }), active && step.file]
    .filter(Boolean)
    .join(" ");
}

function StepIcon(props: { active: boolean }) {
  return (
    <span class="compile-step-mark" data-active={props.active ? "true" : "false"}>
      <Show when={props.active} fallback={<Icon name="circle-check" />}>
        <Icon name="loader-circle" />
      </Show>
    </span>
  );
}

function Packages(props: { packages: readonly TexPackage[]; active: boolean }) {
  const total = () => props.packages.reduce((sum, item) => sum + item.bytes, 0);
  return (
    <details class="compile-packages">
      <summary>
        <StepIcon active={props.active} />
        <span>{t("compile.step.packages")}</span>
        <span class="compile-step-detail">
          {t("compile.packagesSummary", {
            count: props.packages.length,
            size: formatBytes(total()),
          })}
        </span>
        <Icon name="chevron-right" />
      </summary>
      <ul>
        <For each={props.packages}>
          {(item) => (
            <li>
              <span title={item.file}>{item.name}</span>
              <span>{item.bytes > 0 ? formatBytes(item.bytes) : ""}</span>
            </li>
          )}
        </For>
      </ul>
    </details>
  );
}

/** 経過秒数と、起きた順の段階。読み上げが続かないよう、live region にはしない */
export function CompileProgress(props: { progress: TexProgress; title: string }) {
  const [now, setNow] = createSignal(Date.now());
  const running = () => props.progress.endedAt === undefined;
  createEffect(running, (active) => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  const seconds = () =>
    Math.max(0, Math.floor(((props.progress.endedAt ?? now()) - props.progress.startedAt) / 1000));
  const current = () => currentStepIndex(props.progress.steps);

  return (
    <div class="compile-progress">
      <div class="compile-progress-head">
        <span>{props.title}</span>
        <span class="compile-elapsed">{t("compile.elapsed", { seconds: seconds() })}</span>
      </div>
      <ol>
        {/* 段階は末尾にしか増えないので、位置で対応させて行（と開いた一覧）を作り直さない */}
        <For each={props.progress.steps} keyed={false}>
          {(step, index) => (
            <li class="compile-step" data-kind={step().kind}>
              <Show
                when={step().kind !== "packages"}
                fallback={
                  <Packages
                    packages={props.progress.packages}
                    active={running() && props.progress.fetching}
                  />
                }
              >
                <div class="compile-step-row">
                  <StepIcon active={running() && index === current()} />
                  <span>{stepLabel(step())}</span>
                  <span class="compile-step-detail">
                    {stepDetail(step(), running() && index === current())}
                  </span>
                </div>
              </Show>
            </li>
          )}
        </For>
      </ol>
    </div>
  );
}
