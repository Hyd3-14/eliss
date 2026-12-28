import { render } from "@solidjs/web";
import { describe, expect, it } from "vitest";
import {
  isMarkdownPath,
  MarkdownPreview,
  parseMarkdown,
  sanitizeMarkdownImageUrl,
  sanitizeMarkdownUrl,
} from "../src/markdown-preview";

describe("markdown-preview", () => {
  it("拡張子判定が .md のみ真になる", () => {
    expect(isMarkdownPath("README.md")).toBe(true);
    expect(isMarkdownPath("docs/REBUTTAL.MD")).toBe(true);
    expect(isMarkdownPath("main.typ")).toBe(false);
    expect(isMarkdownPath("main.mdx")).toBe(false);
    expect(isMarkdownPath(undefined)).toBe(false);
  });

  it("危険な URL スキームを拒否し、安全な URL を許可する", () => {
    expect(sanitizeMarkdownUrl("https://example.com/paper")).toBe("https://example.com/paper");
    expect(sanitizeMarkdownUrl("http://example.com")).toBe("http://example.com");
    expect(sanitizeMarkdownUrl("mailto:author@example.com")).toBe("mailto:author@example.com");
    expect(sanitizeMarkdownUrl("./docs/note.md")).toBe("./docs/note.md");
    expect(sanitizeMarkdownUrl("#section-1")).toBe("#section-1");

    expect(sanitizeMarkdownUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeMarkdownUrl("JAVASCRIPT:alert(1)")).toBeUndefined();
    expect(sanitizeMarkdownUrl("java\tscript:alert(1)")).toBeUndefined();
    expect(sanitizeMarkdownUrl("vbscript:msgbox(1)")).toBeUndefined();
    expect(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(sanitizeMarkdownUrl("//evil.example/payload")).toBeUndefined();

    expect(sanitizeMarkdownImageUrl("https://example.com/fig.png")).toBe(
      "https://example.com/fig.png",
    );
    expect(sanitizeMarkdownImageUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeMarkdownImageUrl("data:image/svg+xml,<svg/>")).toBeUndefined();
    expect(sanitizeMarkdownImageUrl("./local.png")).toBeUndefined();
  });

  it("基本構文を AST へ変換し、プレビューとして描画する", () => {
    const source = [
      "# 研究メモ",
      "",
      "本文に **強調** と `code` と [公式](https://example.com) がある。",
      "",
      "- 項目1",
      "- 項目2",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "> 引用文",
      "",
      "| 列A | 列B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n");

    const ast = parseMarkdown(source);
    expect(ast.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "code",
      "blockquote",
      "table",
    ]);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <MarkdownPreview path="README.md" content={source} />, host);
    try {
      expect(host.querySelector(".markdown-preview h1")?.textContent).toBe("研究メモ");
      expect(host.querySelector("strong")?.textContent).toBe("強調");
      expect(host.querySelector("p code")?.textContent).toBe("code");
      const link = host.querySelector("a");
      expect(link?.getAttribute("href")).toBe("https://example.com");
      expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
      expect(host.querySelectorAll("ul li")).toHaveLength(2);
      expect(host.querySelector("pre[data-lang='ts'] code")?.textContent).toBe("const x = 1;");
      expect(host.querySelector("blockquote p")?.textContent).toBe("引用文");
      expect(host.querySelectorAll("table th")).toHaveLength(2);
      expect(host.querySelectorAll("table td")).toHaveLength(2);
    } finally {
      dispose();
      host.remove();
    }
  });

  it("生 HTML・script・イベントハンドラ・javascript URL を無害化する", () => {
    const malicious = [
      "# XSS Test",
      "",
      '<script>alert("xss")</script>',
      "",
      '<img src="x" onerror="alert(1)">',
      "",
      "[Click](javascript:alert(1))",
      "",
      "![Bad](javascript:alert(2))",
      "",
      '<a href="javascript:alert(3)" onclick="alert(4)">raw</a>',
    ].join("\n");

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <MarkdownPreview path="README.md" content={malicious} />, host);
    try {
      expect(host.querySelector("script")).toBeNull();
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("a")).toBeNull();
      expect(host.querySelector("[onerror]")).toBeNull();
      expect(host.querySelector("[onclick]")).toBeNull();
      expect(host.textContent).toContain("Click");
      expect(host.textContent).toContain('<script>alert("xss")</script>');
    } finally {
      dispose();
      host.remove();
    }
  });

  it("外部画像に referrerpolicy=no-referrer を付与し、深い引用や長い見出しでも安全に描画する", () => {
    const deepQuote = `${"> ".repeat(45)}深い引用テキスト`;
    const longHeading = `# ${"a".repeat(2000)} ${"#".repeat(2000)}`;
    const source = [longHeading, "", deepQuote, "", "![図](https://example.com/figure.png)"].join(
      "\n",
    );

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <MarkdownPreview path="README.md" content={source} />, host);
    try {
      const img = host.querySelector("img");
      expect(img?.getAttribute("src")).toBe("https://example.com/figure.png");
      expect(img?.getAttribute("referrerpolicy")).toBe("no-referrer");

      const heading = host.querySelector("h1");
      expect(heading?.textContent).toBe("a".repeat(2000));

      // 再帰上限 32 を超えた分は blockquote のネストを打ち切り通常テキストになる
      expect(host.querySelectorAll("blockquote").length).toBeLessThanOrEqual(32);
      expect(host.textContent).toContain("深い引用テキスト");
    } finally {
      dispose();
      host.remove();
    }
  });
});
