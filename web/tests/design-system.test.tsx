import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vitest";
import { FileTree } from "../src/file-tree";
import type { ResolvedThread, ReviewStatus } from "../src/review";
import { ReviewPanel } from "../src/review-panel";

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
          author: "tantan",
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
      expect(toggle?.getAttribute("aria-expanded")).toBe("true");
      expect(toggle?.querySelector('[data-icon="chevron-right"] path')).not.toBeNull();
      expect(host.querySelector('.file-delete [data-icon="x"]')).not.toBeNull();
      expect(host.textContent).not.toMatch(/[×▾▸]/);
      toggle?.click();
      await vi.waitFor(() => {
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(toggle?.querySelector('[data-icon="chevron-right"]')).not.toBeNull();
      });
    } finally {
      dispose();
      host.remove();
    }
  });
});
