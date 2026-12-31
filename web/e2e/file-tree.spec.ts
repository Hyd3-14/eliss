import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const STATUS = '[role="status"]';

// localStorage が空のときだけ、階層のある原稿を仕込む。仕込んだ保存は
// 再読み込みでも上書きしないため、保存データの互換もそのまま確かめられる
async function seedProject(page: Page, introSource = "#let intro = [Intro body]") {
  await page.addInitScript((intro: string) => {
    if (localStorage.getItem("eliss-web:layout") === null) {
      localStorage.setItem("eliss-web:layout", JSON.stringify({ treeOpen: true }));
    }
    if (localStorage.getItem("eliss-web:project") === null) {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({
          files: {
            "main.typ": '#import "chapters/intro.typ": intro\n= Test\n#intro',
            "chapters/intro.typ": intro,
            "chapters/methods.typ": "= Methods",
            "appendix/notes.typ": "= Notes",
          },
          active: "main.typ",
        }),
      );
    }
  }, introSource);
}

test("フォルダ階層が表示される", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await expect(page.getByRole("button", { name: "main.typ", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "chapters", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "appendix", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "chapters", exact: true }).click();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "chapters/methods.typ", exact: true }),
  ).toBeVisible();
});

test("フォルダを開閉できる", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const mainButton = page.getByRole("button", { name: "main.typ", exact: true });
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });
  await expect(introButton).toBeHidden();
  await expect(mainButton).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "chapters を開く" }).click();
  await expect(introButton).toBeVisible();
  await expect(mainButton).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "chapters を閉じる" }).click();
  await expect(introButton).toBeHidden();
  await expect(mainButton).toHaveAttribute("aria-current", "true");
});

test("選んだフォルダ配下へファイルを追加できる", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");

  await page.getByRole("button", { name: "chapters にファイルを追加" }).click();
  await expect(page.locator(".file-add-target")).toHaveText("追加先: chapters/");

  await page.getByLabel("新しいファイルのパス").fill("conclusion.typ");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  const conclusionButton = page.getByRole("button", {
    name: "chapters/conclusion.typ",
    exact: true,
  });
  await expect(conclusionButton).toHaveAttribute("aria-current", "true");

  await editor.click();
  await page.keyboard.type("#let conclusion = [Done]");

  await page.getByRole("button", { name: "main.typ", exact: true }).click();
  await expect(editor).toContainText("= Test");
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(
    '#import "chapters/intro.typ": intro\n#import "chapters/conclusion.typ": conclusion\n#intro #conclusion',
  );
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});

test("追加先のフォルダを Escape で解除するとルートに戻る", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: "chapters にファイルを追加" }).click();
  await expect(page.locator(".file-add-target")).toHaveText("追加先: chapters/");

  await page.getByLabel("新しいファイルのパス").press("Escape");
  await expect(page.locator(".file-add-target")).toBeHidden();

  await page.getByLabel("新しいファイルのパス").fill("root-note.typ");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.getByRole("button", { name: "root-note.typ", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("空になったフォルダは表示されない", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  page.on("dialog", async (dialog) => {
    await dialog.accept();
  });

  await page.getByRole("button", { name: "appendix", exact: true }).click();
  await page.getByRole("button", { name: "appendix/notes.typ を削除" }).click();
  await expect(page.getByRole("button", { name: "appendix/notes.typ", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "appendix", exact: true })).toBeHidden();
});

test("既存の保存データがそのまま階層表示で開ける", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = localStorage.getItem("eliss-web:project");
        return raw === null ? [] : Object.keys(JSON.parse(raw).files).sort();
      }),
    )
    .toEqual(["appendix/notes.typ", "chapters/intro.typ", "chapters/methods.typ", "main.typ"]);
  await page.getByRole("button", { name: "chapters", exact: true }).click();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();

  await page.reload();
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.getByRole("button", { name: "chapters", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "chapters", exact: true }).click();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "appendix", exact: true }).click();
  await expect(page.getByRole("button", { name: "appendix/notes.typ", exact: true })).toBeVisible();
});

test("階層表示でもファイルの切り替えと削除が動く", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");
  page.on("dialog", async (dialog) => {
    await dialog.accept();
  });

  await page.getByRole("button", { name: "chapters", exact: true }).click();
  const methodsButton = page.getByRole("button", {
    name: "chapters/methods.typ",
    exact: true,
  });
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });

  await methodsButton.click();
  await expect(editor).toContainText("= Methods");
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("= Methods edited");

  await introButton.click();
  await expect(editor).toContainText("Intro body");
  await methodsButton.click();
  await expect(editor).toContainText("= Methods edited");

  // 開いたまま削除し、一覧と localStorage の両方から消えることを確かめる
  await page.getByRole("button", { name: "chapters/methods.typ を削除" }).click();
  await expect(methodsButton).toBeHidden();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = localStorage.getItem("eliss-web:project");
        return raw !== null && !raw.includes("chapters/methods.typ");
      }),
    )
    .toBe(true);
});

test("診断を選ぶと対象ファイルへ切り替わる", async ({ page }) => {
  await seedProject(page, "= Intro\n#nope()");
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText(/^エラー \d+件$/);

  const diagnostic = page
    .locator(".diagnostics li")
    .filter({ hasText: /^chapters\/intro\.typ/ })
    .first();
  await expect(diagnostic).toBeVisible();
  await diagnostic.click();

  await expect(
    page.getByRole("button", { name: "chapters/intro.typ", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".cm-content")).toContainText("nope");
});

test("キーボードで名前を変え、フォルダ行から配下へ追加できる", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: "chapters", exact: true }).click();
  await page.getByRole("button", { name: "chapters/methods.typ", exact: true }).click();
  await page.getByRole("button", { name: "chapters/methods.typ", exact: true }).press("F2");
  // 名前の部分が選ばれているので、打てばフォルダと拡張子はそのまま残る
  await page.keyboard.type("method");
  await page.keyboard.press("Enter");
  const renamed = page.getByRole("button", { name: "chapters/method.typ", exact: true });
  await expect(renamed).toBeFocused();
  await expect(renamed).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".cm-content")).toContainText("= Methods");

  await renamed.press("F2");
  await page.keyboard.type("discarded");
  await page.keyboard.press("Escape");
  await expect(renamed).toBeFocused();

  await page.getByRole("button", { name: "chapters にファイルを追加" }).click();
  await page.keyboard.type("conclusion.typ");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "chapters/conclusion.typ", exact: true }),
  ).toHaveAttribute("aria-current", "true");
});

async function seedIssue139Project(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("eliss-web:layout") === null) {
      localStorage.setItem("eliss-web:layout", JSON.stringify({ treeOpen: true }));
    }
    if (localStorage.getItem("eliss-web:project") === null) {
      localStorage.setItem(
        "eliss-web:project",
        JSON.stringify({
          files: {
            "main.typ": '= Main\n#import "chapters/intro.typ": intro\n#intro',
            "sub.typ": "= Sub Document\n独立したサブ原稿です。",
            "chapters/intro.typ": "#let intro = [Intro body]",
            "chapters/method.typ": "= Method",
            "chapters/nested/detail.typ": "= Detail",
            "figures/chart.svg":
              "data:image/svg+xml;base64," +
              btoa('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'),
          },
          active: "main.typ",
        }),
      );
    }
  });
}

test("フォルダ行のラベル領域クリックで開閉できる", async ({ page }) => {
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const folderLabel = page.getByRole("button", { name: "chapters", exact: true });
  const folderRow = page.locator(".folder-row").filter({ has: folderLabel });
  const toggle = folderRow.locator(".folder-toggle");
  const toggleIcon = toggle.locator("[data-icon]");
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });

  await expect(introButton).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggleIcon).toHaveAttribute("data-icon", "chevron-right");

  // 矢印ではなくフォルダ名ラベルをクリックして開く
  await folderLabel.click();
  await expect(introButton).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggleIcon).toHaveAttribute("data-icon", "chevron-right");

  // もう一度クリックして閉じる
  await folderLabel.click();
  await expect(introButton).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggleIcon).toHaveAttribute("data-icon", "chevron-right");

  // もう一度開いて余白クリックで閉じる確認へ
  await folderLabel.click();
  await expect(introButton).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  // 行の右端の余白クリックでも閉じる
  const rowBox = await folderRow.boundingBox();
  expect(rowBox).not.toBeNull();
  await page.mouse.click(rowBox!.x + rowBox!.width - 36, rowBox!.y + rowBox!.height / 2);
  await expect(introButton).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggleIcon).toHaveAttribute("data-icon", "chevron-right");
});

test("フォルダの右クリックメニューから配下へ新規作成できる", async ({ page }) => {
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const chaptersLabel = page.getByRole("button", { name: "chapters", exact: true });
  await chaptersLabel.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "chapters の操作" });
  await expect(menu).toBeVisible();

  await menu.getByRole("menuitem", { name: "新規ファイル" }).click();
  const fileInput = page.getByLabel("chapters 配下に作成するファイル名");
  await expect(fileInput).toBeFocused();
  await fileInput.fill("summary.typ");
  await fileInput.press("Enter");
  await expect(
    page.getByRole("button", { name: "chapters/summary.typ", exact: true }),
  ).toBeVisible();

  await chaptersLabel.click({ button: "right" });
  await page.getByRole("menuitem", { name: "新規フォルダ" }).click();
  const folderInput = page.getByLabel("chapters 配下に作成するフォルダ名");
  await expect(folderInput).toBeFocused();
  await folderInput.fill("drafts");
  await folderInput.press("Enter");
  await expect(page.getByRole("button", { name: "drafts", exact: true })).toBeVisible();
});

test("右クリックメニューから改名・複製・削除ができる", async ({ page }) => {
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  page.on("dialog", async (dialog) => {
    await dialog.accept();
  });

  await page.getByRole("button", { name: "chapters", exact: true }).click();
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });
  await introButton.click();
  await expect(introButton).toHaveAttribute("aria-current", "true");

  // 名前を変更
  await introButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "名前を変更" }).click();
  await page.keyboard.type("introduction");
  await page.keyboard.press("Enter");
  const renamed = page.getByRole("button", { name: "chapters/introduction.typ", exact: true });
  await expect(renamed).toHaveAttribute("aria-current", "true");
  await expect(introButton).toBeHidden();

  // 複製
  await renamed.click({ button: "right" });
  await page.getByRole("menuitem", { name: "複製" }).click();
  const duplicated = page.getByRole("button", {
    name: "chapters/introduction-copy.typ",
    exact: true,
  });
  await expect(duplicated).toBeVisible();
  await expect(duplicated).toHaveAttribute("aria-current", "true");

  // 削除
  await duplicated.click({ button: "right" });
  await page.getByRole("menuitem", { name: "削除" }).click();
  await expect(duplicated).toBeHidden();
});

test("右クリックメニューから相対パスコピーとメインファイル指定ができる", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const subButton = page.getByRole("button", { name: "sub.typ", exact: true });
  await subButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "相対パスをコピー" }).click();
  await expect
    .poll(async () => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("sub.typ");

  await subButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "メインファイルに設定" }).click();
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const subRow = page.locator(".file-tree li").filter({ has: subButton });
  await expect(subRow.locator(".entry-mark")).toBeVisible();
});

test("メニュー外クリックまたは Escape でコンテキストメニューを閉じられる", async ({ page }) => {
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: "chapters", exact: true }).click();
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });
  const menu = page.getByRole("menu", { name: "chapters/intro.typ の操作" });

  // 右クリックで開き、メニュー外クリックで閉じて元の項目へフォーカスが戻る
  await introButton.click({ button: "right" });
  await expect(menu).toBeVisible();
  await page.mouse.click(900, 300);
  await expect(menu).toBeHidden();
  await expect(introButton).toBeFocused();

  // Shift+F10 で開き、Escape で閉じて元の項目へフォーカスが戻る
  await introButton.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(introButton).toBeFocused();
});

test("既存ファイルと同名のフォルダ作成・改名を拒否し、元のファイルを保つ", async ({ page }) => {
  await seedIssue139Project(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const chaptersLabel = page.getByRole("button", { name: "chapters", exact: true });
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });

  // 既存ファイルと同名のフォルダ作成を拒否
  await chaptersLabel.click({ button: "right" });
  await page.getByRole("menuitem", { name: "新規フォルダ" }).click();
  const folderInput = page.getByLabel("chapters 配下に作成するフォルダ名");
  await folderInput.fill("intro.typ");
  await folderInput.press("Enter");
  await expect(page.locator(".file-create [role='alert']")).toContainText("すでにあります");
  await folderInput.press("Escape");
  await expect(introButton).toBeVisible();

  // 既存ファイルと同名へのフォルダ改名を拒否
  await chaptersLabel.click({ button: "right" });
  await page.getByRole("menuitem", { name: "名前を変更" }).click();
  const renameInput = page.locator(".file-rename input");
  await renameInput.fill("main.typ");
  await renameInput.press("Enter");
  await expect(page.locator(".file-rename [role='alert']")).toContainText("すでにあります");
  await renameInput.press("Escape");
  await expect(chaptersLabel).toBeVisible();
  await expect(page.getByRole("button", { name: "main.typ", exact: true })).toBeVisible();
  await expect(introButton).toBeVisible();
});

test("ファイルツリーで Typst / LaTeX ファイルに専用モノクロアイコンが表示される", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("eliss-web:layout") === null) {
      localStorage.setItem("eliss-web:layout", JSON.stringify({ treeOpen: true }));
    }
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({
        files: {
          "main.typ": "= Main",
          "paper.tex": "\\documentclass{article}",
          "refs.bib": "@article{a, title={A}}",
          "notes.md": "# Notes",
        },
        active: "main.typ",
      }),
    );
  });
  await page.goto("/");
  await expect(page.locator(".file-tree")).toBeVisible();

  const typstIcon = page.locator('.file-name[data-path="main.typ"] svg[data-icon="typst"]');
  const texIcon = page.locator('.file-name[data-path="paper.tex"] svg[data-icon="latex"]');
  const bibIcon = page.locator('.file-name[data-path="refs.bib"] svg[data-icon="latex"]');
  const mdIcon = page.locator('.file-name[data-path="notes.md"] svg[data-icon="file"]');

  await expect(typstIcon).toBeVisible();
  await expect(texIcon).toBeVisible();
  await expect(bibIcon).toBeVisible();
  await expect(mdIcon).toBeVisible();

  for (const icon of [typstIcon, texIcon, bibIcon]) {
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    await expect(icon).toHaveAttribute("fill", "currentColor");
  }
  await expect(mdIcon).toHaveAttribute("aria-hidden", "true");
  await expect(mdIcon).toHaveAttribute("stroke", "currentColor");
});

test("ファイルツリーでは既定で内部の.reviewフォルダが隠れ、設定から表示を切り替えられる", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({
        files: {
          "main.typ": "= Main",
          ".review/threads/thr-000000000001.json": JSON.stringify({
            version: 1,
            id: "thr-000000000001",
            target: "main.typ",
            anchor: { type: "TextQuoteSelector", exact: "Main", prefix: "", suffix: "" },
            position: { start: 2, end: 6, line: 1 },
            status: "open",
            created_at: "2026-12-25T00:00:00Z",
            updated_at: "2026-12-25T00:00:00Z",
            comments: [],
          }),
        },
        active: "main.typ",
      }),
    );
  });
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await page.getByRole("button", { name: "ファイル一覧を開く" }).click();

  await expect(page.getByRole("button", { name: "main.typ", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: ".review", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.locator('[data-setting-internal-files="true"]').click();
  await page.getByRole("button", { name: "閉じる", exact: true }).click();

  await expect(page.getByRole("button", { name: ".review", exact: true })).toBeVisible();
  await page.getByRole("button", { name: ".review", exact: true }).click();
  await page.getByRole("button", { name: "threads", exact: true }).click();
  await expect(
    page.getByRole("button", { name: ".review/threads/thr-000000000001.json", exact: true }),
  ).toBeVisible();
});
