import { expect, test, type Locator, type Page } from "@playwright/test";
import { authFile } from "./accounts";
import { clickInEditor, createPage, editorBody, trashOpenPage } from "./helpers";

// The "+" on a table's borders (components/editor/border-insert.ts): pointing
// at the line between two rows or columns shows it; clicking adds a row or a
// column there. For the extended table and the child page table.
test.use({ storageState: authFile("editor") });

// Points at the bottom border of `row` (a row's line), or the right border
// of `cell` (a column's line), moving there in steps like a hand would.
async function pointAtBottom(page: Page, el: Locator) {
  const box = (await el.boundingBox())!;
  // Off the middle: that can be a column's line.
  const x = box.x + box.width * 0.3;
  await page.mouse.move(x, box.y + box.height - 8, { steps: 3 });
  await page.mouse.move(x, box.y + box.height, { steps: 3 });
}
async function pointAtRight(page: Page, el: Locator) {
  const box = (await el.boundingBox())!;
  await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2, { steps: 3 });
  await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 3 });
}

test("the + on the extended table's borders adds a row or a column there", async ({ page }) => {
  await createPage(page, "E2E 罫線の＋（拡張テーブル）");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  const rows = page.locator('[data-ui="GridTable"] .kn-grid-row');
  const cells = page.getByTestId("GridTable.cell");
  const cellText = (i: number) => cells.nth(i).locator(".bn-inline-content").first();
  await expect(cells).toHaveCount(9);
  // Row 1: "A" in its first cell, "C" in its second; row 2: "B".
  await clickInEditor(cellText(3));
  await page.keyboard.type("A");
  await clickInEditor(cellText(4));
  await page.keyboard.type("C");
  await clickInEditor(cellText(6));
  await page.keyboard.type("B");

  // Between rows 1 and 2.
  const rowButton = page.getByTestId("GridTable.insertRowButton");
  await expect(async () => {
    await pointAtBottom(page, rows.nth(1));
    await expect(rowButton).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(rowButton).toHaveAttribute("data-at", "2");
  await rowButton.click();
  await expect(rows).toHaveCount(4);
  await expect(cells).toHaveCount(12);
  await expect(cells.nth(6)).not.toContainText("B");
  await expect(cells.nth(9)).toContainText("B");

  // Between columns 0 and 1.
  const columnButton = page.getByTestId("GridTable.insertColumnButton");
  await expect(async () => {
    await pointAtRight(page, cells.nth(3));
    await expect(columnButton).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(columnButton).toHaveAttribute("data-at", "1");
  await columnButton.click();
  await expect(cells).toHaveCount(16);
  // Row 1 is now cells 4–7: "A", the new empty cell, "C".
  await expect(cells.nth(4)).toContainText("A");
  await expect(cellText(5)).toHaveText("");
  await expect(cells.nth(6)).toContainText("C");

  // None above the heading row (a new row there would become the headings).
  const top = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(top.x + top.width * 0.3, top.y + 8, { steps: 3 });
  await page.mouse.move(top.x + top.width * 0.3, top.y, { steps: 3 });
  await page.waitForTimeout(300);
  await expect(rowButton).toBeHidden();
  await trashOpenPage(page);
});

test("the + on the child page table's borders adds a page at that row, or a column there", async ({ page }) => {
  await createPage(page, "E2E 罫線の＋（子ページテーブル）");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/table");
  await page.getByRole("option", { name: /子ページテーブル/ }).click();
  const rows = page.getByTestId("ChildTableBlock.row");
  for (const name of ["一つ目", "三つ目"]) {
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    await page.getByTestId("ChildTableBlock.newPageInput").fill(name);
    await page.keyboard.press("Enter");
    await expect(rows.filter({ hasText: name })).toHaveCount(1);
    await page.keyboard.press("Escape");
  }
  await expect(rows).toHaveCount(2);

  // A page between the two.
  // The "+" is made again when the table reloads (the pages just added can
  // arrive late), hidden until the pointer moves: point again and retry.
  const rowButton = page.getByTestId("ChildTableBlock.insertRowButton");
  await expect(async () => {
    await pointAtBottom(page, rows.nth(0));
    await expect(rowButton).toBeVisible({ timeout: 1000 });
    await expect(rowButton).toHaveAttribute("data-at", "1", { timeout: 1000 });
    await rowButton.click({ timeout: 2000 });
  }).toPass();
  await page.getByTestId("ChildTableBlock.insertPageInput").fill("二つ目");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("二つ目");
  await expect(page.getByTestId("ChildTableBlock.insertPageInput")).toHaveCount(0);
  // It's there among the pages, not only on this screen.
  await page.reload();
  await expect(rows).toHaveText([/一つ目/, /二つ目/, /三つ目/]);

  // A column right after the title: before the built-in ones.
  const header = page.locator('[data-ui="ChildTableBlock.table"] > [role="row"]').first();
  const columnButton = page.getByTestId("ChildTableBlock.insertColumnButton");
  await expect(async () => {
    await pointAtRight(page, header.locator(":scope > *").first());
    await expect(columnButton).toBeVisible({ timeout: 1000 });
    await expect(columnButton).toHaveAttribute("data-at", "0", { timeout: 1000 });
    await columnButton.click({ timeout: 2000 });
  }).toPass();
  await page.getByTestId("AddColumnForm.nameInput").fill("担当");
  await page.getByTestId("AddColumnForm.submitButton").click();
  await expect(header.locator(":scope > *").nth(1)).toContainText("担当");
  await page.reload();
  await expect(header.locator(":scope > *").nth(1)).toContainText("担当");
  await trashOpenPage(page);
});
