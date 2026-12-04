import { type Page, expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { withPrisma } from "./db";
import { clickInEditor, createPage, editorBody, openPage, trashOpenPage } from "./helpers";

// An extended table's filters: one's own (kept on the account), and the one
// set for everyone (components/editor/grid-filter.ts, grid-filter-view.ts).
test.use({ storageState: authFile("editor") });

const ROWS = [
  ["品目", "数量", "状態"],
  ["りんご", "3", "済"],
  ["みかん", "12", "未"],
  ["青りんご", "20", "未"],
  ["ぶどう", "5", "済"],
];

const cells = (page: Page) => page.getByTestId("GridTable.cell");
const cellText = (page: Page, i: number) => cells(page).nth(i).locator(".bn-inline-content").first();
// The body rows shown, by their first cell.
const shown = (page: Page) =>
  page.locator('[data-ui="GridTable"] .kn-grid-row:visible').evaluateAll((rows) =>
    rows.slice(1).map((row) => row.querySelector(".kn-grid-cell-content")!.textContent),
  );

// A 4-row table (and its headings), filled by a paste.
async function insertFilledTable(page: Page) {
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  await expect(page.getByTestId("GridTable")).toBeVisible();
  await clickInEditor(cellText(page, 0));
  await paste(page, ROWS);
  await expect(cells(page)).toHaveCount(15);
}

async function paste(page: Page, rows: string[][]) {
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const at = getSelection()!.anchorNode!;
    (at instanceof Element ? at : at.parentElement!).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, rows.map((r) => r.join("\t")).join("\n"));
}

async function setType(page: Page, col: number, label: string) {
  await cells(page).nth(col).hover();
  await cells(page).nth(col).getByTestId("GridTable.columnButton").click();
  await page.getByTestId("GridTable.columnTypeItem").click();
  await page.getByTestId("GridTable.columnTypeOption").filter({ hasText: label }).click();
}

const openFilter = (page: Page) => page.getByTestId("GridTable.filterMenu").click();
const closeFilter = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("GridTable.filterPanel")).toHaveCount(0);
};
const saved = async (page: Page) => {
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);
};

test("one's own filter, kept on the account; then everyone's", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { id } = await createPage(page, "E2E 拡張テーブルのフィルター");
  await insertFilledTable(page);
  await setType(page, 1, "数値");
  await setType(page, 2, "選択肢（1つ）");
  await page.getByTestId("GridTable.menuButton").click();
  await page.getByTestId("GridTable.summaryRowItem").click();
  await page.locator('[data-ui="GridTable.summaryCell"][data-col="1"]').click();
  await page.getByTestId("GridTable.summaryFunctionSelect").selectOption("sum");
  await page.getByTestId("GridTable.summaryApplyButton").click();
  await expect(page.getByTestId("GridTable.summaryValue").nth(1)).toHaveText("40");

  // Words, a range of numbers and options, together; the summary is of the
  // rows shown.
  await openFilter(page);
  await page.getByTestId("GridTable.filterTextInput").fill("りんご");
  await expect.poll(() => shown(page)).toEqual(["りんご", "青りんご"]);
  await expect(page.getByTestId("GridTable.viewStatus")).toContainText("あなただけの表示（アカウントに保存） · 4 件中 2 件");
  await expect(page.getByTestId("GridTable.summaryValue").nth(1)).toHaveText("23");
  await page.getByTestId("GridTable.filterMinInput").fill("10");
  await expect.poll(() => shown(page)).toEqual(["青りんご"]);
  await expect(page.getByTestId("GridTable.filterMenu")).toHaveText("フィルター（2）");
  await page.getByTestId("GridTable.filterMinInput").fill("");
  await page.locator('[data-ui="GridTable.filterChoiceCheckbox"][data-id="済"]').check();
  await expect.poll(() => shown(page)).toEqual(["りんご"]);
  await page.getByTestId("GridTable.filterClearButton").click();
  await expect.poll(() => shown(page)).toHaveLength(4);
  await page.locator('[data-ui="GridTable.filterChoiceCheckbox"][data-id="未"]').check();
  await expect.poll(() => shown(page)).toEqual(["みかん", "青りんご"]);
  await closeFilter(page);

  // It goes with its column (moved to the left), and comes back after a
  // reload; it's nobody else's.
  await cells(page).nth(2).hover();
  await cells(page).nth(2).getByTestId("GridTable.columnButton").click();
  await page.getByTestId("GridTable.moveColumnLeftItem").click();
  await expect(cellText(page, 1)).toHaveText("状態");
  await expect.poll(() => shown(page)).toEqual(["みかん", "青りんご"]);
  await saved(page);
  await page.reload();
  await expect.poll(() => shown(page)).toEqual(["みかん", "青りんご"]);
  // Encrypted on the account.
  const tableId = (await page.getByTestId("GridTable").getAttribute("data-id"))!;
  const pref = await withPrisma((prisma) => prisma.tableViewPref.findFirstOrThrow({ where: { pageId: id, blockId: tableId } }));
  expect(Buffer.from(pref.viewEnc).includes("options")).toBe(false);

  const viewerContext = await browser.newContext({ storageState: authFile("viewer") });
  try {
    const viewer = await viewerContext.newPage();
    await openPage(viewer, id);
    await expect.poll(() => shown(viewer)).toHaveLength(4);

    // Made everyone's: the viewer, with the page open, gets it.
    await page.getByTestId("GridTable.setDefaultFilterButton").click();
    await expect(page.getByTestId("GridTable.viewStatus")).toHaveText("全員の既定のフィルター · 4 件中 2 件");
    await expect.poll(() => shown(viewer)).toEqual(["みかん", "青りんご"]);

    // The viewer shows every row instead, for themselves (they can't change
    // everyone's), also after a reload.
    await openFilter(viewer);
    await expect(viewer.getByTestId("GridTable.resetViewButton")).toHaveCount(0);
    await viewer.getByTestId("GridTable.filterClearButton").click();
    await expect.poll(() => shown(viewer)).toHaveLength(4);
    await expect(viewer.getByTestId("GridTable.setDefaultFilterButton")).toHaveCount(0);
    await saved(viewer);
    await viewer.reload();
    await expect(viewer.getByTestId("GridTable.filterMenu")).toHaveText("フィルター");
    await expect.poll(() => shown(viewer)).toHaveLength(4);
    await viewer.getByTestId("GridTable.resetViewButton").click();
    await expect.poll(() => shown(viewer)).toEqual(["みかん", "青りんご"]);
    await expect.poll(() => shown(page)).toEqual(["みかん", "青りんご"]);
    await saved(viewer);

    // An option renamed: everyone's filter follows it.
    await cells(page).nth(1).hover();
    await cells(page).nth(1).getByTestId("GridTable.columnButton").click();
    await page.getByTestId("GridTable.renameOptionItem").click();
    await page.getByTestId("AppDialog.choiceButton").filter({ hasText: "未" }).click();
    await page.getByTestId("AppDialog.textInput").fill("これから");
    await page.getByTestId("AppDialog.confirmButton").click();
    await expect(page.getByTestId("GridTable.selectButton").filter({ hasText: "これから" })).toHaveCount(2);
    await expect.poll(() => shown(viewer)).toEqual(["みかん", "青りんご"]);
  } finally {
    await viewerContext.close();
  }

  // Everyone's filter taken off: an editor clears it, and makes that the default.
  await openFilter(page);
  await page.getByTestId("GridTable.filterClearButton").click();
  await closeFilter(page);
  await page.getByTestId("GridTable.setDefaultFilterButton").click();
  await expect(page.getByTestId("GridTable.viewStatus")).toBeHidden();
  await expect.poll(() => shown(page)).toHaveLength(4);
  await saved(page);
  expect(await withPrisma((prisma) => prisma.tableViewPref.count({ where: { pageId: id, blockId: tableId } }))).toBe(0);
  await trashOpenPage(page);
});

test("while filtered: rows being written stay, hidden ones are passed over and kept", async ({ page }) => {
  test.setTimeout(90_000);
  await createPage(page, "E2E 拡張テーブルのフィルター中の編集");
  await insertFilledTable(page);
  await openFilter(page);
  await page.getByTestId("GridTable.filterTextInput").first().fill("りんご");
  await expect.poll(() => shown(page)).toEqual(["りんご", "青りんご"]);
  await closeFilter(page);

  // ↓ and Tab go to the next row shown (cells: 3-5 りんご, 6-8 みかん, 9-11 青りんご).
  await clickInEditor(cellText(page, 3));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.type("！");
  await expect(cellText(page, 9)).toContainText("！");
  await page.keyboard.press("ArrowUp");
  await clickInEditor(cellText(page, 5));
  await page.keyboard.press("Tab");
  await page.keyboard.type("梨");
  // It doesn't match any more, and stays while the filter does.
  await expect.poll(() => shown(page)).toEqual(["りんご", "梨"]);
  await clickInEditor(cellText(page, 4));
  await expect.poll(() => shown(page)).toEqual(["りんご", "梨"]);

  // A new row stays too.
  await page.getByTestId("GridTable.menuButton").click();
  await page.getByTestId("GridTable.addRowItem").click();
  await page.keyboard.type("桃");
  await expect.poll(() => shown(page)).toEqual(["りんご", "梨", "桃"]);

  // A table pasted goes into the rows shown.
  await clickInEditor(cellText(page, 4));
  await paste(page, [["100", "a"], ["200", "b"], ["300", "c"]]);
  await expect(cellText(page, 4)).toHaveText("100");
  await expect(cellText(page, 7)).toHaveText("12");
  await expect(cellText(page, 10)).toHaveText("200");
  await expect(cellText(page, 13)).toHaveText("5");
  await expect(cellText(page, 16)).toHaveText("300");

  // Cells selected over hidden rows (Shift+click: grid-range.ts): emptied in
  // the rows shown only.
  await clickInEditor(cellText(page, 4));
  await page.keyboard.down("Shift");
  await cellText(page, 10).click();
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("GridTable").locator(".kn-grid-range-selected")).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect(cellText(page, 4)).toHaveText("");
  await expect(cellText(page, 10)).toHaveText("");
  await expect(cellText(page, 7)).toHaveText("12");

  // A column emptied: only in the rows shown.
  // (The selection's toolbar, over the headings, goes first.)
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".bn-formatting-toolbar")).toHaveCount(0);
  await cells(page).nth(1).hover();
  await cells(page).nth(1).getByTestId("GridTable.columnButton").click();
  await page.getByTestId("GridTable.clearColumnItem").click();
  await expect(cellText(page, 4)).toHaveText("");
  await expect(cellText(page, 7)).toHaveText("12");

  // Nothing matches: says so.
  await openFilter(page);
  await page.getByTestId("GridTable.filterTextInput").first().fill("該当なし");
  await expect(page.getByTestId("GridTable.noMatch")).toBeVisible();
  // The button closes the panel too.
  await openFilter(page);
  await expect(page.getByTestId("GridTable.filterPanel")).toHaveCount(0);

  // Changing the filter lets the kept rows go; clearing it shows all of them.
  await openFilter(page);
  await page.getByTestId("GridTable.filterTextInput").first().fill("りん");
  await expect.poll(() => shown(page)).toEqual(["りんご"]);
  await page.getByTestId("GridTable.filterClearButton").click();
  await expect.poll(() => shown(page)).toEqual(["りんご", "みかん", "梨", "ぶどう", "桃"]);
  await closeFilter(page);

  // Without a header row, every row can be hidden: the first one shown has
  // the columns' buttons.
  await page.getByTestId("GridTable.menuButton").click();
  await page.getByTestId("GridTable.headerRowItem").click();
  await openFilter(page);
  await page.getByTestId("GridTable.filterTextInput").first().fill("みかん");
  await closeFilter(page);
  await expect(page.locator('[data-ui="GridTable"] .kn-grid-row:visible')).toHaveCount(1);
  await cells(page).nth(6).hover();
  await cells(page).nth(6).getByTestId("GridTable.columnButton").click();
  await expect(page.getByTestId("GridTable.copyColumnItem")).toBeVisible();
  await page.keyboard.press("Escape");
  await trashOpenPage(page);
});
