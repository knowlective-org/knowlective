import { expect, test, type Page } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, openPage, trashOpenPage } from "./helpers";
import { withPrisma } from "./db";

test.use({ storageState: authFile("editor") });

// A page with a child page table holding one child page, and a column of
// `type` named `name`.
async function tableWithColumn(page: Page, label: string, name: string, type: string) {
  await createPage(page, label);
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/table");
  await page.getByRole("option", { name: /子ページテーブル/ }).click();

  await page.getByTestId("ChildTableBlock.newPageButton").click();
  await page.getByTestId("ChildTableBlock.newPageInput").fill("子ページ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(1);
  await page.keyboard.press("Escape");

  await page.getByTestId("ChildTableBlock.addColumn").click();
  await page.getByTestId("AddColumnForm.nameInput").fill(name);
  await page.getByTestId("AddColumnForm.typeSelect").selectOption(type);
  await page.getByTestId("AddColumnForm.submitButton").click();
}

test.describe("Child page table", () => {
  test("a text column over several lines keeps its line breaks", async ({ page }) => {
    await tableWithColumn(page, "E2E 複数行テキスト", "メモ", "LONG_TEXT");
    await expect(page.getByTestId("AddColumnForm.typeSelect")).toHaveCount(0);

    // Enter starts a new line; Ctrl+Enter saves.
    const cell = page.getByTestId("LongTextCell");
    await cell.click();
    await page.keyboard.type("一行目");
    await page.keyboard.press("Enter");
    await page.keyboard.type("二行目");
    await page.keyboard.press("Control+Enter");
    await expect(cell).not.toBeFocused();
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("LongTextCell")).toHaveValue("一行目\n二行目");
    await trashOpenPage(page);
  });

  test("a child page shows its values under its title, and they're changed there too", async ({ page }) => {
    await tableWithColumn(page, "E2E プロパティ", "担当部署", "TEXT");
    const cell = page.getByTestId("ChildTableBlock.row").locator("input").first();
    await expect(cell).toBeVisible();
    // No value yet: nothing under the child page's title.
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.getByTestId("ChildTableBlock.pageLink").click();
    await expect(page.getByTestId("TitleField")).toHaveValue("子ページ");
    await expect(page.getByTestId("PageProperties")).toHaveCount(0);
    await page.goBack();
    await expect(cell).toBeVisible();
    await cell.fill("営業部");
    await cell.press("Enter");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    const parentUrl = page.url();

    await page.getByTestId("ChildTableBlock.pageLink").click();
    await expect(page.getByTestId("TitleField")).toHaveValue("子ページ");
    const childUrl = page.url();
    const property = page.getByTestId("PageProperties.row");
    await expect(property).toHaveCount(1);
    await expect(property).toContainText("担当部署");
    const input = property.locator("input");
    await expect(input).toHaveValue("営業部");
    await input.fill("開発部");
    await input.press("Enter");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);

    await page.goto(parentUrl);
    await expect(page.getByTestId("ChildTableBlock.row").locator("input").first()).toHaveValue("開発部");
    // A page outside any table has no properties.
    await expect(page.getByTestId("PageProperties")).toHaveCount(0);

    // The table taken away (its columns stay): the child page shows none.
    await page.getByTestId("ChildTableBlock").hover();
    await page.locator(".bn-side-menu [draggable=true]").click();
    await page.getByRole("menuitem", { name: "削除", exact: true }).click();
    await expect(page.getByTestId("ChildTableBlock")).toHaveCount(0);
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.goto(childUrl);
    await expect(page.getByTestId("TitleField")).toHaveValue("子ページ");
    await expect(page.getByTestId("PageProperties")).toHaveCount(0);
    await page.goto(parentUrl);
    await trashOpenPage(page);
  });

  test("an auto number column numbers the pages once, and new pages go on from the highest", async ({ page }) => {
    await tableWithColumn(page, "E2E 自動採番", "No.", "AUTO_NUMBER");
    await expect(page.getByTestId("AddColumnForm.typeSelect")).toHaveCount(0);
    // The page already there is numbered when the column is added.
    const numbers = page.getByTestId("ChildTableBlock.row").getByTestId("Cell.autoNumber");
    await expect(numbers).toHaveText(["1"]);

    // A new page gets the next number.
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    await page.getByTestId("ChildTableBlock.newPageInput").fill("子ページ2");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(numbers).toHaveText(["1", "2"]);

    await page.reload();
    await expect(page.getByTestId("ChildTableBlock.row").getByTestId("Cell.autoNumber")).toHaveText(["1", "2"]);
    await trashOpenPage(page);
  });

  test("a long text shows its first 200 characters whole", async ({ page }) => {
    await tableWithColumn(page, "E2E 長いテキスト", "メモ", "LONG_TEXT");
    const cell = page.getByTestId("LongTextCell");
    await cell.click();
    // One line of 200 characters, no line breaks.
    await page.keyboard.insertText("あ".repeat(199) + "末");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.reload();
    const fits = await page.getByTestId("LongTextCell").evaluate((el: HTMLTextAreaElement) => el.scrollHeight <= el.clientHeight + 1);
    expect(fits).toBe(true);
    await trashOpenPage(page);
  });

  test("saving a select column's options says so", async ({ page }) => {
    await tableWithColumn(page, "E2E 選択肢の保存", "状態", "SELECT");
    // The new column (first after the title) is drawn once the table has
    // reloaded; open its menu then.
    await expect(page.getByTestId("ChildTableBlock.row").locator("select")).toBeVisible();
    const editor = page.getByTestId("OptionsEditor");
    await expect(async () => {
      await page.getByTestId("ChildTableBlock.columnMenu").first().click();
      await expect(editor).toBeVisible({ timeout: 2000 });
    }).toPass();
    await editor.getByTestId("OptionsEditor.addButton").click();
    await editor.getByTestId("OptionsEditor.nameInput").last().fill("確認中");
    await expect(editor.getByTestId("OptionsEditor.status")).toHaveText("まだ保存していません");
    await editor.getByTestId("OptionsEditor.saveButton").click();
    await expect(editor.getByTestId("OptionsEditor.status")).toHaveText("✓ 保存しました");
    await expect(editor.getByTestId("OptionsEditor.saveButton")).toBeDisabled();
    // The cell offers the new option.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ChildTableBlock.row").locator("select option")).toContainText(["確認中"]);
    await trashOpenPage(page);
  });

  test("text pasted into a select cell chooses the option it names", async ({ page }) => {
    await tableWithColumn(page, "E2E 選択肢への貼り付け", "状態", "SELECT");
    const select = page.getByTestId("ChildTableBlock.row").getByTestId("SelectCell");
    await expect(select).toBeVisible();
    const editor = page.getByTestId("OptionsEditor");
    await expect(async () => {
      await page.getByTestId("ChildTableBlock.columnMenu").first().click();
      await expect(editor).toBeVisible({ timeout: 2000 });
    }).toPass();
    for (const name of ["未着手", "完了"]) {
      await editor.getByTestId("OptionsEditor.addButton").click();
      await editor.getByTestId("OptionsEditor.nameInput").last().fill(name);
    }
    await editor.getByTestId("OptionsEditor.saveButton").click();
    await expect(editor.getByTestId("OptionsEditor.status")).toHaveText("✓ 保存しました");
    await page.keyboard.press("Escape");
    await expect(select.locator("option")).toContainText(["未着手", "完了"]);

    const paste = (text: string) =>
      select.evaluate((el, text) => {
        el.focus();
        const data = new DataTransfer();
        data.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
    // As copied from a spreadsheet's cell (a line break at the end).
    await paste("完了\r\n");
    await expect(select.locator("option:checked")).toHaveText("完了");
    // Not an option: nothing changes, and that's said.
    await paste("保留");
    await expect(page.getByTestId("Notice")).toContainText("「保留」はこの列の選択肢にありません");
    await expect(select.locator("option:checked")).toHaveText("完了");
    // Nothing went into the page itself.
    await expect(editorBody(page)).not.toContainText("保留");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("ChildTableBlock.row").getByTestId("SelectCell").locator("option:checked")).toHaveText("完了");
    await trashOpenPage(page);
  });

  test("filters and sort are each person's own, saved to their account", async ({ page, browser }) => {
    const { id } = await createPage(page, "E2E フィルター");
    await editorBody(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("/table");
    await page.getByRole("option", { name: /子ページテーブル/ }).click();
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    for (const name of ["議事録 10月", "報告書", "議事録 11月"]) {
      await page.getByTestId("ChildTableBlock.newPageInput").fill(name);
      await page.keyboard.press("Enter");
    }
    const rows = page.getByTestId("ChildTableBlock.row");
    await expect(rows).toHaveCount(3);
    await page.keyboard.press("Escape");

    // Filtered by title.
    await page.getByTestId("ChildTableBlock.filterMenu").click();
    await page.locator('[data-ui="FilterPanel.textInput"][data-key="title"]').fill("議事録");
    await expect(rows).toHaveCount(2);
    await expect(page.getByTestId("ChildTableBlock.viewStatus")).toContainText("3 件中 2 件");
    await page.keyboard.press("Escape");
    // Sorted by title, descending (two clicks): "11月" before "10月".
    await page.getByRole("columnheader").first().getByRole("button").first().click();
    await page.getByRole("columnheader").first().getByRole("button").first().click();
    await expect(rows.first()).toContainText("議事録 11月");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.waitForTimeout(1500);

    // Still there after a reload (from the account).
    await page.reload();
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("議事録 11月");
    await expect(page.getByTestId("ChildTableBlock.filterMenu")).toHaveText("フィルター（1）");

    // Someone else sees the whole table, in its own order.
    const viewerContext = await browser.newContext({ storageState: authFile("viewer") });
    try {
      const viewer = await viewerContext.newPage();
      await openPage(viewer, id);
      await expect(viewer.getByTestId("ChildTableBlock.row")).toHaveCount(3);
      await expect(viewer.getByTestId("ChildTableBlock.row").first()).toContainText("議事録 10月");
      await expect(viewer.getByTestId("ChildTableBlock.viewStatus")).toHaveCount(0);
    } finally {
      await viewerContext.close();
    }

    // An editor can make their sort the table's; back to the table's view
    // keeps that sort and drops the filter.
    await page.getByTestId("ChildTableBlock.setDefaultSortButton").click();
    await page.getByTestId("ChildTableBlock.resetViewButton").click();
    // Descending by title, in Japanese order (報 after 議).
    await expect(page.getByTestId("ChildTableBlock.pageLink")).toHaveText(["📄報告書", "📄議事録 11月", "📄議事録 10月"]);
    await expect(page.getByTestId("ChildTableBlock.viewStatus")).toHaveCount(0);
    await trashOpenPage(page);
  });

  test("an editor makes their filter everyone's; a page changed or added stays while the filter does", async ({ page, browser }) => {
    test.setTimeout(120_000);
    await tableWithColumn(page, "E2E 全員のフィルター", "担当", "TEXT");
    const id = new URL(page.url()).pathname.split("/").pop()!;
    const rows = page.getByTestId("ChildTableBlock.row");
    const addPage = async (name: string) => {
      await page.getByTestId("ChildTableBlock.newPageButton").click();
      await page.getByTestId("ChildTableBlock.newPageInput").fill(name);
      await page.keyboard.press("Enter");
      await expect(rows.filter({ hasText: name })).toHaveCount(1);
      await page.keyboard.press("Escape");
    };
    await addPage("議事録");
    await addPage("報告書");
    const total = await rows.count();
    const field = (name: string) => rows.filter({ hasText: name }).locator('[data-ui="ChildTableBlock.cell"][data-c="1"] input');
    const fill = async (name: string, value: string) => {
      await field(name).fill(value);
      await field(name).press("Enter");
    };
    await fill("議事録", "山田");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);

    const columnFilter = page.locator('[data-ui="FilterPanel.textInput"]:not([data-key="title"])').first();
    await page.getByTestId("ChildTableBlock.filterMenu").click();
    await columnFilter.fill("山田");
    await expect(rows).toHaveCount(1);
    await page.keyboard.press("Escape");

    // Changed so that it doesn't match any more, and one added: both stay…
    await fill("議事録", "鈴木");
    await addPage("新しいページ");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "議事録" })).toHaveCount(1);
    // …until the filter changes.
    await page.getByTestId("ChildTableBlock.filterMenu").click();
    await columnFilter.fill("鈴木");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("議事録");
    await page.keyboard.press("Escape");

    const viewerContext = await browser.newContext({ storageState: authFile("viewer") });
    try {
      const viewer = await viewerContext.newPage();
      await openPage(viewer, id);
      const viewerRows = viewer.getByTestId("ChildTableBlock.row");
      await expect(viewerRows).toHaveCount(total + 1);

      // Everyone's, at once for the viewer too.
      await page.getByTestId("ChildTableBlock.setDefaultFilterButton").click();
      await expect(page.getByTestId("ChildTableBlock.viewStatus")).toHaveText(`全員の既定のフィルター · ${total + 1} 件中 1 件`);
      await expect(viewerRows).toHaveCount(1);
      await expect(viewer.getByTestId("ChildTableBlock.setDefaultFilterButton")).toHaveCount(0);

      // The viewer shows every page, for themselves, also after a reload; and goes back.
      await viewer.getByTestId("ChildTableBlock.filterMenu").click();
      await viewer.getByTestId("FilterPanel.clearButton").click();
      await expect(viewerRows).toHaveCount(total + 1);
      await viewer.keyboard.press("Escape");
      await expect(viewer.getByTestId("ChildTableBlock.viewStatus")).toContainText("あなただけの表示");
      await expect(viewer.getByTestId("ChildTableBlock.setDefaultFilterButton")).toHaveCount(0);
      await expect(viewer.getByTestId("PageView.status")).toHaveCount(0);
      await viewer.waitForTimeout(1500);
      await viewer.reload();
      await expect(viewerRows).toHaveCount(total + 1);
      await viewer.getByTestId("ChildTableBlock.resetViewButton").click();
      await expect(viewerRows).toHaveCount(1);
      await expect(rows).toHaveCount(1);
    } finally {
      await viewerContext.close();
    }
    await trashOpenPage(page);
  });

  // Sealed with a passphrase in the browser (masked-cell.tsx): the server
  // only has the sealed string.
  test("a masked column's values are shown with its passphrase, and stored sealed", async ({ page }) => {
    await tableWithColumn(page, "E2E マスク列", "暗証番号", "MASKED");
    const toggle = page.getByTestId("MaskedColumnToggle");
    await expect(toggle).toBeVisible();

    // The first value: a new passphrase, typed twice.
    await page.getByTestId("MaskedCell.showButton").click();
    await page.getByTestId("AppDialog.passphraseInput").fill("合言葉 1234");
    await page.getByTestId("AppDialog.passphraseAgainInput").fill("合言葉 1234");
    await page.getByTestId("AppDialog.confirmButton").click();
    await expect(page.getByTestId("AppDialog")).toHaveCount(0);
    const cell = page.getByTestId("MaskedCell").locator("input");
    await cell.fill("9876-SECRET");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);

    // Hidden again: only dots, and the wrong passphrase doesn't show it.
    await toggle.click();
    await expect(page.getByTestId("MaskedCell.showButton")).toContainText("••••••");
    await page.getByTestId("MaskedCell.showButton").click();
    await page.getByTestId("AppDialog.passphraseInput").fill("違う");
    await page.getByTestId("AppDialog.confirmButton").click();
    // Said in the same dialog, to type again (or cancel).
    await expect(page.getByTestId("AppDialog.passphraseError")).toHaveText("合言葉が違います。");
    // Cleared for the next try, with the focus in it.
    const passphrase = page.getByTestId("AppDialog.passphraseInput");
    await expect(passphrase).toHaveValue("");
    await expect(passphrase).toBeFocused();
    // Selecting what's typed with the mouse and letting go outside the box
    // keeps the dialog open (it once closed, as for a click on the backdrop).
    await passphrase.fill("また違う");
    const box = (await passphrase.boundingBox())!;
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(4, 4, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId("AppDialog")).toBeVisible();
    await expect(passphrase).toHaveValue("また違う");
    await page.getByTestId("AppDialog.cancelButton").click();
    await expect(page.getByTestId("AppDialog")).toHaveCount(0);

    // The right one shows it (after a reload too: nothing stays in the browser).
    await page.reload();
    await page.getByTestId("MaskedCell.showButton").click();
    await page.getByTestId("AppDialog.passphraseInput").fill("合言葉 1234");
    // Enter in the field: the dialog closes and gives the focus back to the
    // show button, which the same key mustn't press again (it once did).
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("MaskedCell").locator("input")).toHaveValue("9876-SECRET");
    // The dialog is gone (it once came back, until cancelled).
    await expect(page.getByTestId("AppDialog")).toHaveCount(0);
    await trashOpenPage(page);
  });
});

test("cells are selected by dragging or Shift+click and copied as a table", async ({ page }) => {
  await tableWithColumn(page, "E2E セルのコピー", "メモ", "TEXT");
  await page.getByTestId("ChildTableBlock.newPageButton").click();
  await page.getByTestId("ChildTableBlock.newPageInput").fill("二つ目");
  await page.keyboard.press("Enter");
  const rows = page.getByTestId("ChildTableBlock.row");
  await expect(rows).toHaveCount(2);
  await page.keyboard.press("Escape");
  // A click in a cell still edits it.
  for (const [i, text] of [
    [0, "一行目のメモ"],
    [1, "タブ\tを含む"],
  ] as const) {
    const input = rows.nth(i).locator("input").first();
    await input.fill(text);
    await input.press("Enter");
  }
  // Both saved, then read again.
  const childIds = await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-id")!));
  await expect.poll(() => withPrisma((prisma) => prisma.pagePropertyValue.count({ where: { pageId: { in: childIds } } }))).toBe(2);
  await page.reload();
  await expect(rows.nth(1).locator("input").first()).toHaveValue("タブ\tを含む");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const cell = (r: number, c: number) => page.locator(`[data-ui="ChildTableBlock.cell"][data-r="${r}"][data-c="${c}"]`);
  const selected = page.locator('[data-ui="ChildTableBlock.cell"][data-selected]');
  // (Windows gives the lines back with \r\n.)
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText()).then((text) => text.replace(/\r\n/g, "\n"));

  // Dragged from the first title to the second row's note: four cells.
  const from = (await cell(0, 0).boundingBox())!;
  const to = (await cell(1, 1).boundingBox())!;
  await page.mouse.move(from.x + from.width - 6, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(selected).toHaveCount(4);
  await page.keyboard.press("Control+c");
  await expect(page.getByTestId("Notice")).toContainText("4 個のセル");
  expect(await clipboard()).toBe('子ページ\t一行目のメモ\n二つ目\t"タブ\tを含む"');
  // Esc lets them go.
  await page.keyboard.press("Escape");
  await expect(selected).toHaveCount(0);

  // A click, then Shift+click: the cells between.
  await cell(0, 1).locator("input").click();
  await cell(1, 1).click({ modifiers: ["Shift"], position: { x: 2, y: 2 } });
  await expect(selected).toHaveCount(2);
  await page.keyboard.press("Control+c");
  await expect.poll(clipboard).toBe('一行目のメモ\n"タブ\tを含む"');
  // A press outside lets them go.
  await page.getByTestId("TitleField").click();
  await expect(selected).toHaveCount(0);
  await trashOpenPage(page);
});

test("a table pasted into the child page table fills its cells; one value fills the selected cells", async ({ page }) => {
  await tableWithColumn(page, "E2E 子ページテーブルへの貼り付け", "状態", "SELECT");
  const rows = page.getByTestId("ChildTableBlock.row");
  for (const name of ["二つ目", "三つ目"]) {
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    await page.getByTestId("ChildTableBlock.newPageInput").fill(name);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
  }
  await expect(rows).toHaveCount(3);
  await page.getByTestId("ChildTableBlock.addColumn").click();
  await page.getByTestId("AddColumnForm.nameInput").fill("期限");
  await page.getByTestId("AddColumnForm.typeSelect").selectOption("DATE");
  await page.getByTestId("AddColumnForm.submitButton").click();
  await expect(rows.first().locator('input[type="date"]')).toBeVisible();
  const editor = page.getByTestId("OptionsEditor");
  await expect(async () => {
    await page.getByTestId("ChildTableBlock.columnMenu").first().click();
    await expect(editor).toBeVisible({ timeout: 2000 });
  }).toPass();
  for (const name of ["未着手", "完了"]) {
    await editor.getByTestId("OptionsEditor.addButton").click();
    await editor.getByTestId("OptionsEditor.nameInput").last().fill(name);
  }
  await editor.getByTestId("OptionsEditor.saveButton").click();
  await expect(editor.getByTestId("OptionsEditor.status")).toHaveText("✓ 保存しました");
  await page.keyboard.press("Escape");

  const selects = rows.getByTestId("SelectCell");
  const dates = rows.locator('input[type="date"]');
  const paste = (r: number, c: number, data: Record<string, string>) =>
    page.locator(`[data-ui="ChildTableBlock.cell"][data-r="${r}"][data-c="${c}"]`).evaluate((cell, data) => {
      const target = cell.querySelector<HTMLElement>("select, input") ?? (cell as HTMLElement);
      target.focus();
      const transfer = new DataTransfer();
      for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, data);

  // From a spreadsheet (an HTML table): two columns, four rows (one more than
  // the table has), one value that isn't an option.
  await paste(0, 1, {
    "text/html":
      "<table><tr><td>完了</td><td>2026/12/1</td></tr><tr><td>保留</td><td>2026-12-02</td></tr><tr><td>未着手</td><td></td></tr><tr><td>完了</td><td>2026-12-04</td></tr></table>",
    "text/plain": "完了\t2026/12/1\n保留\t2026-12-02\n未着手\t\n完了\t2026-12-04",
  });
  await expect(page.getByTestId("Notice")).toContainText("1 個のセルは貼り付けていません");
  await expect(page.getByTestId("Notice")).toContainText("テーブルに収まらない分は貼り付けていません");
  await expect(selects.nth(0).locator("option:checked")).toHaveText("完了");
  await expect(selects.nth(1).locator("option:checked")).toHaveText("—");
  await expect(selects.nth(2).locator("option:checked")).toHaveText("未着手");
  await expect(dates.nth(0)).toHaveValue("2026-12-01");
  await expect(dates.nth(1)).toHaveValue("2026-12-02");
  await expect(dates.nth(2)).toHaveValue("");
  // Nothing went into the page itself.
  await expect(editorBody(page)).not.toContainText("保留");

  // One value, with cells selected (Shift+click): each of them.
  await page.locator('[data-ui="ChildTableBlock.cell"][data-r="1"][data-c="1"]').click({ position: { x: 2, y: 2 } });
  await page.locator('[data-ui="ChildTableBlock.cell"][data-r="2"][data-c="1"]').click({ position: { x: 2, y: 2 }, modifiers: ["Shift"] });
  await expect(page.locator('[data-ui="ChildTableBlock.cell"][data-selected]')).toHaveCount(2);
  await page.getByTestId("ChildTableBlock.table").evaluate((table) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "完了");
    table.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await expect(selects.nth(1).locator("option:checked")).toHaveText("完了");
  await expect(selects.nth(2).locator("option:checked")).toHaveText("完了");
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("ChildTableBlock.row").getByTestId("SelectCell").locator("option:checked")).toHaveText(["完了", "完了", "完了"]);
  await expect(page.getByTestId("ChildTableBlock.row").locator('input[type="date"]').nth(1)).toHaveValue("2026-12-02");
  await trashOpenPage(page);
});

test("a summary row adds up the rows shown, column by column, and stays with the table", async ({ page }) => {
  await tableWithColumn(page, "E2E 子ページテーブルの集計行", "金額", "TEXT");
  const rows = page.getByTestId("ChildTableBlock.row");
  for (const name of ["二つ目", "三つ目"]) {
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    await page.getByTestId("ChildTableBlock.newPageInput").fill(name);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
  }
  await expect(rows).toHaveCount(3);
  // The amounts, pasted as a column.
  await page.locator('[data-ui="ChildTableBlock.cell"][data-r="0"][data-c="1"]').evaluate((cell) => {
    const target = cell.querySelector<HTMLElement>("input, textarea") ?? (cell as HTMLElement);
    target.focus();
    const transfer = new DataTransfer();
    transfer.setData("text/html", "<table><tr><td>1,200</td></tr><tr><td>300</td></tr><tr><td>abc</td></tr></table>");
    transfer.setData("text/plain", "1,200\n300\nabc");
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await expect(rows.nth(1).locator("input").first()).toHaveValue("300");

  // Turned on under "Columns shown".
  const summaryRow = page.getByTestId("ChildTableBlock.summaryRow");
  await expect(summaryRow).toHaveCount(0);
  await page.getByTestId("ChildTableBlock.columnsMenu").click();
  await page.getByTestId("ChildTableBlock.summaryRowCheckbox").check();
  await page.keyboard.press("Escape");
  await expect(summaryRow).toBeVisible();
  const cells = summaryRow.getByTestId("ChildTableBlock.summaryCell");
  await expect(cells.first()).toContainText("集計");

  const choose = async (col: number, fn: string, criteria?: string) => {
    await cells.nth(col).getByTestId("ChildTableBlock.summaryButton").click();
    const menu = page.getByTestId("ChildTableBlock.summaryMenu");
    await menu.getByTestId("ChildTableBlock.summaryFunctionSelect").selectOption(fn);
    if (criteria !== undefined) await menu.getByTestId("ChildTableBlock.summaryCriteriaInput").fill(criteria);
    await menu.getByTestId("ChildTableBlock.summaryApplyButton").click();
    await expect(menu).toHaveCount(0);
  };
  // The amounts' sum (text that isn't a number left out), the titles' count.
  await choose(1, "sum");
  await expect(cells.nth(1).getByTestId("ChildTableBlock.summaryValue")).toHaveText("1,500");
  await expect(cells.nth(1)).toContainText("合計");
  await choose(0, "counta");
  await expect(cells.nth(0).getByTestId("ChildTableBlock.summaryValue")).toHaveText("3");
  await choose(1, "countif", ">=500");
  await expect(cells.nth(1).getByTestId("ChildTableBlock.summaryValue")).toHaveText("1");
  await expect(cells.nth(1)).toContainText(">=500");

  // Kept in the block: there after a reload.
  await page.reload();
  await expect(cells.nth(1).getByTestId("ChildTableBlock.summaryValue")).toHaveText("1");
  await expect(cells.nth(0).getByTestId("ChildTableBlock.summaryValue")).toHaveText("3");

  // A filter's hidden rows aren't counted.
  await page.getByTestId("ChildTableBlock.filterMenu").click();
  await page.locator('[data-ui="FilterPanel.textInput"][data-key="title"]').fill("二つ目");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);
  await expect(cells.nth(0).getByTestId("ChildTableBlock.summaryValue")).toHaveText("1");
  await expect(cells.nth(1).getByTestId("ChildTableBlock.summaryValue")).toHaveText("0");

  // Turned off: gone.
  await page.getByTestId("ChildTableBlock.columnsMenu").click();
  await page.getByTestId("ChildTableBlock.summaryRowCheckbox").uncheck();
  await page.keyboard.press("Escape");
  await expect(summaryRow).toHaveCount(0);
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);
  await trashOpenPage(page);
});
