import { expect, test } from "./fixtures";

const STATUS = '[role="status"]';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("eliss-web:layout") === null) {
      localStorage.setItem("eliss-web:layout", JSON.stringify({ treeOpen: true }));
    }
  });
});

test("サブディレクトリのファイルを相対 import して、コンパイルが通る", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");

  // まだ無いファイルを import すると失敗する
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type('#import "chapters/one.typ": title\n#title');
  await expect(page.locator(STATUS)).toHaveText(/^エラー \d+件$/);

  // ファイルを足して定義を書くと、同じ main.typ のまま成功に変わる
  await page.getByLabel("新しいファイルのパス").fill("chapters/one.typ");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.getByRole("button", { name: "chapters/one.typ", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await editor.click();
  await page.keyboard.type("#let title = [Chapter One]");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(page.locator(".pdf-page")).toContainText("Chapter One");
  await expect(page.locator(".diagnostics li")).toHaveCount(0);
});

test("ファイルを切り替えても内容が保持され、再読み込み後も残る", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const editor = page.locator(".cm-content");

  await page.getByLabel("新しいファイルのパス").fill("chapter.typ");
  await page.getByRole("button", { name: "追加" }).click();
  await editor.click();
  await page.keyboard.type("= Second file");

  const mainButton = page.getByRole("button", { name: "main.typ", exact: true });
  const chapterButton = page.getByRole("button", { name: "chapter.typ", exact: true });
  await mainButton.click();
  await expect(editor).toContainText("Eliss の Web エディタで編集するサンプル原稿");
  await chapterButton.click();
  await expect(editor).toHaveText("= Second file");

  // 保存は debounce されるため、保存されたことを確かめてから読み込み直す
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("eliss-web:project")))
    .toContain('"active":"chapter.typ"');
  await page.reload();
  await expect(chapterButton).toHaveAttribute("aria-current", "true");
  await expect(editor).toHaveText("= Second file");
});

test("v0 の単一ファイルの保存を main.typ へ移し、元の保存を残す", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("eliss-web:project") === null) {
      localStorage.setItem("eliss-web:main.typ", "= Migrated draft\n\nold body");
    }
  });
  await page.goto("/");
  const editor = page.locator(".cm-content");
  await expect(editor).toContainText("Migrated draft");
  await expect(page.getByRole("button", { name: "main.typ", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("eliss-web:project")))
    .toContain("Migrated draft");
  expect(await page.evaluate(() => localStorage.getItem("eliss-web:main.typ"))).toContain(
    "Migrated draft",
  );
});

test("単体の章ファイルを対象にしてプレビューでき、再読み込み後も残る（#98）", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const preview = page.locator(".pdf-page");

  await page.getByLabel("新しいファイルのパス").fill("chapters/one.typ");
  await page.getByRole("button", { name: "追加" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("= Chapter One");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(preview).toContainText("はじめに");

  await page.getByRole("button", { name: "chapters/one.typ をコンパイル対象にする" }).click();
  await expect(preview).toContainText("Chapter One");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  const select = page.getByRole("combobox", { name: "コンパイル対象" });
  await expect(select).toHaveValue("chapters/one.typ");
  await page.getByRole("button", { name: "その他の操作" }).click();
  await expect(page.getByRole("menuitem", { name: "PDFを保存" })).toHaveAttribute(
    "download",
    "one.pdf",
  );

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("eliss-web:project")))
    .toContain('"entry":"chapters/one.typ"');
  await page.reload();
  await expect(select).toHaveValue("chapters/one.typ");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
});

test("単体プレビューは相対 import と診断がそのファイル基準で、全体へ戻しても内容が残る（#37）", async ({
  page,
}) => {
  const files = {
    "main.typ": "= Whole paper",
    "shared/defs.typ": "#let title = [Imported Title]",
    "chapters/one.typ": '#import "../shared/defs.typ": title\n= #title',
  };
  await page.addInitScript((files) => {
    localStorage.setItem("eliss-web:project", JSON.stringify({ files, active: "main.typ" }));
  }, files);
  await page.goto("/");
  const preview = page.locator(".pdf-page");
  const editor = page.locator(".cm-content");
  await expect(preview).toContainText("Whole paper");

  await page.getByRole("button", { name: "chapters/one.typ をコンパイル対象にする" }).click();
  await expect(preview).toContainText("Imported Title");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");

  await page.getByRole("button", { name: "chapters/one.typ", exact: true }).click();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n#undefined-name");
  await expect(page.locator(".diagnostics li.severity-error")).toContainText(
    /chapters\/one\.typ 3行/,
  );
  await expect(page.locator(".cm-lint-marker-error")).toBeVisible();

  await page.getByRole("combobox", { name: "コンパイル対象" }).selectOption("main.typ");
  await expect(preview).toContainText("Whole paper");
  await expect(page.locator(STATUS)).toHaveText("コンパイル成功");
  await expect(editor).toContainText("#undefined-name");
  await page.getByRole("button", { name: "main.typ", exact: true }).click();
  await expect(editor).toHaveText("= Whole paper");
});

test("ファイルを開いてもコンパイル対象は変わらない", async ({ page }) => {
  const files = { "main.typ": "= Whole paper", "main.tex": "unused", "notes.tex": "unused" };
  await page.addInitScript((files) => {
    localStorage.setItem("eliss-web:project", JSON.stringify({ files, active: "main.typ" }));
  }, files);
  await page.goto("/");
  const preview = page.locator(".pdf-page");
  await expect(preview).toContainText("Whole paper");

  for (const path of ["main.tex", "notes.tex"]) {
    await page.getByRole("button", { name: path, exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("eliss-web:project")))
      .toContain(`"active":"${path}"`);
    await expect(page.getByRole("combobox", { name: "コンパイル対象" })).toHaveValue("main.typ");
    await expect(page.locator(".engine-badge")).toHaveText("Typst");
    await expect(preview).toContainText("Whole paper");
  }
});
