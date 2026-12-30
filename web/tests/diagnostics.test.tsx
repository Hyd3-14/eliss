import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDiagnostics } from "../src/diagnostics-format";
import { DiagnosticsPanel } from "../src/editor";
import type { Diagnostic } from "../src/typst";

const LIST: Diagnostic[] = [
  {
    severity: "error",
    path: "thesis/main.tex",
    line: 52,
    column: 29,
    message: "file `a.tex` not found\nretex looked for a.tex",
  },
  { severity: "warning", path: "thesis/main.tex", line: 3, message: "w" },
  { severity: "error", path: "", message: "no position" },
];

const TEXT = [
  "thesis/main.tex:52:29: error: file `a.tex` not found",
  "  retex looked for a.tex",
  "thesis/main.tex:3: warning: w",
  "error: no position",
].join("\n");

describe("formatDiagnostics", () => {
  it("1件を path:line:col: severity: message にし、分からない位置は省く", () => {
    expect(formatDiagnostics(LIST, "text")).toBe(TEXT);
  });

  it("Markdown は先頭にコンパイル対象・エンジン・件数を付け、本文を囲む", () => {
    expect(formatDiagnostics(LIST, "markdown", "thesis/main.tex")).toBe(
      `# Diagnostics\n\n- entry: thesis/main.tex\n- engine: LaTeX\n- count: 3\n\n\`\`\`text\n${TEXT}\n\`\`\`\n`,
    );
  });

  it("本文の ``` より長い囲みにする", () => {
    const [d] = LIST.slice(2);
    expect(formatDiagnostics([{ ...d, message: "```" }], "markdown")).toContain("````text\n");
  });
});

describe("DiagnosticsPanel のコピーと保存", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const mount = (onSelect = () => {}) => {
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => <DiagnosticsPanel diagnostics={LIST} entry="thesis/main.tex" onSelect={onSelect} />,
      host,
    );
  };
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === name || b.textContent === name,
    )!;

  afterEach(() => {
    dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("折りたたみ中でも全件をコピーし、行のボタンはその1件だけをコピーする", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const onSelect = vi.fn();
    mount(onSelect);
    expect(host.querySelectorAll("li")).toHaveLength(1);
    // ボタンの入れ子は HTML として無効
    expect(host.querySelector("button button")).toBeNull();

    button("すべてコピー").click();
    expect(writeText).toHaveBeenLastCalledWith(TEXT);
    await vi.waitFor(() => expect(button("コピーしました")).toBeDefined());

    button("この診断をコピー").click();
    expect(writeText).toHaveBeenLastCalledWith(formatDiagnostics(LIST.slice(0, 1), "text"));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("コピーできないときは、そのことを表示する", async () => {
    vi.stubGlobal("navigator", {});
    mount();
    button("すべてコピー").click();
    await vi.waitFor(() => expect(button("コピーできませんでした")).toBeDefined());
  });

  it("全件を .md で保存する", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:x";
    });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    mount();
    button("保存（.md）").click();
    expect(names).toEqual(["diagnostics.md"]);
    expect(blobs[0].type).toBe("text/markdown");
    expect(await blobs[0].text()).toBe(formatDiagnostics(LIST, "markdown", "thesis/main.tex"));
  });
});
