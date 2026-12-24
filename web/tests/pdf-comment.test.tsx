import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { saveProject, STORAGE_KEY, type Files } from "../src/files";
import { PdfComment, type CommentTarget } from "../src/pdf-comment";
import type { PdfSelection } from "../src/pdf-selection";
import type { PdfViewer } from "../src/pdf-viewer";
import { loadThreads } from "../src/review";

type ViewerProps = Parameters<typeof PdfViewer>[0];

const viewer = vi.hoisted(() => ({ props: undefined as unknown }));
vi.mock("../src/pdf-viewer", () => ({
  PdfViewer: (props: unknown) => {
    viewer.props = props;
    return null;
  },
}));
vi.mock("../src/typst", () => ({
  compileToPdf: () => Promise.resolve({ pdf: new Uint8Array(1), diagnostics: [], hasError: false }),
}));

const pdf = () => viewer.props as ViewerProps;

let host: HTMLDivElement;
let dispose: () => void;
beforeEach(() => {
  viewer.props = undefined;
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose();
  host.remove();
});

const selected = (text: string): PdfSelection => ({
  text,
  prefix: "",
  suffix: "",
  pages: [],
  incompletePages: [],
});

describe("PDF の選択からコメントを作る", () => {
  const CHAPTER = "章の本文を一文だけ書いておく。\n\n変数 $x^2$ は時刻を表し、値は更新される。\n";
  const threads = () => {
    const { files } = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { files: Files };
    return loadThreads(files).map(({ thread }) => thread);
  };

  beforeEach(async () => {
    const files = { "main.typ": '#include "chapter.typ"\n', "chapter.typ": CHAPTER };
    saveProject(localStorage, { files, active: "main.typ", entry: "main.typ" });
    dispose = render(() => <App />, host);
    await vi.waitFor(() => expect(viewer.props).toBeDefined());
  });

  it("別のファイルの文でも、そのファイルを開いて保存し、エディタ・一覧・PDF に示す", async () => {
    const problem = pdf().commenting!.onSave(
      "直してください",
      {},
      selected("章の本文を一文だけ書いておく。"),
    );
    expect(problem).toBeUndefined();

    await vi.waitFor(() => expect(threads()).toHaveLength(1));
    expect(threads()[0]).toMatchObject({
      target: "chapter.typ",
      anchor: { type: "TextQuoteSelector", exact: "章の本文を一文だけ書いておく。" },
      comments: [{ body: "直してください" }],
    });
    await vi.waitFor(() =>
      expect(host.querySelector(".review-item.selected")?.textContent).toContain("直してください"),
    );
    expect(host.querySelector(".cm-review-selected")?.textContent).toBe(
      "章の本文を一文だけ書いておく。",
    );
    expect(pdf().highlight).toMatchObject({ exact: "章の本文を一文だけ書いておく。" });
  });

  it("一致しない選択は段落に付け、対応が無ければ保存しない", async () => {
    const math = selected("変数𝑥2は時刻を表し、値は更新される。");
    expect(pdf().commenting!.target(math)).toEqual({
      quote: "変数 $x^2$ は時刻を表し、値は更新される。",
      exact: false,
    });
    const missing = selected("原稿のどこにも書いていない文章");
    expect(pdf().commenting!.target(missing)).toBeUndefined();
    expect(pdf().commenting!.onSave("本文", {}, missing)).toContain("対象が見つかりません");
    expect(threads()).toEqual([]);
  });

  it("一覧でコメントを選び直すたびに、PDF で該当箇所を示し直す", async () => {
    pdf().commenting!.onSave("指摘", {}, selected("章の本文を一文だけ書いておく。"));
    flush();
    const before = pdf().highlight!.reveal;
    await vi.waitFor(() => expect(host.querySelector(".review-item-head")).not.toBeNull());
    host.querySelector<HTMLButtonElement>(".review-item-head")!.click();
    flush();
    expect(pdf().highlight!.reveal).toBeGreaterThan(before);
  });
});

describe("PDF の選択の上の入力", () => {
  const [target, setTarget] = createSignal<CommentTarget>();
  const onEditor = vi.fn();
  const mount = (value: CommentTarget | undefined) => {
    setTarget(value);
    flush();
    dispose = render(
      () => (
        <PdfComment
          open
          target={target()}
          onOpen={() => {}}
          onSave={() => undefined}
          onEditor={onEditor}
          onClose={() => {}}
        />
      ),
      host,
    );
    flush();
  };

  it("一致するときは断りを出さない", () => {
    mount({ quote: "本文", exact: true });
    expect(host.querySelector("textarea")).not.toBeNull();
    expect(host.querySelector(".comment-note")).toBeNull();
  });

  it("段落で代えるときは、一致しないことと対象の段落を示す", () => {
    mount({ quote: "変数 $x_1$ の段落", exact: false });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("完全には一致しない");
    expect(host.querySelector("blockquote")!.textContent).toBe("変数 $x_1$ の段落");
  });

  it("対応する原稿が無ければ、入力の代わりにエディタへ案内する", () => {
    mount(undefined);
    expect(host.querySelector("textarea")).toBeNull();
    host.querySelector<HTMLButtonElement>(".button")!.click();
    expect(onEditor).toHaveBeenCalledOnce();
  });

  it("入力中に原稿が変わって対象を失っても、下書きを消さない", () => {
    mount({ quote: "本文", exact: true });
    const textarea = host.querySelector("textarea")!;
    textarea.value = "書きかけ";
    setTarget(undefined);
    flush();
    expect(host.querySelector("textarea")).toBe(textarea);
    expect(textarea.value).toBe("書きかけ");
  });
});
