import { createMemo, For, Match, Switch } from "solid-js";
import { t } from "./i18n";

/**
 * 軽量・読み取り専用の Markdown プレビュー。
 * 将来の分離・撤去が容易なよう、このモジュール単体に閉じる。
 * innerHTML を使わず AST から JSX を直接生成し、生 HTML や危険 URL スキームを無害化する。
 */

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "strike"; children: InlineNode[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: InlineNode[] }
  | { type: "image"; src: string; alt: string };

export type BlockNode =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: "paragraph"; children: InlineNode[] }
  | { type: "code"; lang: string; text: string }
  | { type: "blockquote"; children: BlockNode[] }
  | { type: "list"; ordered: boolean; items: InlineNode[][] }
  | { type: "table"; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: "hr" };

const CONTROL_AND_SPACE_RE = /[\u0000-\u0020\u007f]+/g;
const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const ALLOWED_SCHEMES = new Set(["http", "https", "mailto"]);

/**
 * リンク・画像 URL を検査し、安全でないスキーム（javascript:, vbscript:, data: 等）は
 * undefined を返す。相対パスとフラグメント（#...）は許可するが、プロトコル相対（//...）は拒否する。
 */
export function sanitizeMarkdownUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const compact = trimmed.replace(CONTROL_AND_SPACE_RE, "");
  if (compact.startsWith("//")) return undefined;
  const schemeMatch = SCHEME_RE.exec(compact);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (!ALLOWED_SCHEMES.has(scheme)) return undefined;
  }
  return trimmed;
}

/** 画像 URL は http / https の絶対 URL のみ許可する（外部トラッキング以外の危険スキームを排除） */
export function sanitizeMarkdownImageUrl(raw: string): string | undefined {
  const safe = sanitizeMarkdownUrl(raw);
  if (!safe) return undefined;
  const compact = safe.replace(CONTROL_AND_SPACE_RE, "");
  const schemeMatch = SCHEME_RE.exec(compact);
  if (!schemeMatch) return undefined;
  const scheme = schemeMatch[1].toLowerCase();
  return scheme === "http" || scheme === "https" ? safe : undefined;
}

/** Markdown ファイルかどうかを判定する */
export function isMarkdownPath(path: string | undefined): boolean {
  return typeof path === "string" && path.toLowerCase().endsWith(".md");
}

function parseInline(input: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let i = 0;

  const pushText = (text: string) => {
    if (!text) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") {
      prev.text += text;
    } else {
      nodes.push({ type: "text", text });
    }
  };

  while (i < input.length) {
    // インラインコード
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end > i + 1) {
        nodes.push({ type: "code", text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // 画像 ![alt](url)
    if (input[i] === "!" && input[i + 1] === "[") {
      const closeBracket = input.indexOf("]", i + 2);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const alt = input.slice(i + 2, closeBracket);
          const rawSrc = input.slice(closeBracket + 2, closeParen);
          const src = sanitizeMarkdownImageUrl(rawSrc);
          if (src) {
            nodes.push({ type: "image", src, alt });
          } else {
            pushText(alt || rawSrc);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // リンク [label](url)
    if (input[i] === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const label = input.slice(i + 1, closeBracket);
          const rawHref = input.slice(closeBracket + 2, closeParen);
          const href = sanitizeMarkdownUrl(rawHref);
          const children = parseInline(label);
          if (href) {
            nodes.push({ type: "link", href, children });
          } else {
            nodes.push(...children);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 太字 **...** または __...__
    if (input.startsWith("**", i) || input.startsWith("__", i)) {
      const delim = input.slice(i, i + 2);
      const end = input.indexOf(delim, i + 2);
      if (end > i + 2) {
        nodes.push({ type: "strong", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // 取り消し線 ~~...~~
    if (input.startsWith("~~", i)) {
      const end = input.indexOf("~~", i + 2);
      if (end > i + 2) {
        nodes.push({ type: "strike", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // 斜体 *...* または _..._
    if (input[i] === "*" || input[i] === "_") {
      const delim = input[i];
      const end = input.indexOf(delim, i + 1);
      if (end > i + 1) {
        nodes.push({ type: "em", children: parseInline(input.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }

    pushText(input[i]);
    i++;
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

const MAX_QUOTE_DEPTH = 32;

/** 見出し末尾の空白と閉じ '#' を線形時間で除去する（正規表現の二乗バックトラッキング回避） */
function stripTrailingHeadingHashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && /\s/.test(raw[end - 1])) end--;
  let hashEnd = end;
  while (hashEnd > 0 && raw[hashEnd - 1] === "#") hashEnd--;
  if (hashEnd < end) {
    while (hashEnd > 0 && /\s/.test(raw[hashEnd - 1])) hashEnd--;
    end = hashEnd;
  }
  return raw.slice(0, end);
}

/** Markdown 文字列をブロック AST へ変換する */
export function parseMarkdown(source: string, depth = 0): BlockNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    // フェンスコードブロック
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const markerChar = marker[0];
      const lang = fenceMatch[2].trim();
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const current = lines[i];
        if (current.trimStart().startsWith(markerChar.repeat(marker.length))) {
          i++;
          break;
        }
        body.push(current);
        i++;
      }
      blocks.push({ type: "code", lang, text: body.join("\n") });
      continue;
    }

    // 水平線
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 見出し
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = stripTrailingHeadingHashes(headingMatch[2]);
      blocks.push({ type: "heading", level, children: parseInline(text) });
      i++;
      continue;
    }

    // テーブル
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line).map(parseInline);
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]).map(parseInline));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // 引用ブロック（再帰の深さ上限を超えた分は通常テキストとして扱う）
    if (/^>\s?/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      const inner = quoted.join("\n");
      if (depth >= MAX_QUOTE_DEPTH) {
        blocks.push({ type: "paragraph", children: [{ type: "text", text: inner }] });
      } else {
        blocks.push({ type: "blockquote", children: parseMarkdown(inner, depth + 1) });
      }
      continue;
    }

    // 順序なしリスト
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: InlineNode[][] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*[-*+]\s+/, "")));
        i++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // 順序付きリスト
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: InlineNode[][] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*\d+\.\s+/, "")));
        i++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // 段落
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(`{3,}|~{3,})/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) &&
      !/^\s*(?:[-*_]\s*){3,}$/.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) });
  }

  return blocks;
}

function InlineContent(props: { nodes: InlineNode[] }) {
  return (
    <For each={props.nodes}>
      {(node) => (
        <Switch>
          <Match when={node.type === "text" && node}>{(n) => <>{n().text}</>}</Match>
          <Match when={node.type === "code" && node}>{(n) => <code>{n().text}</code>}</Match>
          <Match when={node.type === "strong" && node}>
            {(n) => (
              <strong>
                <InlineContent nodes={n().children} />
              </strong>
            )}
          </Match>
          <Match when={node.type === "em" && node}>
            {(n) => (
              <em>
                <InlineContent nodes={n().children} />
              </em>
            )}
          </Match>
          <Match when={node.type === "strike" && node}>
            {(n) => (
              <del>
                <InlineContent nodes={n().children} />
              </del>
            )}
          </Match>
          <Match when={node.type === "link" && node}>
            {(n) => (
              <a href={n().href} target="_blank" rel="noopener noreferrer">
                <InlineContent nodes={n().children} />
              </a>
            )}
          </Match>
          <Match when={node.type === "image" && node}>
            {(n) => <img src={n().src} alt={n().alt} loading="lazy" referrerpolicy="no-referrer" />}
          </Match>
        </Switch>
      )}
    </For>
  );
}

function BlockContent(props: { nodes: BlockNode[] }) {
  return (
    <For each={props.nodes}>
      {(block) => (
        <Switch>
          <Match when={block.type === "heading" && block}>
            {(h) => (
              <Switch>
                <Match when={h().level === 1}>
                  <h1>
                    <InlineContent nodes={h().children} />
                  </h1>
                </Match>
                <Match when={h().level === 2}>
                  <h2>
                    <InlineContent nodes={h().children} />
                  </h2>
                </Match>
                <Match when={h().level === 3}>
                  <h3>
                    <InlineContent nodes={h().children} />
                  </h3>
                </Match>
                <Match when={h().level === 4}>
                  <h4>
                    <InlineContent nodes={h().children} />
                  </h4>
                </Match>
                <Match when={h().level === 5}>
                  <h5>
                    <InlineContent nodes={h().children} />
                  </h5>
                </Match>
                <Match when={h().level === 6}>
                  <h6>
                    <InlineContent nodes={h().children} />
                  </h6>
                </Match>
              </Switch>
            )}
          </Match>
          <Match when={block.type === "paragraph" && block}>
            {(p) => (
              <p>
                <InlineContent nodes={p().children} />
              </p>
            )}
          </Match>
          <Match when={block.type === "code" && block}>
            {(c) => (
              <pre data-lang={c().lang || undefined}>
                <code>{c().text}</code>
              </pre>
            )}
          </Match>
          <Match when={block.type === "blockquote" && block}>
            {(q) => (
              <blockquote>
                <BlockContent nodes={q().children} />
              </blockquote>
            )}
          </Match>
          <Match when={block.type === "list" && block}>
            {(l) => (
              <Switch
                fallback={
                  <ul>
                    <For each={l().items}>
                      {(item) => (
                        <li>
                          <InlineContent nodes={item} />
                        </li>
                      )}
                    </For>
                  </ul>
                }
              >
                <Match when={l().ordered}>
                  <ol>
                    <For each={l().items}>
                      {(item) => (
                        <li>
                          <InlineContent nodes={item} />
                        </li>
                      )}
                    </For>
                  </ol>
                </Match>
              </Switch>
            )}
          </Match>
          <Match when={block.type === "table" && block}>
            {(tbl) => (
              <table>
                <thead>
                  <tr>
                    <For each={tbl().headers}>
                      {(cell) => (
                        <th>
                          <InlineContent nodes={cell} />
                        </th>
                      )}
                    </For>
                  </tr>
                </thead>
                <tbody>
                  <For each={tbl().rows}>
                    {(row) => (
                      <tr>
                        <For each={row}>
                          {(cell) => (
                            <td>
                              <InlineContent nodes={cell} />
                            </td>
                          )}
                        </For>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            )}
          </Match>
          <Match when={block.type === "hr"}>
            <hr />
          </Match>
        </Switch>
      )}
    </For>
  );
}

/** .md ファイルを開いているときに右ペインへ表示する読み取り専用プレビュー */
export function MarkdownPreview(props: { path: string; content: string }) {
  const blocks = createMemo<BlockNode[]>(() => {
    try {
      return parseMarkdown(props.content);
    } catch {
      return [{ type: "paragraph", children: [{ type: "text", text: props.content }] }];
    }
  });

  return (
    <div class="markdown-preview" aria-label={t("markdown.previewAriaLabel")}>
      <article class="markdown-preview-body" data-path={props.path}>
        <BlockContent nodes={blocks()} />
      </article>
    </div>
  );
}
