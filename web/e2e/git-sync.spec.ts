import { expect, test, type Page } from "@playwright/test";

const SAMPLE_TYP = '#set document(title: "Git Sync Paper")\n= Hello\nInitial body.\n';
const SAMPLE_REVIEW = JSON.stringify(
  {
    version: 1,
    id: "t-1",
    target: "main.typ",
    status: "open",
    comments: [
      {
        id: "c-1",
        author: "reviewer",
        body: "Check this",
        createdAt: "2026-12-28T00:00:00Z",
      },
    ],
  },
  null,
  2,
);

async function sha1Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const combined = new Uint8Array(header.byteLength + bytes.byteLength);
  combined.set(header, 0);
  combined.set(bytes, header.byteLength);
  const cryptoMod = await import("node:crypto");
  return cryptoMod.createHash("sha1").update(combined).digest("hex");
}

async function waitForEditor(page: Page) {
  await expect(page.locator(".cm-content")).toBeVisible();
  await expect(page.locator(".pdf-viewer canvas").first()).toBeVisible({ timeout: 30_000 });
}

test("GitHub 接続済み一覧からリポジトリを開き、編集とチェックポイント保存（.review/ 同時 commit）ができる", async ({
  page,
}) => {
  const mainSha = await sha1Hex(SAMPLE_TYP);
  const reviewSha = await sha1Hex(SAMPLE_REVIEW);
  const headCommit = "1".repeat(40);
  const nextCommit = "2".repeat(40);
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
            id: 101,
            owner: "octocat",
            name: "thesis",
            fullName: "octocat/thesis",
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

  await page.route("**/api/repos/octocat/thesis/tree*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ETag: `"${headCommit}"` },
      body: JSON.stringify({
        branch: "main",
        headCommit,
        treeSha: "3".repeat(40),
        truncated: false,
        files: [
          { path: "main.typ", sha: mainSha, size: SAMPLE_TYP.length, mode: "100644" },
          {
            path: ".review/threads/t-1.json",
            sha: reviewSha,
            size: SAMPLE_REVIEW.length,
            mode: "100644",
          },
        ],
      }),
    });
  });

  await page.route(`**/api/repos/octocat/thesis/blobs/${mainSha}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: SAMPLE_TYP,
    });
  });

  await page.route(`**/api/repos/octocat/thesis/blobs/${reviewSha}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: SAMPLE_REVIEW,
    });
  });

  await page.route("**/api/repos/octocat/thesis/commits", async (route) => {
    capturedCommitBody = route.request().postDataJSON() as Record<string, unknown>;
    const updatedMainSha = await sha1Hex(SAMPLE_TYP + "\nAdded line.\n");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        commitSha: nextCommit,
        treeSha: "4".repeat(40),
        fileShas: { "main.typ": updatedMainSha },
      }),
    });
  });

  await page.goto("/?view=projects");
  await expect(page.locator(".projects-github-user")).toContainText("octocat");
  await page.getByRole("button", { name: /octocat\/thesis/ }).click();
  await waitForEditor(page);

  await expect(page.locator(".header-checkpoint-btn")).toBeVisible();
  // .review/threads/ 配下へコメントを追加し、原稿と同時 commit されることを検証する
  await page.locator(".open-comments").click();
  await page.locator("#review-draft").fill("E2E review note");
  await page.locator(".review-add button[type='submit']").click();

  await page.locator(".cm-content").click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("\nAdded line.\n");

  await expect(page.locator(".header-checkpoint-btn")).toContainText(/[1-9]/, { timeout: 5_000 });
  await page.locator(".header-checkpoint-btn").click();
  await expect(page.locator(".git-checkpoint-dialog")).toBeVisible();
  await page.locator("#git-checkpoint-message").fill("Update draft");
  await page.locator(".git-checkpoint-dialog button[type='submit']").click();

  await expect(page.locator(".git-checkpoint-dialog .git-status-note.is-saved")).toBeVisible();
  expect(capturedCommitBody).toBeTruthy();
  expect(capturedCommitBody?.message).toBe("Update draft");
  const changes = capturedCommitBody?.changes as Array<{ path: string }>;
  const changedPaths = changes.map((c) => c.path);
  expect(changedPaths).toContain("main.typ");
  expect(changedPaths.some((p) => p.startsWith(".review/threads/"))).toBe(true);
});

test("409 衝突で重複パスがあるとき 2 択ダイアログが出て、取り込み選択でローカル変更が退避される", async ({
  page,
}) => {
  const mainSha = await sha1Hex(SAMPLE_TYP);
  const remoteUpdated = '#set document(title: "Git Sync Paper")\n= Hello\nRemote updated.\n';
  const remoteUpdatedSha = await sha1Hex(remoteUpdated);
  const headCommit = "1".repeat(40);
  const remoteCommit = "9".repeat(40);
  let treeCallCount = 0;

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
            id: 102,
            owner: "octocat",
            name: "conflict-paper",
            fullName: "octocat/conflict-paper",
            defaultBranch: "main",
            private: false,
            installationId: 10,
            repositorySelection: "selected",
          },
        ],
        hasAllRepositoriesSelection: false,
      }),
    });
  });

  await page.route("**/api/repos/octocat/conflict-paper/tree*", async (route) => {
    treeCallCount++;
    const currentHead = treeCallCount === 1 ? headCommit : remoteCommit;
    const currentSha = treeCallCount === 1 ? mainSha : remoteUpdatedSha;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ETag: `"${currentHead}"` },
      body: JSON.stringify({
        branch: "main",
        headCommit: currentHead,
        treeSha: "3".repeat(40),
        truncated: false,
        files: [{ path: "main.typ", sha: currentSha, size: 100, mode: "100644" }],
      }),
    });
  });

  await page.route(`**/api/repos/octocat/conflict-paper/blobs/${mainSha}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: SAMPLE_TYP,
    });
  });

  await page.route(
    `**/api/repos/octocat/conflict-paper/blobs/${remoteUpdatedSha}`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        body: remoteUpdated,
      });
    },
  );

  await page.route("**/api/repos/octocat/conflict-paper/commits", async (route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "conflict", headCommit: remoteCommit }),
    });
  });

  await page.goto("/?view=projects");
  await page.getByRole("button", { name: /octocat\/conflict-paper/ }).click();
  await waitForEditor(page);

  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("\nLocal edit.\n");

  await expect(page.locator(".header-checkpoint-btn")).toContainText("1", { timeout: 5_000 });
  await page.locator(".header-checkpoint-btn").click();
  await page.locator("#git-checkpoint-message").fill("Try save");
  await page.locator(".git-checkpoint-dialog button[type='submit']").click();

  await expect(page.locator(".git-conflict-dialog")).toBeVisible();
  await expect(page.locator(".git-conflict-paths")).toContainText("main.typ");
  await page.locator(".git-conflict-dialog .projects-dialog-submit").click();

  await expect(page.locator(".git-conflict-dialog")).toBeHidden();
  await expect(page.locator(".cm-content")).toContainText("Remote updated.");

  await page.locator(".git-checkpoint-dialog .icon-button").click();
  await page.locator(".header-projects-link").click();
  await expect(page.locator(".projects-list")).toContainText("octocat/conflict-paper");
  await expect(page.locator(".projects-list")).toContainText(/退避|backup/);
});

test("未ログイン時は GitHub 接続ボタンが表示され、従来どおり IndexedDB で完結する", async ({
  page,
}) => {
  await page.route("**/api/session", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "unauthenticated" }),
    });
  });

  await page.goto("/?view=projects");
  await expect(page.locator(".projects-github-connect")).toBeVisible();
  await expect(page.locator(".projects-list")).toBeVisible();

  await page.locator(".projects-row-open").first().click();
  await waitForEditor(page);
  await expect(page.locator(".header-checkpoint-btn")).toHaveCount(0);
});
