import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BYTES.toString("base64")}`;

async function ensureTreeOpen(page: Page) {
  const openButton = page.getByRole("button", { name: "ファイル一覧を開く" });
  if (await openButton.isVisible()) await openButton.click();
}

async function addFileWithContent(page: Page, path: string, content: string) {
  await ensureTreeOpen(page);
  const input = page.getByLabel("新しいファイルのパス");
  await input.fill(path);
  await input.press("Enter");
  await expect(page.locator(`.file-tree [data-path="${path}"]`)).toBeVisible();
  if (content) {
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(content);
  }
}

async function importImageFile(page: Page, name: string, bytes: Buffer) {
  await ensureTreeOpen(page);
  await page.getByLabel("新しいファイルのパス").fill("figures/placeholder.typ");
  await page.getByRole("button", { name: "追加" }).click();
  await page.getByRole("button", { name: "figures にファイルを追加" }).click();
  await expect(page.locator(".file-add-target")).toHaveText("追加先: figures/");
  await page.locator('.file-add input[type="file"]').setInputFiles({
    name,
    mimeType: "image/png",
    buffer: bytes,
  });
  await expect(page.locator(`.file-tree [data-path="figures/${name}"]`)).toBeVisible();
}

async function saveCurrentAsTemplate(page: Page, name: string) {
  await page.locator(".overflow-open").click();
  await page.getByRole("menuitem", { name: "テンプレートとして保存" }).click();
  await expect(page.locator(".save-template-dialog")).toBeVisible();
  await page.locator('.save-template-dialog input[name="templateName"]').fill(name);
  await page.locator(".save-template-submit").click();
  await expect(page.locator(".save-template-dialog")).toBeHidden();
}

test("原稿をテンプレートとして保存すると新規作成で選べる", async ({ page }) => {
  await page.goto("/?view=projects");
  await page.locator(".projects-new-button").click();
  await page.locator('.projects-dialog input[name="title"]').fill("元原稿");
  await page.locator(".projects-dialog-submit").click();
  await expect(page.locator(".editor-pane")).toBeVisible();

  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("= 研究室テンプレート本文");

  await importImageFile(page, "a.png", TINY_PNG_BYTES);
  await page.waitForTimeout(500);

  await saveCurrentAsTemplate(page, "研究室の卒論");

  await page.locator(".header-projects-link").click();
  await expect(page.locator(".projects-view")).toBeVisible();
  await page.locator(".projects-new-button").click();
  await expect(page.locator(".projects-dialog")).toBeVisible();

  const option = page.getByRole("radio", { name: /研究室の卒論/ });
  await expect(option).toBeVisible();
  await option.click();
  await page.locator('.projects-dialog input[name="title"]').fill("テンプレートから作成");
  await page.locator(".projects-dialog-submit").click();

  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("研究室テンプレート本文");
  await expect(page.locator('.file-tree [data-path="figures/a.png"]')).toBeVisible();
});

test("テンプレートにはコメントを含めない", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".editor-pane")).toBeVisible();

  // サンプル原稿には初回種付けのコメントが 1 件以上入っている
  await expect(page.locator(".open-comments")).toBeVisible();
  await saveCurrentAsTemplate(page, "コメント除外テスト");

  await page.locator(".header-projects-link").click();
  await page.locator(".projects-new-button").click();
  await page.getByRole("radio", { name: /コメント除外テスト/ }).click();
  await page.locator('.projects-dialog input[name="title"]').fill("コメントなし原稿");
  await page.locator(".projects-dialog-submit").click();

  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page.locator(".open-comments")).toContainText("未対応 0件");
  await page.locator(".open-comments").click();
  await expect(page.locator(".review-item")).toHaveCount(0);
});

test("書き出したテンプレートを別のブラウザで読み込める", async ({ browser }) => {
  const ctx1 = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: "ja-JP",
  });
  const page1 = await ctx1.newPage();
  await page1.goto("/");
  await expect(page1.locator(".editor-pane")).toBeVisible();
  await addFileWithContent(page1, "notes.typ", "= 補足ノート");
  await page1.waitForTimeout(500);
  await saveCurrentAsTemplate(page1, "研究室の卒論");

  await page1.locator(".header-projects-link").click();
  await page1.locator(".projects-new-button").click();
  await page1
    .locator(".projects-template-item")
    .filter({ hasText: "研究室の卒論" })
    .locator(".projects-template-menu-trigger")
    .click();

  const downloadPromise = page1.waitForEvent("download");
  await page1.getByRole("menuitem", { name: "書き出し" }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const jsonContent = await readFile(downloadPath!, "utf-8");
  await ctx1.close();

  // マイテンプレートが 0 件の別ブラウザコンテキスト
  const ctx2 = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: "ja-JP",
  });
  const page2 = await ctx2.newPage();
  await page2.goto("/?view=projects");
  await page2.locator(".projects-new-button").click();
  await expect(
    page2.locator(".projects-template-group-label", { hasText: "マイテンプレート" }),
  ).toHaveCount(0);

  await page2.locator(".projects-template-import-input").setInputFiles({
    name: "lab-thesis.eliss-template.json",
    mimeType: "application/json",
    buffer: Buffer.from(jsonContent, "utf-8"),
  });

  const importedOption = page2.getByRole("radio", { name: /研究室の卒論/ });
  await expect(importedOption).toBeVisible();
  await importedOption.click();
  await page2.locator('.projects-dialog input[name="title"]').fill("別ブラウザで作成");
  await page2.locator(".projects-dialog-submit").click();

  await expect(page2.locator(".editor-pane")).toBeVisible();
  await ensureTreeOpen(page2);
  await expect(page2.locator('.file-tree [data-path="main.typ"]')).toBeVisible();
  await expect(page2.locator('.file-tree [data-path="notes.typ"]')).toBeVisible();
  await ctx2.close();
});

test("不正なテンプレートファイルは理由を示して拒否する", async ({ page }) => {
  await page.goto("/?view=projects");
  await page.locator(".projects-new-button").click();
  await expect(page.locator(".projects-dialog")).toBeVisible();

  const evilPayload = JSON.stringify({
    formatVersion: 1,
    name: "危険テンプレート",
    engine: "typst",
    mainFile: "main.typ",
    files: {
      "main.typ": "= ok",
      "../evil.typ": "evil",
    },
  });

  await page.locator(".projects-template-import-input").setInputFiles({
    name: "evil.eliss-template.json",
    mimeType: "application/json",
    buffer: Buffer.from(evilPayload, "utf-8"),
  });

  await expect(page.locator(".projects-import-error")).toBeVisible();
  await expect(page.locator(".projects-import-error")).toContainText("../evil.typ");
  await expect(page.getByRole("radio", { name: /危険テンプレート/ })).toHaveCount(0);
  await expect(
    page.locator(".projects-template-group-label", { hasText: "マイテンプレート" }),
  ).toHaveCount(0);
});

test("組み込みテンプレートは削除できないが複製できる", async ({ page }) => {
  await page.goto("/?view=projects");
  await page.locator(".projects-new-button").click();
  await expect(page.locator(".projects-dialog")).toBeVisible();

  await page
    .locator(
      '.projects-template-item[data-template-row="scis-paper"] .projects-template-menu-trigger',
    )
    .click();

  const menu = page.locator(
    '.projects-template-item[data-template-row="scis-paper"] [role="menu"]',
  );
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "削除" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "名前を変更" })).toHaveCount(0);

  await menu.getByRole("menuitem", { name: "複製" }).click();
  await expect(page.getByRole("radio", { name: /SCIS 論文 のコピー/ })).toBeVisible();
});

test("マイテンプレートを削除しても作成済みの原稿は残る", async ({ page }) => {
  await page.goto("/?view=projects");
  await page.locator(".projects-new-button").click();

  const payload = JSON.stringify({
    formatVersion: 1,
    name: "研究室の卒論",
    engine: "typst",
    mainFile: "main.typ",
    files: {
      "main.typ": "= 消えてはいけない原稿",
      "figures/a.png": TINY_PNG_DATA_URL,
    },
  });

  await page.locator(".projects-template-import-input").setInputFiles({
    name: "lab.eliss-template.json",
    mimeType: "application/json",
    buffer: Buffer.from(payload, "utf-8"),
  });

  await page.getByRole("radio", { name: /研究室の卒論/ }).click();
  await page.locator('.projects-dialog input[name="title"]').fill("作成済みの卒論");
  await page.locator(".projects-dialog-submit").click();
  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("消えてはいけない原稿");

  await page.locator(".header-projects-link").click();
  await page.locator(".projects-new-button").click();

  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator(".projects-template-item")
    .filter({ hasText: "研究室の卒論" })
    .locator(".projects-template-menu-trigger")
    .click();
  await page.getByRole("menuitem", { name: "削除" }).click();

  await expect(page.getByRole("radio", { name: /研究室の卒論/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const projectRow = page.locator(".projects-row", { hasText: "作成済みの卒論" });
  await expect(projectRow).toBeVisible();
  await projectRow.locator(".projects-row-open").click();
  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("消えてはいけない原稿");
});
