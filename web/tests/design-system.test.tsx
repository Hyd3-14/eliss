import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vitest";
import { FileTree } from "../src/file-tree";
import { fileIconName, FormatIcon } from "../src/icons";
import { ProjectsView } from "../src/projects-view";
import type { ResolvedThread, ReviewStatus } from "../src/review";
import { ReviewPanel } from "../src/review-panel";
import { EngineBadge } from "../src/status";

function resolvedThread(id: string, status: ReviewStatus): ResolvedThread {
  return {
    path: `.review/threads/${id}.json`,
    range: status === "orphaned" ? null : { start: 0, end: 4 },
    status,
    position: { start: 0, end: 4, line: 1 },
    thread: {
      version: 1,
      id,
      target: "main.typ",
      anchor: { type: "TextQuoteSelector", exact: "検証する文", prefix: "", suffix: "" },
      position: { start: 0, end: 4, line: 1 },
      status,
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      comments: [
        {
          id: "cmt-000000000001",
          author: "alice",
          created_at: "2026-12-17T00:00:00.000Z",
          body: "本文",
        },
      ],
    },
  };
}

describe("デザインシステムの部品（#58）", () => {
  it("レビュー一覧の項目とバッジが、状態ごとの共通クラスで描画される", () => {
    const threads = [
      resolvedThread("thr-000000000001", "open"),
      resolvedThread("thr-000000000002", "resolved"),
      resolvedThread("thr-000000000003", "orphaned"),
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <ReviewPanel
          threads={threads}
          otherCount={0}
          selectedId="thr-000000000001"
          onSelect={() => {}}
          onAdd={() => undefined}
        />
      ),
      host,
    );
    try {
      const items = host.querySelectorAll(".review-item");
      expect(items.length).toBe(3);
      expect(items[0].classList.contains("status-open")).toBe(true);
      expect(items[1].classList.contains("status-resolved")).toBe(true);
      expect(items[2].classList.contains("status-orphaned")).toBe(true);
      expect(items[0].classList.contains("selected")).toBe(true);
      expect(items[1].classList.contains("selected")).toBe(false);

      const badges = host.querySelectorAll(".review-badge");
      expect(badges.length).toBe(3);
      expect(badges[0].classList.contains("badge-open")).toBe(true);
      expect(badges[1].classList.contains("badge-resolved")).toBe(true);
      expect(badges[2].classList.contains("badge-orphaned")).toBe(true);
      expect([...badges].map((badge) => badge.textContent?.trim())).toEqual([
        "未対応",
        "解決",
        "孤児",
      ]);

      const submit = host.querySelector(".review-add button[type='submit']");
      expect(submit?.classList.contains("button")).toBe(true);
    } finally {
      dispose();
      host.remove();
    }
  });

  it("ファイルツリーの項目が共通の一覧クラスで描画され、選択中が active になる", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <FileTree
          paths={["main.typ", "chapters/intro.typ"]}
          active="main.typ"
          onSelect={() => {}}
          onAdd={() => {}}
          onDelete={() => {}}
          onRename={() => {}}
        />
      ),
      host,
    );
    try {
      const tree = host.querySelector(".file-tree");
      expect(tree).not.toBeNull();
      const active = host.querySelector(".file-tree li.active .file-name");
      expect(active?.textContent).toContain("main.typ");
      expect(host.querySelector(".folder-toggle")).not.toBeNull();
      expect(host.querySelector(".file-add button[type='submit']")?.textContent).toContain("追加");
    } finally {
      dispose();
      host.remove();
    }
  });

  it("削除とフォルダ開閉は、文字グリフではなくアイコンで描画される（#93）", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <FileTree
          paths={["main.typ", "chapters/intro.typ"]}
          active="main.typ"
          onSelect={() => {}}
          onAdd={() => {}}
          onDelete={() => {}}
          onRename={() => {}}
        />
      ),
      host,
    );
    try {
      const toggle = host.querySelector<HTMLButtonElement>(".folder-toggle");
      expect(toggle?.getAttribute("aria-expanded")).toBe("false");
      expect(toggle?.querySelector('[data-icon="chevron-right"] path')).not.toBeNull();
      expect(host.textContent).not.toMatch(/[×▾▸]/);
      toggle?.click();
      await vi.waitFor(() => {
        expect(toggle?.getAttribute("aria-expanded")).toBe("true");
        expect(toggle?.querySelector('[data-icon="chevron-right"]')).not.toBeNull();
        expect(host.querySelector('.file-delete [data-icon="x"]')).not.toBeNull();
      });
    } finally {
      dispose();
      host.remove();
    }
  });

  it("ファイルツリーで Typst / LaTeX ファイルに専用モノクロアイコンが表示される（#154）", () => {
    expect(fileIconName("main.typ")).toBe("typst");
    expect(fileIconName("paper.tex")).toBe("latex");
    expect(fileIconName("refs.bib")).toBe("latex");
    expect(fileIconName("macros.sty")).toBe("latex");
    expect(fileIconName("custom.cls")).toBe("latex");
    expect(fileIconName("notes.md")).toBe("file");
    expect(fileIconName("figure.png")).toBe("file");

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <FileTree
          paths={["main.typ", "paper.tex", "refs.bib", "macros.sty", "notes.md"]}
          active="main.typ"
          entry="main.typ"
          onSetEntry={() => {}}
          onSelect={() => {}}
          onAdd={() => {}}
          onDelete={() => {}}
          onRename={() => {}}
        />
      ),
      host,
    );
    try {
      const iconOf = (path: string) =>
        host.querySelector<SVGElement>(`.file-name[data-path="${path}"] svg`);

      const typstSvg = iconOf("main.typ");
      const texSvg = iconOf("paper.tex");
      const bibSvg = iconOf("refs.bib");
      const stySvg = iconOf("macros.sty");
      const mdSvg = iconOf("notes.md");

      expect(typstSvg?.getAttribute("data-icon")).toBe("typst");
      expect(texSvg?.getAttribute("data-icon")).toBe("latex");
      expect(bibSvg?.getAttribute("data-icon")).toBe("latex");
      expect(stySvg?.getAttribute("data-icon")).toBe("latex");
      expect(mdSvg?.getAttribute("data-icon")).toBe("file");

      for (const svg of [typstSvg, texSvg, bibSvg, stySvg]) {
        expect(svg?.getAttribute("aria-hidden")).toBe("true");
        expect(svg?.getAttribute("focusable")).toBe("false");
        expect(svg?.getAttribute("fill")).toBe("currentColor");
        expect(svg?.outerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}|rgb\(/);
      }
      expect(mdSvg?.getAttribute("aria-hidden")).toBe("true");
      expect(mdSvg?.getAttribute("stroke")).toBe("currentColor");
    } finally {
      dispose();
      host.remove();
    }
  });

  it("プロジェクト一覧とエンジンバッジで Typst / LaTeX アイコンが currentColor で描画される（#154）", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <>
          <EngineBadge engine="typst" />
          <EngineBadge engine="tex" />
          <FormatIcon name="typst" />
          <ProjectsView
            projects={[
              {
                id: "p-typst",
                title: "Typst 論文",
                engine: "typst",
                files: { "main.typ": "= Hello" },
                active: "main.typ",
                entry: "main.typ",
                updatedAt: 2,
              },
              {
                id: "p-tex",
                title: "LaTeX 論文",
                engine: "tex",
                files: { "main.tex": "\\documentclass{article}" },
                active: "main.tex",
                entry: "main.tex",
                updatedAt: 1,
              },
            ]}
            activeProjectId="p-typst"
            locale="ja"
            onOpen={() => {}}
            onCreate={() => {}}
            onRename={() => {}}
            onDelete={() => {}}
          />
        </>
      ),
      host,
    );
    try {
      expect(
        host.querySelector('.engine-badge[data-engine="typst"] svg[data-icon="typst"]'),
      ).not.toBeNull();
      expect(
        host.querySelector('.engine-badge[data-engine="tex"] svg[data-icon="latex"]'),
      ).not.toBeNull();
      expect(
        host.querySelector('.projects-row[data-project-id="p-typst"] svg[data-icon="typst"]'),
      ).not.toBeNull();
      expect(
        host.querySelector('.projects-row[data-project-id="p-tex"] svg[data-icon="latex"]'),
      ).not.toBeNull();
      expect(
        host.querySelector(
          '.projects-template-option[data-template="typst-paper"] svg[data-icon="typst"]',
        ),
      ).not.toBeNull();
      expect(
        host.querySelector(
          '.projects-template-option[data-template="tex-paper"] svg[data-icon="latex"]',
        ),
      ).not.toBeNull();

      for (const svg of host.querySelectorAll<SVGElement>("svg.format-icon")) {
        expect(svg.getAttribute("aria-hidden")).toBe("true");
        expect(svg.getAttribute("fill")).toBe("currentColor");
        expect(svg.outerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}|rgb\(/);
      }
    } finally {
      dispose();
      host.remove();
    }
  });

  it("GitHub App の installUrl がある場合だけリポジトリ追加リンクを安全な属性で表示する", () => {
    const installUrl = "https://github.com/apps/eliss-dev/installations/new";
    const renderWith = (
      session: { login: string; userId: number; expiresAt: number; installUrl?: string },
      repos: {
        id: number;
        owner: string;
        name: string;
        fullName: string;
        defaultBranch: string;
        private: boolean;
        installationId: number;
        repositorySelection: string;
      }[],
    ) => {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const dispose = render(
        () => (
          <ProjectsView
            projects={[]}
            locale="ja"
            githubSession={session}
            githubRepos={repos}
            onGitHubConnect={() => {}}
            onOpen={() => {}}
            onCreate={() => {}}
            onRename={() => {}}
            onDelete={() => {}}
          />
        ),
        host,
      );
      const link = host.querySelector<HTMLAnchorElement>("a.projects-github-install");
      const result = link
        ? {
            href: link.getAttribute("href"),
            target: link.getAttribute("target"),
            rel: link.getAttribute("rel"),
            text: link.textContent?.trim(),
          }
        : null;
      dispose();
      host.remove();
      return result;
    };

    const baseSession = { login: "Hyd3-14", userId: 1, expiresAt: Date.now() + 60_000 };
    expect(renderWith(baseSession, [])).toBeNull();
    expect(renderWith({ ...baseSession, installUrl }, [])).toEqual({
      href: installUrl,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "GitHub App でリポジトリを追加",
    });
    expect(
      renderWith({ ...baseSession, installUrl }, [
        {
          id: 10,
          owner: "Hyd3-14",
          name: "paper",
          fullName: "Hyd3-14/paper",
          defaultBranch: "main",
          private: true,
          installationId: 1,
          repositorySelection: "selected",
        },
      ]),
    ).toEqual({
      href: installUrl,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "GitHub App でリポジトリを追加",
    });
  });
});
