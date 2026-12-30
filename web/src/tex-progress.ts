/**
 * LaTeX コンパイルの途中経過。Worker の通知を、起きた順の段階とパッケージの一覧に積む。
 * tex-worker.ts は型だけを参照する（値を import すると Worker の参照が循環する）。
 */
import type { WorkerReply } from "./tex-worker";

export type TexStepKind =
  | "engine"
  | "packages"
  | "format"
  | "preamble"
  | "imageSave"
  | "imageRestore"
  | "typeset";

export interface TexStep {
  kind: TexStepKind;
  /** 何回目の組版か（typeset のみ） */
  pass?: number;
  /** この回で組み終えたページ数 */
  pages?: number;
  file?: string;
  /** 相互参照のやり直し */
  crossReference?: boolean;
}

export interface TexPackage {
  name: string;
  /** 取得の原因になった要求ファイル */
  file: string;
  bytes: number;
}

export interface TexProgress {
  /** パッケージの取得中（download）か、組版中（compile）か */
  stage: "download" | "compile";
  /** 取得中または読み込み中のファイル */
  file?: string;
  pass?: number;
  pages?: number;
  /** format の作成中など、retex からの補足 */
  note?: string;
  startedAt: number;
  /** 終了後だけ入る */
  endedAt?: number;
  /** 起きた順。packages は一覧の位置を示すだけで、中身は packages が持つ */
  steps: readonly TexStep[];
  packages: readonly TexPackage[];
  /** パッケージを取得している間 */
  fetching: boolean;
}

export function initialProgress(startedAt: number): TexProgress {
  return { stage: "compile", startedAt, steps: [], packages: [], fetching: false };
}

/** いま進んでいる段階の位置。パッケージ取得は他の段階と同時に起きるので除く */
export function currentStepIndex(steps: readonly TexStep[]): number {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].kind !== "packages") return i;
  }
  return -1;
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function count(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** 進行中の段階が同じなら中身を足し、違えば後ろに積む */
function enter(progress: TexProgress, step: TexStep): TexProgress {
  const index = currentStepIndex(progress.steps);
  const current = progress.steps[index];
  const fetching = step.kind === "format" || step.kind === "preamble" ? progress.fetching : false;
  if (current?.kind !== step.kind || current.pass !== step.pass) {
    return { ...progress, fetching, steps: [...progress.steps, step] };
  }
  const steps = [...progress.steps];
  steps[index] = {
    ...current,
    ...Object.fromEntries(Object.entries(step).filter(([, value]) => value !== undefined)),
  } as TexStep;
  return { ...progress, fetching, steps };
}

/** 終了コード 76 の再開は、次の回の pass レコードの後にイメージを戻すので、空の行が残る */
function dropEmptyPass(progress: TexProgress): TexProgress {
  const last = progress.steps.at(-1);
  if (last?.kind !== "typeset" || last.pages !== undefined || last.file !== undefined) {
    return progress;
  }
  return { ...progress, steps: progress.steps.slice(0, -1) };
}

function fromRecord(progress: TexProgress, record: Record<string, unknown>): TexProgress {
  const current = progress.steps[currentStepIndex(progress.steps)];
  switch (record.type) {
    case "package-download": {
      const file = text(record.file) ?? "";
      const added = {
        name: text(record.package) ?? file,
        file,
        bytes: count(record.bytes) ?? 0,
      };
      const listed = progress.steps.some((step) => step.kind === "packages");
      return {
        ...progress,
        fetching: true,
        steps: listed ? progress.steps : [...progress.steps, { kind: "packages" }],
        packages: [...progress.packages, added],
      };
    }
    case "progress": {
      const pass = count(record.pass) ?? 1;
      const pages = count(record.pages);
      const file = text(record.file);
      const note = text(record.note);
      const next: TexProgress = {
        ...progress,
        stage: "compile",
        file,
        pass: count(record.pass),
        pages,
        note,
      };
      if (/^building .*format/.test(note ?? "")) return enter(next, { kind: "format" });
      const typesetting =
        pass > 1 ||
        (pages ?? 0) > 0 ||
        current?.kind === "typeset" ||
        current?.kind === "imageSave" ||
        current?.kind === "imageRestore";
      if (typesetting) {
        return enter(next, {
          kind: "typeset",
          pass,
          pages: pages || undefined,
          file,
          crossReference: note?.includes("cross-references") || undefined,
        });
      }
      // ファイルを読み始めるまでは、直前の段階（エンジンの準備など）が続いている
      return file ? enter(next, { kind: "preamble", file }) : next;
    }
    case "draft":
      return current?.kind === "typeset"
        ? enter(progress, { kind: "typeset", pass: current.pass, pages: count(record.pages) })
        : progress;
    case "pass":
      return enter(progress, { kind: "typeset", pass: count(record.pass) });
    default:
      return progress;
  }
}

export function reduceProgress(progress: TexProgress, event: WorkerReply): TexProgress {
  switch (event.kind) {
    case "engine":
      return enter(progress, { kind: "engine" });
    case "restart":
      // 最初からのやり直し。経過秒数はそのまま数える
      return initialProgress(progress.startedAt);
    case "image":
      if (event.phase === "save") return enter(progress, { kind: "imageSave" });
      if (event.phase === "restore")
        return enter(dropEmptyPass(progress), { kind: "imageRestore" });
      return enter(progress, { kind: "typeset", pass: 1 });
    case "download":
      return {
        ...progress,
        stage: "download",
        file: event.file,
        pass: undefined,
        pages: undefined,
        note: undefined,
      };
    case "record":
      return fromRecord(progress, event.record);
    default:
      return progress;
  }
}
