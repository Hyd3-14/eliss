import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function seedProjectWithTwoComments(page: Page, layoutOverride?: Record<string, unknown>) {
  await page.addInitScript((layout) => {
    const source = `= はじめに

これはテスト用の原稿です。最初の文にコメントを付けます。二つ目の文にもコメントを付けます。
`;
    const makeThread = (id: string, commentId: string, exact: string, body: string) => {
      const start = source.indexOf(exact);
      return {
        version: 1,
        id,
        target: "main.typ",
        anchor: { type: "TextQuoteSelector", exact, prefix: "", suffix: "" },
        position: { start, end: start + exact.length, line: 3 },
        status: "open",
        created_at: "2026-12-25T00:00:00Z",
        updated_at: "2026-12-25T00:00:00Z",
        comments: [
          {
            id: commentId,
            author: "reviewer",
            body,
            created_at: "2026-12-25T00:00:00Z",
          },
        ],
      };
    };
    const files: Record<string, string> = {
      "main.typ": source,
      ".review/threads/thr-000000000001.json": JSON.stringify(
        makeThread(
          "thr-000000000001",
          "cmt-000000000001",
          "最初の文にコメントを付けます。",
          "表現を整えてください",
        ),
      ),
      ".review/threads/thr-000000000002.json": JSON.stringify(
        makeThread(
          "thr-000000000002",
          "cmt-000000000002",
          "二つ目の文にもコメントを付けます。",
          "根拠を追記してください",
        ),
      ),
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

test("ヘッダーの常時表示が4塊に収まる", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedProjectWithTwoComments(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  const groups = page.locator(".app-header > .header-group");
  await expect(groups).toHaveCount(4);

  await expect(page.locator(".app-header > .header-brand")).toContainText("Eliss");
  await expect(page.locator(".header-brand .header-tree-toggle")).toBeVisible();
  await expect(page.locator(".header-brand .entry-select")).toBeVisible();

  await expect(page.locator(".header-modes [data-purpose]")).toHaveCount(3);

  await expect(page.locator(".header-status .save-state")).toContainText("保存済み");
  await expect(page.locator(".header-status .status")).toContainText("コンパイル成功");
  await expect(page.locator(".header-status .open-comments")).toContainText("未対応 2件");

  await expect(page.locator(".header-tools .palette-open")).toBeVisible();
  await expect(page.locator(".header-tools .settings-open")).toBeVisible();
  await expect(page.locator(".header-tools .overflow-open")).toBeVisible();

  // 退避した低頻度ボタンは常時表示のヘッダーに露出しない
  await expect(page.locator(".app-header .search-open")).toHaveCount(0);
  await expect(page.locator(".app-header .preflight-open")).toHaveCount(0);
  await expect(page.locator(".app-header .theme-toggle")).toHaveCount(0);
  await expect(page.locator(".app-header .layout-option[data-mode]")).toHaveCount(0);

  // 折り返し・横はみ出しが起きないこと
  const headerMetrics = await page.locator(".app-header").evaluate((header) => {
    const hRect = header.getBoundingClientRect();
    const groups = [...header.querySelectorAll<HTMLElement>(":scope > .header-group")];
    const bottoms = groups.map((g) => g.getBoundingClientRect().bottom);
    return {
      height: hRect.height,
      overflowX: header.scrollWidth - header.clientWidth,
      maxBottom: Math.max(...bottoms),
      headerBottom: hRect.bottom,
    };
  });
  expect(headerMetrics.height).toBeLessThanOrEqual(52);
  expect(headerMetrics.overflowX).toBeLessThanOrEqual(0);
  expect(headerMetrics.maxBottom).toBeLessThanOrEqual(headerMetrics.headerBottom + 1);
});

test("退避した低頻度操作へオーバーフロー・パレット・設定から到達できる", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedProjectWithTwoComments(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  // オーバーフローメニュー（…）から表示モード・テーマ・PDF保存・検索・提出前チェック・左右入替・手動コンパイルへ到達
  await page.getByRole("button", { name: "その他の操作" }).click();
  const menu = page.getByRole("menu", { name: "その他の操作" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "エディタのみ" })).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "分割" })).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "PDFのみ" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "全ファイルを検索" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "手動コンパイル" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "提出前チェック" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "サイドバーの左右を入れ替える" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^テーマ:/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "PDFを保存" })).toHaveAttribute("href", /^blob:/);

  // Escape で閉じられる
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // コマンドパレット（Ctrl+Shift+P）から各操作へ到達できる
  await page.keyboard.press("Control+Shift+KeyP");
  const palette = page.getByRole("dialog", { name: "コマンドパレット" });
  await expect(palette).toBeVisible();
  for (const label of [
    "全ファイルを検索・置換",
    "アウトラインを表示",
    "サイドバーの左右を入れ替える",
    "PDFを保存",
    "提出前チェック",
    "手動コンパイル",
    "設定を開く",
  ]) {
    await expect(palette).toContainText(label);
  }
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // 設定モーダル（Ctrl+,）からテーマ変更へ到達できる
  await page.keyboard.press("Control+Comma");
  const settings = page.getByRole("dialog", { name: "設定" });
  await expect(settings).toBeVisible();
  await settings.locator('[data-setting-theme="navy"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "navy");
  await settings.getByRole("button", { name: "閉じる" }).click();
  await expect(settings).toBeHidden();
});

test("コメント欄を開くとファイルツリーが自動収納され PDF 幅が保たれる", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProjectWithTwoComments(page, {
    purpose: "compare",
    mode: "split",
    treeOpen: true,
    reviewOpen: false,
    treeWidth: 180,
    reviewWidth: 300,
    editorPercent: 50,
    swapped: false,
    tweaks: {},
  });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  await expect(page.locator(".sidebar-tree")).not.toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);

  // コメント欄を開くとファイルツリーが自動収納され、PDF とエディタが広い幅を保つ
  await page.getByRole("button", { name: "未対応 2件" }).click();
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);

  const pdfWidth = (await page.locator(".preview-pane").boundingBox())!.width;
  const editorWidth = (await page.locator(".editor-column").boundingBox())!.width;
  expect(pdfWidth).toBeGreaterThanOrEqual(420);
  expect(editorWidth).toBeGreaterThanOrEqual(420);

  // 添削モードへ切り替えてもツリーが収納され PDF がさらに広く保たれる
  await page.getByRole("button", { name: "添削", exact: true }).click();
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  const reviewPdfWidth = (await page.locator(".preview-pane").boundingBox())!.width;
  expect(reviewPdfWidth).toBeGreaterThanOrEqual(800);
});

test("コメント欄を閉じると元のファイルツリー状態へ復帰する", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProjectWithTwoComments(page, {
    purpose: "compare",
    mode: "split",
    treeOpen: true,
    reviewOpen: false,
    treeWidth: 180,
    reviewWidth: 300,
    editorPercent: 50,
    swapped: false,
    tweaks: {},
  });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  // ケース1: 開いていたツリーが自動収納された場合 → コメントを閉じると開いた状態へ復帰
  await page.getByRole("button", { name: "コメント欄を開く" }).click();
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await page.getByRole("button", { name: "コメント欄を閉じる" }).click();
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-tree")).not.toHaveClass(/collapsed/);

  // ケース2: 手動でツリーを閉じていた場合 → コメントを閉じても閉じたまま
  await page.getByRole("button", { name: "ファイル一覧を閉じる" }).click();
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await page.getByRole("button", { name: "コメント欄を開く" }).click();
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  await page.getByRole("button", { name: "コメント欄を閉じる" }).click();
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
});

test("Anti-Slop UI 基準を満たし3テーマ・モバイル幅でも崩れない", async ({ page }) => {
  await seedProjectWithTwoComments(page);
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");

  for (const theme of ["light", "dark", "navy"] as const) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      await page.setViewportSize(viewport);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${theme} ${viewport.width}px`).toBeLessThanOrEqual(0);
    }
  }

  // デスクトップに戻して Anti-Slop 静的検証
  await page.setViewportSize({ width: 1440, height: 900 });
  const compareBtn = page.getByRole("button", { name: "比較", exact: true });
  const writeBtn = page.getByRole("button", { name: "執筆", exact: true });
  const compareWeightBefore = await compareBtn.evaluate((el) => getComputedStyle(el).fontWeight);
  await writeBtn.click();
  const writeWeightActive = await writeBtn.evaluate((el) => getComputedStyle(el).fontWeight);
  expect(writeWeightActive).toBe(compareWeightBefore);
  await compareBtn.click();

  // 1画面の塗りつぶし Primary ボタン（アクセント塗り）が 1 つ以下に収まる
  const filledPrimaryCount = await page.evaluate(() => {
    const parseRgb = (s: string) => {
      const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
      if (!m) return null;
      return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    };
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--accent)";
    document.body.appendChild(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();

    return [...document.querySelectorAll<HTMLElement>("button, a.button")].filter((el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || el.offsetParent === null)
        return false;
      const bg = parseRgb(style.backgroundColor);
      return bg && bg.a > 0.5 && style.backgroundColor === accent;
    }).length;
  });
  expect(filledPrimaryCount).toBeLessThanOrEqual(1);

  // ヘッダーに枠線のネスト・左辺カラー線アクセントが無いこと
  const headerSlop = await page.locator(".app-header").evaluate((header) => {
    const all = [...header.querySelectorAll<HTMLElement>("*")];
    const hasBorder = (el: HTMLElement) => {
      const s = getComputedStyle(el);
      return (
        parseFloat(s.borderTopWidth) > 0 &&
        parseFloat(s.borderRightWidth) > 0 &&
        parseFloat(s.borderBottomWidth) > 0 &&
        parseFloat(s.borderLeftWidth) > 0 &&
        s.borderTopStyle !== "none"
      );
    };
    const nested = all.some(
      (el) => hasBorder(el) && el.parentElement && hasBorder(el.parentElement),
    );
    const leftAccent = all.some((el) => {
      const s = getComputedStyle(el);
      return (
        parseFloat(s.borderLeftWidth) >= 2 &&
        parseFloat(s.borderRightWidth) === 0 &&
        parseFloat(s.borderTopWidth) === 0 &&
        parseFloat(s.borderBottomWidth) === 0
      );
    });
    return { nested, leftAccent };
  });
  expect(headerSlop.nested).toBe(false);
  expect(headerSlop.leftAccent).toBe(false);
});

test("初回アクセス時に1280pxと900pxでPDFプレビューの判読幅が確保される", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  await expect(page.locator(".pdf-page canvas").first()).toBeVisible();

  // 初回は write モード（エディタ＋PDF の 2 ペイン、ツリー閉・コメント閉）
  await expect(page.locator('[data-purpose="write"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sidebar-tree")).toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).toHaveClass(/collapsed/);
  const desktopPdfWidth = (await page.locator(".preview-pane").boundingBox())!.width;
  expect(desktopPdfWidth).toBeGreaterThanOrEqual(550);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  // 900px でも PDF 判読幅が保たれ、横スクロールしない
  await page.setViewportSize({ width: 900, height: 800 });
  const narrowPdfWidth = (await page.locator(".preview-pane").boundingBox())!.width;
  expect(narrowPdfWidth).toBeGreaterThanOrEqual(400);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  // 900px・761px・1024px でコメント欄を開いてもエディタ側へ重ね表示になり、PDF とズーム操作が隠れない
  await page.getByRole("button", { name: /^未対応 \d+件$/ }).click();
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  const assertPreviewNotCovered = async (minVisibleWidth: number) => {
    const metrics = await page.evaluate(() => {
      const preview = document.querySelector(".preview-pane")!.getBoundingClientRect();
      const review = document.querySelector(".sidebar-review")!.getBoundingClientRect();
      const overlapX = Math.max(
        0,
        Math.min(preview.right, review.right) - Math.max(preview.left, review.left),
      );
      const overlapY = Math.max(
        0,
        Math.min(preview.bottom, review.bottom) - Math.max(preview.top, review.top),
      );
      const overlapWidth = overlapY > 0 ? overlapX : 0;
      const zoom = document.querySelector(".pdf-zoom")!.getBoundingClientRect();
      const zoomCenterEl = document.elementFromPoint(
        zoom.left + zoom.width / 2,
        zoom.top + zoom.height / 2,
      );
      const zoomCovered = !!zoomCenterEl?.closest(".sidebar-review");
      const toolbarButtons = [...document.querySelectorAll(".pdf-toolbar-group button")];
      const buttonCovered = toolbarButtons.some((btn) => {
        const rect = btn.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return !!hit?.closest(".sidebar-review");
      });
      return {
        visibleWidth: preview.width - overlapWidth,
        overlapWidth,
        zoomCovered,
        buttonCovered,
      };
    });
    expect(metrics.overlapWidth).toBe(0);
    expect(metrics.visibleWidth).toBeGreaterThanOrEqual(minVisibleWidth);
    expect(metrics.zoomCovered).toBe(false);
    expect(metrics.buttonCovered).toBe(false);
  };
  for (const [width, minVisible] of [
    [900, 400],
    [761, 340],
    [1024, 470],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await assertPreviewNotCovered(minVisible);
  }

  // swapped でもエディタは左のままなので、コメント欄はエディタ側に重なり PDF が隠れない
  await page.evaluate(() => {
    localStorage.setItem(
      "eliss-web:layout",
      JSON.stringify({
        purpose: "write",
        tweaks: {},
        mode: "split",
        swapped: true,
        treeOpen: false,
        reviewOpen: true,
        treeWidth: 180,
        reviewWidth: 300,
        editorPercent: 50,
      }),
    );
  });
  await page.setViewportSize({ width: 900, height: 800 });
  await page.reload();
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  await expect(page.locator(".panes")).toHaveClass(/swapped/);
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  await assertPreviewNotCovered(400);

  // 添削モードでは PDF フィット倍率が上限（110%）以下に収まる
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "添削", exact: true }).click();
  await expect(page.locator(".pdf-zoom")).toBeVisible();
  const zoomPercent = parseInt((await page.locator(".pdf-zoom").textContent()) ?? "0", 10);
  expect(zoomPercent).toBeLessThanOrEqual(110);

  // 既存の localStorage レイアウト設定を持つ利用者の配置を上書きしない
  await page.evaluate(() => {
    localStorage.setItem(
      "eliss-web:layout",
      JSON.stringify({
        purpose: "compare",
        tweaks: {},
        mode: "split",
        swapped: true,
        treeOpen: true,
        reviewOpen: true,
        treeWidth: 220,
        reviewWidth: 320,
        editorPercent: 50,
      }),
    );
  });
  await page.reload();
  await expect(page.locator('.app-header [role="status"]')).toHaveText("コンパイル成功");
  await expect(page.locator('[data-purpose="compare"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sidebar-tree")).not.toHaveClass(/collapsed/);
  await expect(page.locator(".sidebar-review")).not.toHaveClass(/collapsed/);
  await expect(page.locator(".panes")).toHaveClass(/swapped/);
});

test("どのテーマでも選択欄の候補は面と文字の色が指定されている", async ({ page }) => {
  await page.goto("/");
  const select = page.getByRole("combobox", { name: "コンパイル対象" });
  // 値は styles.css の --surface と --text。両者の比は design:check が検査する
  for (const [theme, surface, text] of [
    ["light", "rgb(254, 254, 251)", "rgb(23, 23, 18)"],
    ["dark", "rgb(35, 35, 29)", "rgb(236, 236, 226)"],
    ["navy", "rgb(19, 32, 58)", "rgb(233, 238, 248)"],
  ]) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme!);
    const option = select.locator("option").first();
    await expect(option).toHaveCSS("background-color", surface!);
    await expect(option).toHaveCSS("color", text!);
    await expect(select).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
});
