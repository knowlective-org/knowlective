import { expect, test, type Page } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, trashOpenPage } from "./helpers";
import { withPrisma } from "./db";

test.use({ storageState: authFile("editor") });

// A page with a child page table holding one child page.
async function tableWithPage(page: Page, label: string): Promise<string> {
  const { id } = await createPage(page, label);
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/table");
  await page.getByRole("option", { name: /子ページテーブル/ }).click();
  await page.getByTestId("ChildTableBlock.newPageButton").click();
  await page.getByTestId("ChildTableBlock.newPageInput").fill("子ページ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(1);
  await page.keyboard.press("Escape");
  return id;
}

async function addView(page: Page, layout: string) {
  await page.getByTestId("ViewTabs.addButton").click();
  await page.locator(`[data-ui="ViewTabs.addLayoutButton"][data-id="${layout}"]`).click();
}

const dateColumns = (pageId: string) =>
  withPrisma((prisma) =>
    prisma.pagePropertyDef.findMany({ where: { pageId, type: { in: ["DATE", "DATETIME"] } }, select: { type: true }, orderBy: { position: "asc" } }),
  );

test.describe("Child page table views", () => {
  test("views show the same pages in other layouts, each kept with the block", async ({ page }) => {
    const pageId = await tableWithPage(page, "E2E ビュー");
    const tabs = page.getByTestId("ViewTabs.tabButton");
    await expect(tabs).toHaveCount(1);

    await addView(page, "board");
    await expect(tabs).toHaveCount(2);
    await expect(page.getByTestId("ChildBoardBlock")).toBeVisible();
    await expect(page.getByTestId("ChildTableBlock")).toHaveCount(0);

    await addView(page, "gallery");
    await expect(page.getByTestId("ChildGalleryView.itemRow")).toHaveCount(1);
    await expect(page.getByTestId("ChildGalleryView.itemRow")).toContainText("子ページ");

    // Renamed, and kept in the document.
    await page.getByTestId("ViewTabs.settingsButton").click();
    await page.getByTestId("ViewTabs.renameButton").click();
    await page.getByTestId("AppDialog.textInput").fill("カード");
    await page.getByTestId("AppDialog.confirmButton").click();
    await expect(tabs.nth(2)).toHaveText("カード");

    // The view shown is this browser's, after a reload too.
    await page.reload();
    await expect(page.getByTestId("ChildGalleryView")).toBeVisible();
    await tabs.first().click();
    await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(1);

    // A view other than the first can be deleted.
    await tabs.nth(1).click();
    await page.getByTestId("ViewTabs.settingsButton").click();
    await page.getByTestId("ViewTabs.deleteButton").click();
    await page.getByTestId("AppDialog.confirmButton").click();
    await expect(tabs).toHaveCount(2);
    expect(await dateColumns(pageId)).toEqual([]);
    await trashOpenPage(page);
  });

  test("a timeline asks whether its start and end hold times, and makes them", async ({ page }) => {
    const pageId = await tableWithPage(page, "E2E タイムライン");
    await addView(page, "timeline");
    await expect(page.getByTestId("AppDialog.message")).toContainText("時刻まで必要ですか");
    await page.locator('[data-ui="AppDialog.choiceButton"][data-id="DATETIME"]').click();
    await expect(page.getByTestId("ChildCalendarBlock.gantt")).toBeVisible();
    await expect.poll(() => dateColumns(pageId)).toEqual([{ type: "DATETIME" }, { type: "DATETIME" }]);

    // The table has them as date-and-time fields.
    await page.getByTestId("ViewTabs.tabButton").first().click();
    await expect(page.getByTestId("Cell.dateTimeInput")).toHaveCount(2);

    // A calendar added next uses them: nothing more is asked or made.
    await addView(page, "calendar");
    await expect(page.getByTestId("ChildCalendarBlock.calendar")).toBeVisible();
    await expect(page.getByTestId("AppDialog")).toHaveCount(0);
    expect(await dateColumns(pageId)).toHaveLength(2);
    await trashOpenPage(page);
  });

  test("a calendar by the day makes date columns; cancelling adds no view", async ({ page }) => {
    const pageId = await tableWithPage(page, "E2E カレンダー");
    await addView(page, "calendar");
    await page.getByTestId("AppDialog.cancelButton").click();
    await expect(page.getByTestId("ViewTabs.tabButton")).toHaveCount(1);
    expect(await dateColumns(pageId)).toEqual([]);

    await addView(page, "calendar");
    await page.locator('[data-ui="AppDialog.choiceButton"][data-id="DATE"]').click();
    await expect(page.getByTestId("ChildCalendarBlock.calendar")).toBeVisible();
    await expect.poll(() => dateColumns(pageId)).toEqual([{ type: "DATE" }, { type: "DATE" }]);
    await trashOpenPage(page);
  });
});
