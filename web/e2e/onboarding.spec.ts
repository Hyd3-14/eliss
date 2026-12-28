import { expect, test, type Page } from "@playwright/test";

async function waitForPdf(page: Page) {
  await expect(page.locator(".cm-content")).toBeVisible();
  await expect(page.locator(".pdf-viewer canvas").first()).toBeVisible({ timeout: 60_000 });
}

test("初回アクセスでサンプル Suggestion を 1 クリック採用し、エディタと PDF が更新される", async ({
  page,
}) => {
  await page.goto("/");
  await waitForPdf(page);
  await expect(page.locator('[role="status"]')).toHaveText("コンパイル成功");

  // 既定は 2 ペイン（ファイルツリー閉・コメント閉）
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);

  // コメントパネルを開くとサンプル Suggestion があり、1 クリックで採用できる
  await page.locator(".open-comments").click();
  await expect(page.locator(".review-suggestion")).toBeVisible();
  await page.getByRole("button", { name: "採用" }).click();

  await expect(page.locator(".cm-content")).toContainText(
    "日本語の文章と English text を自然に混ぜて書けます。",
  );
  await expect(page.locator(".review-item.status-resolved")).toBeVisible();
  await expect(page.locator(".textLayer").first()).toContainText("自然に混ぜて書けます");
});

test("ローカル下書きを空の GitHub リポジトリへ昇格し、MCP 設定スニペットをコピーできる", async ({
  page,
}) => {
  let capturedCommitBody: Record<string, unknown> | undefined;

  await page.route("**/api/session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        login: "octocat",
        userId: 1,
        expiresAt: Date.now() + 3600_000,
      }),
    });
  });

  await page.route("**/api/repos", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        repositories: [
          {
            id: 201,
            owner: "octocat",
            name: "empty-paper",
            fullName: "octocat/empty-paper",
            defaultBranch: "main",
            private: true,
            installationId: 10,
            repositorySelection: "selected",
          },
        ],
        hasAllRepositoriesSelection: false,
      }),
    });
  });

  await page.route("**/api/repos/octocat/empty-paper/tree*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        branch: "main",
        headCommit: null,
        treeSha: null,
        truncated: false,
        empty: true,
        files: [],
      }),
    });
  });

  await page.route("**/api/repos/octocat/empty-paper/commits", async (route) => {
    capturedCommitBody = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        commitSha: "a".repeat(40),
        treeSha: "b".repeat(40),
        fileShas: {},
      }),
    });
  });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await waitForPdf(page);

  // オーバーフローメニューから MCP 設定をコピー
  await page.locator(".overflow-open").click();
  const mcpBtn = page.locator('[data-action="copy-mcp-config"]');
  await expect(mcpBtn).toBeVisible();
  await mcpBtn.click();
  await expect(mcpBtn).toContainText("MCP 設定をコピーしました");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("packages/review-core/src/mcp.ts");
  expect(copied).toContain("--project");

  // 同じオーバーフローメニューから空の GitHub リポジトリへ昇格
  await page.getByRole("menuitem", { name: "GitHub に保存" }).click();
  const dialog = page.locator(".git-checkpoint-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#git-promote-repo")).toHaveValue("octocat/empty-paper");
  await dialog.locator("#git-checkpoint-message").fill("Initial paper draft");
  await dialog.getByRole("button", { name: "GitHub に保存" }).click();

  await expect.poll(() => capturedCommitBody !== undefined).toBe(true);
  expect(capturedCommitBody?.baseCommit).toBeNull();
  expect(capturedCommitBody?.message).toBe("Initial paper draft");
  const changes = (capturedCommitBody?.changes ?? []) as Array<{ path: string }>;
  expect(changes.some((ch) => ch.path === "main.typ")).toBe(true);
  expect(changes.some((ch) => ch.path.startsWith(".review/threads/"))).toBe(true);
});
