import { expect, test, type Page } from "@playwright/test";
import { authFile } from "./accounts";
import { clickInEditor, createPage, editorBody, trashOpenPage } from "./helpers";

// Ctrl+Shift+V pastes without formatting: the clipboard's text only, a
// paragraph per line, not read as HTML, Markdown or table data.
test.use({ storageState: authFile("editor"), permissions: ["clipboard-read", "clipboard-write"] });

async function putOnClipboard(page: Page, html: string, plain: string) {
  await page.evaluate(
    async ([h, p]) => {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/html": new Blob([h], { type: "text/html" }), "text/plain": new Blob([p], { type: "text/plain" }) }),
      ]);
    },
    [html, plain],
  );
}

test("Ctrl+Shift+V pastes the text without formatting; Ctrl+V still keeps it", async ({ page }) => {
  await createPage(page, "E2E 書式なしの貼り付け");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await putOnClipboard(page, "<h2>見出し</h2><p><b>太字</b>の文</p>", "## 見出し\n**太字**の文");
  await page.keyboard.press("Control+Shift+V");
  const body = editorBody(page);
  await expect(body.locator('[data-content-type="paragraph"]').filter({ hasText: "見出し" })).toHaveText("## 見出し");
  await expect(body.locator('[data-content-type="paragraph"]').filter({ hasText: "太字" })).toHaveText("**太字**の文");
  await expect(body.locator('[data-content-type="heading"]')).toHaveCount(0);
  await expect(body.locator("strong")).toHaveCount(0);

  // The next paste with Ctrl+V keeps the formatting, as before.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+v");
  await expect(body.locator('[data-content-type="heading"]')).toHaveText("見出し");
  await expect(body.locator("strong")).toHaveText("太字");
  await trashOpenPage(page);
});

test("Ctrl+Shift+V into an extended table's cell puts the text in that cell, not a table", async ({ page }) => {
  await createPage(page, "E2E 書式なしの貼り付け（拡張テーブル）");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  const cells = page.getByTestId("GridTable.cell");
  await expect(cells).toHaveCount(9);
  await clickInEditor(cells.nth(4).locator(".bn-inline-content").first());
  await putOnClipboard(page, "<table><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table>", "A1\tB1\nA2\tB2");
  await page.keyboard.press("Control+Shift+V");
  await expect(cells.nth(4).locator('[data-content-type="paragraph"]')).toHaveText(["A1\tB1", "A2\tB2"]);
  // Nothing spread to the other cells, and no column was added.
  await expect(cells).toHaveCount(9);
  await expect(cells.nth(5).locator(".kn-grid-cell-content")).toHaveText("");
  await expect(cells.nth(7).locator(".kn-grid-cell-content")).toHaveText("");
  await trashOpenPage(page);
});
