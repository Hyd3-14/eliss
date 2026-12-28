import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function seedProjectWithComment(page: Page, layoutOverride?: Record<string, unknown>) {
  await page.addInitScript((layout) => {
    const source = `= はじめに

これはテスト用の原稿です。最初の文にコメントを付けます。
`;
    const exact = "最初の文にコメントを付けます。";
    const start = source.indexOf(exact);
    const thread = {
      version: 1,
      id: "thr-000000000001",
      target: "main.typ",
      anchor: { type: "TextQuoteSelector", exact, prefix: "", suffix: "" },
      position: { start, end: start + exact.length, line: 3 },
      status: "open",
      created_at: "2026-12-25T00:00:00Z",
      updated_at: "2026-12-25T00:00:00Z",
      comments: [
        {
          id: "cmt-000000000001",
          author: "reviewer",
          body: "表現を整えてください",
          created_at: "2026-12-25T00:00:00Z",
        },
      ],
    };
    const files: Record<string, string> = {
      "main.typ": source,
      "chapters/intro.typ": "= 序論\n\n本文。\n",
      ".review/threads/thr-000000000001.json": JSON.stringify(thread),
    };
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({ files, active: "main.typ", entry: "main.typ" }),
    );
    if (layout) {
      localStorage.setItem("eliss-web:layout", JSON.stringify(layout));
    }
  }, layoutOverride);
}

test("レビュー一覧カードの引用や本文をクリックしてもスレッドを選択できる", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProjectWithComment(page, {
    purpose: "review",
    mode: "split",
    treeOpen: false,
    reviewOpen: true,
    treeWidth: 180,
    reviewWidth: 300,
    editorPercent: 50,
    swapped: false,
    tweaks: {},
  });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  const card = page.locator('[data-thread-id="thr-000000000001"]');
  await expect(card).toBeVisible();
  await expect(card).not.toHaveClass(/selected/);

  // 引用テキスト領域をクリックして選択できる
  await card.locator(".review-quote-text").click();
  await expect(card).toHaveClass(/selected/);
  await expect(card.locator(".review-reply")).toBeVisible();

  // 別プロジェクトへ切り替えずリロードし、本文クリックでも選択できることを確認
  await page.reload();
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  const reloadedCard = page.locator('[data-thread-id="thr-000000000001"]');
  await expect(reloadedCard).not.toHaveClass(/selected/);
  await reloadedCard.locator(".review-body").click();
  await expect(reloadedCard).toHaveClass(/selected/);
  await expect(reloadedCard.locator(".review-reply")).toBeVisible();
});

test("コンパイルエラー時に直前の成功PDFまたは案内が表示される", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  await expect(page.locator(".pdf-page canvas").first()).toBeVisible();

  // 構文エラーを 2 件以上含む原稿へ書き換える
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Control+KeyA");
  await page.keyboard.type("#let a = (\n#unknown1()\n#unknown2()\n");

  await expect(page.locator('.app-header [role="status"]')).toContainText("エラー");
  // 直前の成功 PDF が薄く保持され、控えめなエラー案内が出る
  await expect(page.locator(".preview-pane")).toHaveClass(/has-compile-error/);
  await expect(page.locator(".pdf-page canvas").first()).toBeVisible();
  const pdfOpacity = await page
    .locator(".pdf-viewer")
    .evaluate((el) => parseFloat(getComputedStyle(el).opacity));
  expect(pdfOpacity).toBeLessThan(1);
  await expect(page.locator(".preview-stale-note")).toContainText("下の診断を確認");

  // 診断パネルは 1 件目のみ表示され、複数件ある場合は折り畳みボタンで展開できる
  const diagItems = page.locator(".diagnostics li");
  const initialCount = await diagItems.count();
  expect(initialCount).toBe(1);
  const toggle = page.locator(".diagnostics-toggle");
  if ((await toggle.count()) > 0) {
    await toggle.click();
    expect(await diagItems.count()).toBeGreaterThan(1);
    await toggle.click();
    expect(await diagItems.count()).toBe(1);
  }
});

test("提出前チェックの確認中状態はNG件数に数えられない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem(
      "eliss-web:project",
      JSON.stringify({
        files: { "main.typ": "= 題\n\n本文。\n" },
        active: "main.typ",
        entry: "main.typ",
      }),
    );
  });
  await page.goto("/");
  // コンパイル完了前または PDF 検査中の状態で提出前チェックを開く
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: "提出前チェック" }).click();

  const dialog = page.getByRole("dialog", { name: "提出前チェック" });
  await expect(dialog).toBeVisible();

  // pending 項目は赤い NG に計上されない
  const pendingItems = dialog.locator('.preflight-list li[data-pending="true"]');
  const summaryText = (await dialog.locator(".preflight-summary").textContent()) ?? "";
  if ((await pendingItems.count()) > 0) {
    expect(summaryText).not.toContain("NG");
    expect(summaryText).toContain("確認中");
  }
  // PDF 検査完了後は「すべて OK」になる（プレビュータブ未表示でも inspectPdf が完了する）
  await expect(dialog.locator(".preflight-summary")).toHaveText("すべて OK", { timeout: 15_000 });
});

test("設定モーダル選択肢とモバイル下部タブの選択切替で幅シフトが0px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProjectWithComment(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  await page.keyboard.press("Control+Comma");
  const settings = page.getByRole("dialog", { name: "設定" });
  await expect(settings).toBeVisible();

  const lightBtn = settings.locator('[data-setting-theme="light"]');
  const darkBtn = settings.locator('[data-setting-theme="dark"]');
  const lightWidthBefore = (await lightBtn.boundingBox())!.width;
  const darkWidthBefore = (await darkBtn.boundingBox())!.width;
  await darkBtn.click();
  const lightWidthAfter = (await lightBtn.boundingBox())!.width;
  const darkWidthAfter = (await darkBtn.boundingBox())!.width;
  expect(Math.abs(darkWidthAfter - darkWidthBefore)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(lightWidthAfter - lightWidthBefore)).toBeLessThanOrEqual(0.5);
  await lightBtn.click();
  await settings.getByRole("button", { name: "閉じる" }).click();

  // モバイル下部タブの選択切替で幅シフトが 0px
  await page.setViewportSize({ width: 390, height: 844 });
  const editTab = page.locator(".tab-button").filter({ hasText: "編集" });
  const previewTab = page.locator(".tab-button").filter({ hasText: "プレビュー" });
  const editW1 = (await editTab.boundingBox())!.width;
  const previewW1 = (await previewTab.boundingBox())!.width;
  await previewTab.click();
  const editW2 = (await editTab.boundingBox())!.width;
  const previewW2 = (await previewTab.boundingBox())!.width;
  expect(Math.abs(editW2 - editW1)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(previewW2 - previewW1)).toBeLessThanOrEqual(0.5);
});

test("Desktopの主要ボタン・ツリー操作・レビュー行の当たり判定が24x24px以上", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProjectWithComment(page, {
    purpose: "compare",
    mode: "split",
    treeOpen: true,
    reviewOpen: true,
    treeWidth: 200,
    reviewWidth: 300,
    editorPercent: 50,
    swapped: false,
    tweaks: {},
  });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  const smallTargets = await page.evaluate(() => {
    const selectors = [
      ".app-header .icon-button",
      ".file-tree .folder-toggle",
      ".outline-item",
      ".review-item-head",
    ];
    const fails: string[] = [];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.width < 24 || rect.height < 24) {
          fails.push(
            `${sel} (${el.getAttribute("aria-label") ?? el.textContent?.trim()}): ${rect.width.toFixed(1)}x${rect.height.toFixed(1)}`,
          );
        }
      }
    }
    return fails;
  });
  expect(smallTargets).toEqual([]);
});

test("狭幅761〜900pxではヘッダーが1段に収まり、選択中の目的別モードだけラベルが表示される", async ({
  page,
}) => {
  await seedProjectWithComment(page);
  for (const locale of ["ja", "en"] as const) {
    await page.addInitScript((loc) => {
      localStorage.setItem("eliss-web:locale", loc);
    }, locale);
    for (const width of [761, 800, 900]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.locator('.app-header [role="status"]')).toHaveText(
        locale === "ja" ? "コンパイル成功" : "Compiled",
      );

      const metrics = await page.locator(".app-header").evaluate((header) => {
        const hRect = header.getBoundingClientRect();
        return {
          height: hRect.height,
          overflowX: header.scrollWidth - header.clientWidth,
        };
      });
      expect(metrics.height, `${locale} width=${width}`).toBeLessThanOrEqual(52);
      expect(metrics.overflowX, `${locale} width=${width}`).toBeLessThanOrEqual(0);

      const visibleLabels = await page
        .locator(".header-modes [data-purpose]")
        .evaluateAll((buttons) =>
          buttons.map((b) => {
            const label = b.querySelector(".purpose-name");
            return {
              purpose: b.getAttribute("data-purpose"),
              pressed: b.getAttribute("aria-pressed"),
              labelVisible: label ? getComputedStyle(label).display !== "none" : false,
            };
          }),
        );
      const pressedVisible = visibleLabels.filter((x) => x.pressed === "true");
      const unpressedVisible = visibleLabels.filter((x) => x.pressed === "false" && x.labelVisible);
      expect(pressedVisible, `${locale} width=${width}`).toHaveLength(1);
      expect(pressedVisible[0].labelVisible, `${locale} width=${width}`).toBe(true);
      expect(unpressedVisible, `${locale} width=${width}`).toHaveLength(0);
    }
  }
});
