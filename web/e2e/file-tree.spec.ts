import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const STATUS = '[role="status"]';

// localStorage が空のときだけ、階層のある原稿を仕込む。仕込んだ保存は
// 再読み込みでも上書きしないため、保存データの互換もそのまま確かめられる
async function seedProject(page: Page, introSource = "#let intro = [Intro body]") {
  await page.addInitScript((intro: string) => {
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
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "chapters/methods.typ", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "appendix", exact: true })).toBeVisible();
});

test("フォルダを開閉できる", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const mainButton = page.getByRole("button", { name: "main.typ", exact: true });
  const introButton = page.getByRole("button", { name: "chapters/intro.typ", exact: true });
  await expect(introButton).toBeVisible();
  await expect(mainButton).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "chapters を閉じる" }).click();
  await expect(introButton).toBeHidden();
  await expect(mainButton).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "chapters を開く" }).click();
  await expect(introButton).toBeVisible();
  await expect(mainButton).toHaveAttribute("aria-current", "true");
});

test("選んだフォルダ配下へファイルを追加できる", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");

  const folderButton = page.getByRole("button", { name: "chapters", exact: true });
  await folderButton.click();
  await expect(folderButton).toHaveAttribute("aria-pressed", "true");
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

test("選んだフォルダをもう一度選ぶと追加先がルートに戻る", async ({ page }) => {
  await seedProject(page);
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  const folderButton = page.getByRole("button", { name: "chapters", exact: true });
  await folderButton.click();
  await expect(folderButton).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".file-add-target")).toHaveText("追加先: chapters/");

  await folderButton.click();
  await expect(folderButton).toHaveAttribute("aria-pressed", "false");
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
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();

  await page.reload();
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.getByRole("button", { name: "chapters", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "chapters/intro.typ", exact: true })).toBeVisible();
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
