import { engineOf, type Entry } from "./files";
import type { Diagnostic } from "./typst";

/** `path:line:col: severity: message`。分からない位置は省き、2行目以降は字下げする */
function textLine({ path, line, column, severity, message }: Diagnostic): string {
  const position = [path, line, line === undefined ? undefined : column]
    .filter((part) => part !== undefined)
    .join(":");
  const [first, ...rest] = message.split("\n");
  const head = `${path ? `${position}: ` : ""}${severity}: ${first}`;
  return [head, ...rest.map((text) => `  ${text}`)].join("\n");
}

/** クリップボードと保存で共用する整形。entry は Markdown の先頭に書くコンパイル対象 */
export function formatDiagnostics(
  list: readonly Diagnostic[],
  format: "text" | "markdown",
  entry?: Entry,
): string {
  const text = list.map(textLine).join("\n");
  if (format === "text") return text;
  const engine = entry && engineOf(entry);
  // 本文に ``` があっても囲みが閉じないよう、それより長くする
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return [
    "# Diagnostics",
    "",
    ...(entry ? [`- entry: ${entry}`] : []),
    ...(engine ? [`- engine: ${engine === "tex" ? "LaTeX" : "Typst"}`] : []),
    `- count: ${list.length}`,
    "",
    `${fence}text`,
    text,
    fence,
    "",
  ].join("\n");
}
