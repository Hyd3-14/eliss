import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
  type StringStream,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags } from "@lezer/highlight";

export type EditorLanguageId = "typst" | "latex" | "bibtex" | "markdown" | "json";

const EXTENSION_MAP: Record<string, EditorLanguageId> = {
  ".typ": "typst",
  ".tex": "latex",
  ".bib": "bibtex",
  ".md": "markdown",
  ".json": "json",
};

/** 拡張子から対応するシンタックス言語 ID を返す */
export function languageIdForPath(path: string | undefined): EditorLanguageId | undefined {
  if (!path) return undefined;
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return undefined;
  const ext = lower.slice(dot);
  return Object.hasOwn(EXTENSION_MAP, ext) ? EXTENSION_MAP[ext] : undefined;
}

/** 拡張子に応じた行コメント記号を返す */
export function commentTokenForPath(path: string | undefined): string | undefined {
  const id = languageIdForPath(path);
  if (id === "typst") return "//";
  if (id === "latex" || id === "bibtex") return "%";
  return undefined;
}

interface TypstState {
  blockComment: number;
  inMath: boolean;
  inCodeBlock: boolean;
  inString: boolean;
}

const TYPST_KEYWORDS = new Set([
  "let",
  "set",
  "show",
  "import",
  "include",
  "if",
  "else",
  "for",
  "while",
  "return",
  "break",
  "continue",
  "and",
  "or",
  "not",
  "in",
  "as",
  "none",
  "auto",
  "true",
  "false",
  "context",
]);

function readQuoted(stream: StringStream, quote: string): boolean {
  let escaped = false;
  while (!stream.eol()) {
    const ch = stream.next();
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === quote) return true;
  }
  return false;
}

const typstParser: StreamParser<TypstState> = {
  startState: () => ({
    blockComment: 0,
    inMath: false,
    inCodeBlock: false,
    inString: false,
  }),
  token(stream, state) {
    if (state.blockComment > 0) {
      while (!stream.eol()) {
        if (stream.match("/*")) {
          state.blockComment++;
        } else if (stream.match("*/")) {
          state.blockComment--;
          if (state.blockComment === 0) break;
        } else {
          stream.next();
        }
      }
      return "comment";
    }

    if (state.inCodeBlock) {
      if (stream.match("```")) {
        state.inCodeBlock = false;
      } else {
        stream.skipTo("```") || stream.skipToEnd();
      }
      return "monospace";
    }

    if (state.inString) {
      if (readQuoted(stream, '"')) state.inString = false;
      return "string";
    }

    if (state.inMath) {
      if (stream.match("$")) {
        state.inMath = false;
        return "number";
      }
      if (stream.match(/\\[a-zA-Z]+/)) return "keyword";
      if (stream.match(/\d+(?:\.\d+)?/)) return "number";
      stream.next();
      return "number";
    }

    if (stream.eatSpace()) return null;

    if (stream.sol() && stream.match(/^=+\s.*$/)) return "heading";
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match("/*")) {
      state.blockComment = 1;
      return "comment";
    }
    if (stream.match("```")) {
      state.inCodeBlock = true;
      return "monospace";
    }
    if (stream.match(/^`[^`]*`/)) return "monospace";
    if (stream.match('"')) {
      if (!readQuoted(stream, '"')) state.inString = true;
      return "string";
    }
    if (stream.match("$")) {
      state.inMath = true;
      return "number";
    }
    if (stream.match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current().slice(1);
      return TYPST_KEYWORDS.has(word) ? "keyword" : "keyword";
    }
    if (stream.match(/^@[a-zA-Z0-9_:-]+/)) return "link";
    if (stream.match(/^<[a-zA-Z0-9_:-]+>/)) return "labelName";
    if (stream.match(/^\*[^*\n]+\*/)) return "strong";
    if (stream.match(/^_[^_\n]+_/)) return "emphasis";
    if (stream.match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:pt|em|mm|cm|in|%|fr|deg|rad)?)/)) {
      return "number";
    }
    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current();
      if (word === "true" || word === "false" || word === "none" || word === "auto") {
        return "atom";
      }
      if (TYPST_KEYWORDS.has(word)) return "keyword";
      return null;
    }
    stream.next();
    return null;
  },
};

interface LatexState {
  inMath: "$" | "$$" | "\\(" | "\\[" | null;
  inBraceRef: boolean;
}

const LATEX_HEADING_CMDS = new Set([
  "part",
  "chapter",
  "section",
  "subsection",
  "subsubsection",
  "paragraph",
  "subparagraph",
  "title",
]);

const LATEX_REF_CMDS = new Set(["cite", "citet", "citep", "ref", "eqref", "label", "pageref"]);

const latexParser: StreamParser<LatexState> = {
  startState: () => ({ inMath: null, inBraceRef: false }),
  token(stream, state) {
    if (stream.match("%")) {
      stream.skipToEnd();
      return "comment";
    }

    if (state.inBraceRef) {
      if (stream.match("}")) {
        state.inBraceRef = false;
        return null;
      }
      stream.match(/[^}]+/);
      return "labelName";
    }

    if (state.inMath) {
      if (
        (state.inMath === "$$" && stream.match("$$")) ||
        (state.inMath === "$" && stream.match("$")) ||
        (state.inMath === "\\(" && stream.match("\\)")) ||
        (state.inMath === "\\[" && stream.match("\\]"))
      ) {
        state.inMath = null;
        return "number";
      }
      if (stream.match(/\\[a-zA-Z@]+/)) return "keyword";
      stream.next();
      return "number";
    }

    if (stream.eatSpace()) return null;

    if (stream.match("$$")) {
      state.inMath = "$$";
      return "number";
    }
    if (stream.match("$")) {
      state.inMath = "$";
      return "number";
    }
    if (stream.match("\\(")) {
      state.inMath = "\\(";
      return "number";
    }
    if (stream.match("\\[")) {
      state.inMath = "\\[";
      return "number";
    }
    if (stream.match(/\\[a-zA-Z@]+\*?/)) {
      const cmd = stream.current().slice(1).replace(/\*$/, "");
      if (LATEX_HEADING_CMDS.has(cmd)) return "heading";
      if (LATEX_REF_CMDS.has(cmd) && stream.peek() === "{") {
        stream.next();
        state.inBraceRef = true;
        return "link";
      }
      return "keyword";
    }
    if (stream.match(/\\./)) return "keyword";
    if (stream.match(/\d+(?:\.\d+)?(?:pt|em|mm|cm|in|ex|bp)?/)) return "number";
    stream.next();
    return null;
  },
};

interface BibtexState {
  expectKey: boolean;
  inString: boolean;
  braceDepth: number;
}

const bibtexParser: StreamParser<BibtexState> = {
  startState: () => ({ expectKey: false, inString: false, braceDepth: 0 }),
  token(stream, state) {
    if (stream.match("%")) {
      stream.skipToEnd();
      return "comment";
    }

    if (state.inString) {
      if (readQuoted(stream, '"')) state.inString = false;
      return "string";
    }

    if (stream.eatSpace()) return null;

    if (stream.match(/^@[a-zA-Z]+/)) {
      state.expectKey = true;
      return "keyword";
    }

    if (state.expectKey) {
      if (stream.match("{")) return null;
      if (stream.match(/[^,\s}]+/)) {
        state.expectKey = false;
        return "labelName";
      }
    }

    if (stream.match('"')) {
      if (!readQuoted(stream, '"')) state.inString = true;
      return "string";
    }

    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*=)/)) return "propertyName";
    if (stream.match(/^\d+/)) return "number";

    if (stream.match("{")) {
      state.braceDepth++;
      return null;
    }
    if (stream.match("}")) {
      if (state.braceDepth > 0) state.braceDepth--;
      return null;
    }
    if (state.braceDepth >= 2) {
      stream.match(/[^{}]+/);
      return "string";
    }

    stream.next();
    return null;
  },
};

interface MarkdownState {
  inFence: string | null;
}

const markdownParser: StreamParser<MarkdownState> = {
  startState: () => ({ inFence: null }),
  token(stream, state) {
    if (stream.sol()) {
      const fence = stream.match(/^(`{3,}|~{3,})/);
      if (fence && Array.isArray(fence)) {
        const marker = fence[1];
        if (!state.inFence) {
          state.inFence = marker[0];
          stream.skipToEnd();
          return "monospace";
        }
        if (marker[0] === state.inFence) {
          state.inFence = null;
          stream.skipToEnd();
          return "monospace";
        }
      }
      if (state.inFence) {
        stream.skipToEnd();
        return "monospace";
      }
      if (stream.match(/^#{1,6}\s.*$/)) return "heading";
      if (stream.match(/^>\s?.*$/)) return "quote";
      if (stream.match(/^(?:[-*_]\s*){3,}$/)) return "meta";
      if (stream.match(/^\s*(?:[-*+]|\d+\.)\s+/)) return "keyword";
    }

    if (state.inFence) {
      stream.skipToEnd();
      return "monospace";
    }

    if (stream.eatSpace()) return null;
    if (stream.match(/^`[^`]+`/)) return "monospace";
    if (stream.match(/^!\[[^\]]*\]\([^)]*\)/)) return "link";
    if (stream.match(/^\[[^\]]+\]\([^)]*\)/)) return "link";
    if (stream.match(/^\*\*[^*\n]+\*\*/)) return "strong";
    if (stream.match(/^__[^_\n]+__/)) return "strong";
    if (stream.match(/^\*[^*\n]+\*/)) return "emphasis";
    if (stream.match(/^_[^_\n]+_/)) return "emphasis";
    if (stream.match(/^<\/?[a-zA-Z][^>]*>/)) return "tagName";
    stream.next();
    return null;
  },
};

const jsonParser: StreamParser<Record<string, never>> = {
  startState: () => ({}),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('"')) {
      readQuoted(stream, '"');
      if (stream.match(/^\s*:/, false)) return "propertyName";
      return "string";
    }
    if (stream.match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^(?:true|false|null)\b/)) return "atom";
    stream.next();
    return null;
  },
};

const typstLanguage = StreamLanguage.define(typstParser);
const latexLanguage = StreamLanguage.define(latexParser);
const bibtexLanguage = StreamLanguage.define(bibtexParser);
const markdownLanguage = StreamLanguage.define(markdownParser);
const jsonLanguage = StreamLanguage.define(jsonParser);

const LANGUAGE_EXTENSIONS: Record<EditorLanguageId, Extension> = {
  typst: typstLanguage,
  latex: latexLanguage,
  bibtex: bibtexLanguage,
  markdown: markdownLanguage,
  json: jsonLanguage,
};

/** 拡張子に対応する CodeMirror 言語拡張を返す。未対応拡張子は空配列 */
export function languageExtensionForPath(path: string | undefined): Extension {
  const id = languageIdForPath(path);
  return id ? LANGUAGE_EXTENSIONS[id] : [];
}

/**
 * 既存 CSS 変数トークンのみで配色した HighlightStyle。
 * data-theme（light / dark / navy）の切り替えにそのまま追従する。
 */
export const editorHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: tags.quote, color: "var(--muted)" },
  { tag: tags.heading, color: "var(--accent)", fontWeight: "700" },
  {
    tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.tagName],
    color: "var(--accent)",
  },
  { tag: [tags.string, tags.url, tags.link], color: "var(--syntax-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--syntax-number)" },
  {
    tag: [tags.typeName, tags.propertyName, tags.attributeName, tags.labelName, tags.meta],
    color: "var(--syntax-type)",
  },
  { tag: tags.monospace, fontFamily: "var(--font-editor-mono)", color: "var(--syntax-number)" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
]);

export const editorSyntaxHighlighting: Extension = syntaxHighlighting(editorHighlightStyle);
