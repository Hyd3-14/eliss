import { render } from "@solidjs/web";
import type { PdfSelection } from "../src/pdf-selection";
import { PdfViewer } from "../src/pdf-viewer";
import { compileToPdf } from "../src/typst";
import "../src/styles.css";

/** pdf-selection.spec.ts が開発サーバーの空ページで読み込み、onSelect の結果を集める */
export async function mountViewer(source: string | number[]): Promise<(PdfSelection | null)[]> {
  const data =
    typeof source === "string"
      ? (await compileToPdf({ "main.typ": source })).pdf!
      : new Uint8Array(source);
  const selections: (PdfSelection | null)[] = [];
  const root = document.createElement("div");
  root.style.height = "100vh";
  document.body.replaceChildren(root);
  render(
    () => <PdfViewer data={data} onSelect={(selection) => selections.push(selection)} />,
    root,
  );
  return selections;
}
