import { expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, openPage, trashOpenPage, typeInBody } from "./helpers";

// The table of contents block: the page's headings, following them as they
// change, each scrolling to its heading.
test.use({ storageState: authFile("editor") });

test("a table of contents lists the headings, follows them, and jumps to them", async ({ page }) => {
  await createPage(page, "E2E 目次");
  await typeInBody(page, "/目次");
  await page.getByRole("option", { name: /目次/ }).first().click();
  const toc = page.getByTestId("TocBlock");
  await expect(toc.getByTestId("TocBlock.empty")).toBeVisible();

  // Headings below it, with a long body between them.
  await page.keyboard.press("Control+End");
  await page.keyboard.type("## はじめに");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 40; i++) {
    await page.keyboard.type(`本文 ${i}`);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("### 詳しく");
  await page.keyboard.press("Enter");
  const links = toc.getByTestId("TocBlock.headingLink");
  await expect(links).toHaveText(["はじめに", "詳しく"]);
  await expect(links.nth(1)).toHaveAttribute("data-level", "3");

  // A heading's text changed: so is the list.
  await editorBody(page).locator("h2", { hasText: "はじめに" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("と背景");
  await expect(links.first()).toHaveText("はじめにと背景");

  // A click scrolls to the heading (the address stays the page's).
  const target = editorBody(page).locator("h3", { hasText: "詳しく" });
  await toc.scrollIntoViewIfNeeded();
  await expect(target).not.toBeInViewport();
  const url = page.url();
  await links.nth(1).click();
  await expect(target).toBeInViewport();
  expect(page.url()).toBe(url);
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);
  await trashOpenPage(page);
});

test("a document page shows its headings on the right on a wide screen, not when printed", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await createPage(page, "E2E 右の目次");
  const toc = page.getByTestId("PageToc");
  // No heading: no table of contents.
  await typeInBody(page, "本文");
  await expect(toc).toHaveCount(0);

  await page.keyboard.press("Enter");
  await page.keyboard.type("## 最初");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 40; i++) {
    await page.keyboard.type(`本文 ${i}`);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("### 次");
  await page.keyboard.press("Enter");
  const links = toc.getByTestId("PageToc.headingLink");
  await expect(links).toHaveText(["最初", "次"]);
  await expect(toc).toBeVisible();

  // A click scrolls to the heading, and marks it as the one being read.
  await page.mouse.wheel(0, -10000);
  const target = editorBody(page).locator("h3", { hasText: "次" });
  await expect(target).not.toBeInViewport();
  await links.nth(1).click();
  await expect(target).toBeInViewport();
  await expect(links.nth(1)).toHaveAttribute("aria-current", "location");

  // Minimized to an icon, remembered after a reload, and shown again.
  await toc.getByTestId("PageToc.collapseButton").click();
  await expect(links).toHaveCount(0);
  const expand = toc.getByTestId("PageToc.expandButton");
  await expect(expand).toBeVisible();
  await page.reload();
  await expect(editorBody(page)).toContainText("本文 0");
  await expect(expand).toBeVisible();
  await expand.click();
  await expect(links).toHaveText(["最初", "次"]);

  // Narrow screens and print: not shown.
  await page.emulateMedia({ media: "print" });
  await expect(toc).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(toc).toBeHidden();
  await page.setViewportSize({ width: 1400, height: 900 });
  await trashOpenPage(page);
});

test("a page that already has headings shows them when opened, to those who can only view it too", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const { id } = await createPage(page, "E2E 開いたときの目次");
  await typeInBody(page, "## 最初");
  await page.keyboard.press("Enter");
  await page.keyboard.type("本文");
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);

  // Opened again, with nothing typed since.
  await page.reload();
  await expect(editorBody(page)).toContainText("本文");
  await expect(page.getByTestId("PageToc.headingLink")).toHaveText(["最初"]);
  await expect(page.getByTestId("PageToc")).toBeVisible();

  const viewerContext = await browser.newContext({ storageState: authFile("viewer"), viewport: { width: 1400, height: 900 } });
  try {
    const viewer = await viewerContext.newPage();
    await openPage(viewer, id);
    await expect(editorBody(viewer)).toContainText("本文");
    await expect(viewer.getByTestId("PageToc.headingLink")).toHaveText(["最初"]);
  } finally {
    await viewerContext.close();
  }
  await trashOpenPage(page);
});

test("the heading being read follows the scroll past a heading in a toggle, open or closed", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await createPage(page, "E2E 右の目次とトグル");
  await typeInBody(page, "## 最初");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 30; i++) {
    await page.keyboard.type(`前 ${i}`);
    await page.keyboard.press("Enter");
  }
  // A toggle with a heading in it, added with the toggle's own button.
  await page.keyboard.type("/折りたたみリスト");
  await page.getByRole("option").first().click();
  await page.keyboard.type("トグル");
  await page.locator(".bn-toggle-button").click();
  await page.locator(".bn-toggle-add-block-button").click();
  await page.keyboard.type("### 中の見出し");
  // Out of the toggle: the next block, one level up.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  for (let i = 0; i < 60; i++) {
    await page.keyboard.type(`後 ${i}`);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("## 最後");
  const links = page.getByTestId("PageToc").getByTestId("PageToc.headingLink");
  await expect(links).toHaveText(["最初", "中の見出し", "最後"]);
  const current = page.getByTestId("PageToc").locator('[aria-current="location"]');

  const scrollTo = async (text: string) => {
    await editorBody(page).getByText(text, { exact: true }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.mouse.wheel(0, 1);
  };
  // Open: each heading in turn.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.wheel(0, 1);
  await expect(current).toHaveText("最初");
  await scrollTo("中の見出し");
  await expect(current).toHaveText("中の見出し");
  await scrollTo("後 5");
  await expect(current).toHaveText("中の見出し");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.wheel(0, 1);
  await expect(current).toHaveText("最初");

  // Closed: the heading inside isn't on the page; the one above it is read.
  await page.locator(".bn-toggle-button").click();
  await expect(editorBody(page).getByText("中の見出し", { exact: true })).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.wheel(0, 1);
  await expect(current).toHaveText("最初");
  await scrollTo("後 5");
  await expect(current).toHaveText("最初");
  await trashOpenPage(page);
});

test("a titled extended table is listed in the table of contents", async ({ page }) => {
  await createPage(page, "E2E 目次と表のタイトル");
  await typeInBody(page, "/目次");
  await page.getByRole("option", { name: /目次/ }).first().click();
  const toc = page.getByTestId("TocBlock");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("## 表の前");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  const grid = page.getByTestId("GridTable");
  await expect(grid).toBeVisible();

  // An untitled table is not a heading; once named, it is one level below
  // the heading above it.
  const links = toc.getByTestId("TocBlock.headingLink");
  await expect(links).toHaveText(["表の前"]);
  const title = grid.getByTestId("GridTable.titleInput");
  await title.fill("価格表");
  await title.press("Tab");
  await expect(links).toHaveText(["表の前", "価格表"]);
  await expect(links.nth(1)).toHaveAttribute("data-level", "3");
  await trashOpenPage(page);
});
