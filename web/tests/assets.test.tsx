import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { fileBytes, STORAGE_KEY, toDataUrl } from "../src/files";

const mocks = vi.hoisted(() => ({ typst: vi.fn(), tex: vi.fn() }));
vi.mock("../src/typst", () => ({ compileToPdf: mocks.typst }));
vi.mock("../src/tex", () => ({ compileTex: mocks.tex }));

const BYTES = new Uint8Array([137, 80, 78, 71, 0, 255]);

describe("素材のバイト列（#63）", () => {
  it("画像は data URL から元のバイト列へ戻り、原稿は UTF-8 になる", () => {
    // 分割して文字列にする境目をまたぐ大きさ
    const large = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
    expect(fileBytes("a/b.PNG", toDataUrl("image/png", large))).toEqual(large);
    expect(fileBytes("refs.bib", "あ")).toEqual(new TextEncoder().encode("あ"));
    expect(fileBytes("note.typ", "data:text/plain;base64,AA==").length).toBe(27);
  });
});

describe("素材の取り込みと表示（#63）", () => {
  let host: HTMLDivElement;
  let dispose: () => void;

  const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  const importFiles = (...files: File[]) => {
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, "files", { value: files, configurable: true });
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const png = () => new File([BYTES], "chart.png");

  beforeEach(() => {
    localStorage.clear();
    mocks.typst.mockReset().mockResolvedValue({ diagnostics: [], hasError: false });
    vi.stubGlobal("confirm", () => true);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        files: { "main.typ": "= Main", "figures/memo.typ": "memo" },
        active: "main.typ",
      }),
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
  });
  afterEach(() => {
    dispose();
    host.remove();
    vi.unstubAllGlobals();
  });

  it("選んだフォルダへ画像を足すと、プレビューを出して保存し、再読み込み後も同じ内容になる", async () => {
    await vi.waitFor(() => expect(host.querySelector(".folder-add")).not.toBeNull());
    button("figures にファイルを追加").click();
    await vi.waitFor(() =>
      expect(host.querySelector(".file-add-target")?.textContent).toContain("figures/"),
    );
    importFiles(png());

    await vi.waitFor(() =>
      expect(host.querySelector(".image-preview figcaption")?.textContent).toBe("chart.png・6 B"),
    );
    expect(host.querySelector(".cm-content")?.textContent).toBe("");
    await vi.waitFor(() =>
      expect(saved().files["figures/chart.png"]).toBe(toDataUrl("image/png", BYTES)),
    );
    // コンパイル対象は原稿のまま
    expect(mocks.typst.mock.lastCall?.[1]).toBe("main.typ");

    dispose();
    host.textContent = "";
    dispose = render(() => <App />, host);
    await vi.waitFor(() =>
      expect(host.querySelector(".image-preview img")?.getAttribute("src")).toBe(
        toDataUrl("image/png", BYTES),
      ),
    );

    button("figures/chart.png を削除").click();
    await vi.waitFor(() => expect(host.querySelector(".image-preview")).toBeNull());
    expect(host.querySelector(".cm-content")?.textContent).toBe("= Main");
  });

  it(".bib はテキストとして開き、対象外と重複は理由を出して足さない", async () => {
    importFiles(new File(["@book{k, title={T}}"], "refs.bib"), new File(["x"], "a.exe"));
    await vi.waitFor(() =>
      expect(host.querySelector(".cm-content")?.textContent).toBe("@book{k, title={T}}"),
    );
    await vi.waitFor(() =>
      expect(host.querySelector(".file-error")?.textContent).toContain("a.exe"),
    );

    importFiles(new File(["other"], "refs.bib"));
    await vi.waitFor(() =>
      expect(host.querySelector(".file-error")?.textContent).toBe("refs.bib はすでにあります"),
    );
  });

  it(".bst はテキストとして取り込んで開ける", async () => {
    importFiles(new File(["ENTRY {} {} {}"], "lab.bst"));
    await vi.waitFor(() =>
      expect(host.querySelector(".cm-content")?.textContent).toBe("ENTRY {} {} {}"),
    );
  });

  it("画像の名前を変えても内容が残り、原稿の拡張子へは変えられない", async () => {
    importFiles(png());
    await vi.waitFor(() => expect(host.querySelector(".image-preview")).not.toBeNull());

    const rename = async (to: string) => {
      button("chart.png の名前を変更").click();
      await vi.waitFor(() => expect(host.querySelector(".file-rename input")).not.toBeNull());
      const field = host.querySelector<HTMLInputElement>(".file-rename input")!;
      field.value = to;
      field.form!.requestSubmit();
    };
    await rename("chart.typ");
    await vi.waitFor(() => expect(host.querySelector(".file-rename .file-error")).not.toBeNull());
    button("chart.png の新しい名前").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await vi.waitFor(() => expect(button("chart.png の名前を変更")).not.toBeNull());

    await rename("plot.png");
    await vi.waitFor(() => expect(saved().files["plot.png"]).toBe(toDataUrl("image/png", BYTES)));
    expect(saved().files["chart.png"]).toBeUndefined();
  });

  it("PDF は名前とサイズだけを出し、本文や画像としては表示しない", async () => {
    importFiles(new File([BYTES], "paper.pdf"));
    await vi.waitFor(() =>
      expect(host.querySelector(".image-preview figcaption")?.textContent).toBe("paper.pdf・6 B"),
    );
    expect(host.querySelector(".image-preview img")).toBeNull();
    expect(host.querySelector(".cm-content")?.textContent).toBe("");
    await vi.waitFor(() =>
      expect(saved().files["paper.pdf"]).toBe(toDataUrl("application/pdf", BYTES)),
    );
  });

  it("PDF の拡張子はテキストや画像へ変えられず、空の PDF と 5MB 超の PDF・画像は足さない", async () => {
    importFiles(new File([BYTES], "paper.pdf"));
    await vi.waitFor(() => expect(host.querySelector(".image-preview")).not.toBeNull());

    for (const to of ["paper.tex", "paper.png"]) {
      button("paper.pdf の名前を変更").click();
      await vi.waitFor(() => expect(host.querySelector(".file-rename input")).not.toBeNull());
      const field = host.querySelector<HTMLInputElement>(".file-rename input")!;
      field.value = to;
      field.form!.requestSubmit();
      await vi.waitFor(() => expect(host.querySelector(".file-rename .file-error")).not.toBeNull());
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await vi.waitFor(() => expect(button("paper.pdf の名前を変更")).not.toBeNull());
    }

    const input = host.querySelector<HTMLInputElement>(".file-add input[type=text]")!;
    input.value = "empty.pdf";
    input.form!.requestSubmit();
    await vi.waitFor(() => expect(host.querySelector(".file-error")?.textContent).toContain("PDF"));

    const huge = new Uint8Array(5 * 1024 * 1024 + 1);
    importFiles(new File([huge], "huge.pdf"), new File([huge], "huge.png"));
    await vi.waitFor(() =>
      expect(host.querySelector(".file-error")?.textContent).toContain("huge.pdf"),
    );
    expect(host.querySelector(".file-error")?.textContent).toContain("huge.png");
    expect(Object.keys(saved().files)).not.toContain("empty.pdf");
    expect(Object.keys(saved().files)).not.toContain("huge.pdf");
    expect(Object.keys(saved().files)).not.toContain("huge.png");
  });
});
