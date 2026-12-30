import { expect, test } from "@playwright/test";

test("テンプレから作る", async ({ page }) => {
  await page.goto("/?view=projects");
  await expect(page.locator(".projects-view")).toBeVisible();

  const heading = page.locator(".projects-title");
  await expect(heading).toBeVisible();
  const headingStyle = await heading.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight };
  });
  expect(headingStyle.fontFamily).toContain("Gen Interface JP Display");
  expect(headingStyle.fontSize).toBe("24px");
  expect(headingStyle.fontWeight).toBe("700");

  await page.locator(".projects-new-button").click();
  await expect(page.locator(".projects-dialog")).toBeVisible();
  await page.locator('.projects-dialog input[name="title"]').fill("卒業論文ドラフト");
  await page.locator('.projects-template-option[data-template="tex-paper"]').click();
  await page.locator(".projects-dialog-submit").click();

  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page).toHaveURL(/\?project=proj-/);
  await expect(page.locator(".cm-content")).toContainText("\\documentclass");
});

test("一覧から開く", async ({ page }) => {
  await page.goto("/?view=projects");
  await expect(page.locator(".projects-list")).toBeVisible();

  // 1件目は移行された初期プロジェクト、2件目をテンプレから追加する
  const initialRow = page.locator(".projects-row").first();
  const initialId = await initialRow.getAttribute("data-project-id");
  expect(initialId).toBeTruthy();

  await page.locator(".projects-new-button").click();
  await page.locator('.projects-dialog input[name="title"]').fill("2つ目の論文");
  await page.locator('.projects-template-option[data-template="tex-paper"]').click();
  await page.locator(".projects-dialog-submit").click();
  await expect(page.locator(".editor-pane")).toBeVisible();

  // ヘッダーのブランドボタンから一覧へ戻ると、新しい方が先頭に並ぶ
  await page.locator(".header-projects-link").click();
  await expect(page).toHaveURL(/\?view=projects/);
  await expect(page.locator(".projects-row").first().locator(".projects-row-name")).toHaveText(
    "2つ目の論文",
  );

  // 初期プロジェクト行をクリックするとエディタでその原稿が開き、再一覧では先頭になる
  await page.locator(`.projects-row[data-project-id="${initialId}"] .projects-row-open`).click();
  await expect(page.locator(".editor-pane")).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("Eliss サンプル原稿");

  await page.locator(".header-projects-link").click();
  await expect(page.locator(".projects-row").first()).toHaveAttribute(
    "data-project-id",
    initialId!,
  );
});

test("プロジェクト一覧で各プロジェクト・新規作成導線の種別アイコンが表示される", async ({
  page,
}) => {
  await page.goto("/?view=projects");
  await expect(page.locator(".projects-view")).toBeVisible();

  await page.locator(".projects-new-button").click();
  await expect(page.locator(".projects-dialog")).toBeVisible();
  const tplTypst = page.locator(
    '.projects-template-option[data-template="typst-paper"] svg[data-icon="typst"]',
  );
  const tplTex = page.locator(
    '.projects-template-option[data-template="tex-paper"] svg[data-icon="latex"]',
  );
  await expect(tplTypst).toBeVisible();
  await expect(tplTex).toBeVisible();
  await expect(tplTypst).toHaveAttribute("aria-hidden", "true");
  await expect(tplTypst).toHaveAttribute("fill", "currentColor");
  await expect(tplTex).toHaveAttribute("aria-hidden", "true");
  await expect(tplTex).toHaveAttribute("fill", "currentColor");

  await page.locator('.projects-dialog input[name="title"]').fill("LaTeX 論文");
  await page.locator('.projects-template-option[data-template="tex-paper"]').click();
  await page.locator(".projects-dialog-submit").click();
  await expect(page.locator(".editor-pane")).toBeVisible();

  await page.locator(".header-projects-link").click();
  await expect(page.locator(".projects-list")).toBeVisible();
  await expect(page.locator('.projects-row-engine svg[data-icon="latex"]')).toBeVisible();
  await expect(page.locator('.projects-row-engine svg[data-icon="typst"]')).toBeVisible();
});

test("プロジェクトを行き来しても、それぞれのコンパイル対象が選択欄に戻る", async ({ page }) => {
  const files = { "main.typ": "= Main", "chapters/one.typ": "= Chapter" };
  await page.addInitScript((files) => {
    if (localStorage.getItem("eliss-web:project") !== null) return;
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files, active: "main.typ", entry: "chapters/one.typ" }),
    );
  }, files);
  await page.goto("/?view=projects");
  const rows = page.locator(".projects-row");
  const firstId = await rows.first().getAttribute("data-project-id");
  const select = page.getByRole("combobox", { name: "コンパイル対象" });
  const back = () => page.locator(".header-projects-link").click();
  const open = (id: string) =>
    page.locator(`.projects-row[data-project-id="${id}"] .projects-row-open`).click();

  await page.locator(".projects-new-button").click();
  await page.locator('.projects-dialog input[name="title"]').fill("LaTeX の論文");
  await page.locator('.projects-template-option[data-template="tex-paper"]').click();
  await page.locator(".projects-dialog-submit").click();
  await expect(select).toHaveValue("main.tex");
  const secondId = new URL(page.url()).searchParams.get("project")!;
  await back();

  for (const [id, entry] of [
    [firstId!, "chapters/one.typ"],
    [secondId, "main.tex"],
    [firstId!, "chapters/one.typ"],
  ]) {
    await open(id!);
    await expect(select).toHaveValue(entry!);
    await back();
  }
});
