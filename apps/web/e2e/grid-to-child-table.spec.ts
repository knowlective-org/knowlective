import { expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { clickInEditor, createPage, editorBody, trashOpenPage } from "./helpers";
import { withPrisma } from "./db";

// An extended table made a child page table (grid-to-child-table.ts): its
// rows become child pages, the first column their titles, the other columns
// the child page table's, of the nearest kind.
test.use({ storageState: authFile("editor") });

test("an extended table becomes a child page table: its rows child pages, its columns the table's", async ({ page }) => {
  const { id } = await createPage(page, "E2E 拡張テーブルから子ページテーブルへ");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  const cells = page.getByTestId("GridTable.cell");
  const cellText = (i: number) => cells.nth(i).locator(".bn-inline-content").first();
  await expect(cells).toHaveCount(9);
  // Header: 名前 / メモ / 期限; two rows; the third column made a date column.
  const typeIn = async (i: number, text: string) => {
    await clickInEditor(cellText(i));
    await page.keyboard.type(text);
  };
  await typeIn(0, "名前");
  await typeIn(1, "メモ");
  await typeIn(2, "期限");
  await typeIn(3, "りんご");
  await typeIn(4, "赤い");
  await typeIn(5, "2026-12-01");
  await typeIn(6, "みかん");
  await typeIn(7, "黄色い");

  await page.getByTestId("GridTable.menuButton").click();
  await page.getByTestId("GridTable.toChildTableItem").click();
  await expect(page.getByRole("dialog")).toContainText("子ページにします");
  await page.getByRole("dialog").getByRole("button", { name: "変換" }).click();

  // The table is now a child page table, with the rows' pages and values.
  await expect(page.getByTestId("GridTable")).toHaveCount(0);
  const rows = page.getByTestId("ChildTableBlock.row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("りんご");
  await expect(rows.nth(1)).toContainText("みかん");
  const header = page.locator('[data-ui="ChildTableBlock.table"] > [role="row"]').first();
  await expect(header).toContainText("メモ");
  await expect(header).toContainText("期限");
  // The built-in columns (created, updated) aren't shown, as in the table.
  await expect(header.locator(":scope > *")).toHaveCount(3);
  await expect(rows.nth(0).locator("input").first()).toHaveValue("赤い");
  await expect(rows.nth(1).locator("input").first()).toHaveValue("黄色い");

  // Stored as child pages and columns of the page.
  const stored = await withPrisma(async (prisma) => ({
    pages: (await prisma.page.findMany({ where: { parentId: id, deletedAt: null }, orderBy: { sortOrder: "asc" }, select: { title: true } })).map((p) => p.title),
    columns: await prisma.pagePropertyDef.findMany({ where: { pageId: id }, orderBy: { position: "asc" }, select: { type: true } }),
  }));
  expect(stored.pages).toEqual(["りんご", "みかん"]);
  expect(stored.columns.map((c) => c.type)).toEqual(["TEXT", "TEXT"]);
  await page.reload();
  await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(2);
  await trashOpenPage(page);
});
