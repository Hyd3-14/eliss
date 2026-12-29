import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { CheckpointSaveDialog } from "../src/git-sync-dialogs";

describe("CheckpointSaveDialog", () => {
  it("B1: 開いたまま親の再評価で diff や project が更新されても手入力のコミットメッセージを上書きしない", () => {
    const [open, setOpen] = createSignal(false);
    const [tick, setTick] = createSignal(0);
    const host = document.createElement("div");
    document.body.appendChild(host);

    const dispose = render(
      () => (
        <CheckpointSaveDialog
          open={open() && tick() >= 0}
          repoFullName="octocat/paper"
          branch="main"
          diff={{
            added: [],
            modified: ["main.typ"],
            deleted: [],
            changedPaths: ["main.typ"],
          }}
          files={{ "main.typ": "= はじめに\n本文\n" }}
          syncState="idle"
          onSave={vi.fn(async () => false)}
          onReconnect={vi.fn()}
          onClose={() => setOpen(false)}
        />
      ),
      host,
    );

    try {
      // false → true の遷移で自動要約がプリフィルされる
      setOpen(true);
      flush();
      const input = host.querySelector<HTMLInputElement>("#git-checkpoint-message")!;
      expect(input.value).toBe("edit: main.typ（はじめに）を更新");

      // 利用者が手動編集した後に親側が再評価されても（open は true のまま）上書きされない
      input.value = "自分で書いた理由";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      flush();
      setTick(1);
      flush();
      expect(input.value).toBe("自分で書いた理由");

      // 一度閉じて開き直すと（false → true）再び自動要約が入る
      setOpen(false);
      flush();
      setOpen(true);
      flush();
      expect(input.value).toBe("edit: main.typ（はじめに）を更新");
    } finally {
      dispose();
      host.remove();
    }
  });
});
