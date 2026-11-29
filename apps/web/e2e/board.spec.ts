import { expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, openPage, trashOpenPage } from "./helpers";

test.use({ storageState: authFile("editor") });

// Adds a child page board to the open page through the slash menu.
async function insertBoard(page: import("@playwright/test").Page) {
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/kanban");
  await page.getByRole("option", { name: /子ページボード/ }).click();
  await expect(page.getByTestId("ChildBoardBlock")).toBeVisible();
}

const lane = (page: import("@playwright/test").Page, name: string) =>
  page.locator(`[data-ui="ChildBoardBlock.lane"][aria-label="${name}"]`);

test.describe("Child page board", () => {
  test("a click on a card or a lane is for it, not a selection of the whole block", async ({ page }) => {
    await createPage(page, "E2E ボードのクリック");
    // A line of text before it; the board, as put in, is selected as a whole.
    await editorBody(page).click();
    await page.keyboard.type("前の行");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/kanban");
    await page.getByRole("option", { name: /子ページボード/ }).click();
    await expect(page.getByTestId("ChildBoardBlock")).toBeVisible();
    await page.getByTestId("ChildBoardBlock.createStatusButton").click();
    await lane(page, "未着手").getByTestId("ChildBoardBlock.addCardButton").click();
    await page.getByTestId("ChildBoardBlock.addCardInput").fill("クリックするカード");
    await page.keyboard.press("Enter");
    const card = page.locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "クリックするカード" });
    await expect(card).toBeVisible();
    const selectedBlocks = page.locator(".ProseMirror-selectednode");
    for (const target of [card, lane(page, "進行中")]) {
      const box = (await target.boundingBox())!;
      // Not on the card's link or select: its empty corner, the lane's foot.
      await page.mouse.click(box.x + box.width - 4, box.y + box.height - 4);
      await page.waitForTimeout(300);
      await expect(selectedBlocks).toHaveCount(0);
    }
    // A control in it works on the first click.
    await card.getByTestId("ChildBoardBlock.cardLaneSelect").selectOption({ label: "完了" });
    await expect(lane(page, "完了").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);
    await expect(selectedBlocks).toHaveCount(0);
    await trashOpenPage(page);
  });

  test("makes a status column, adds cards and moves them between lanes", async ({ page }) => {
    const board = await createPage(page, "E2E ボード");
    await insertBoard(page);

    // No select column yet: the board offers to make a status column.
    await page.getByTestId("ChildBoardBlock.createStatusButton").click();
    await expect(lane(page, "未着手")).toBeVisible();
    await expect(lane(page, "進行中")).toBeVisible();
    await expect(lane(page, "完了")).toBeVisible();

    // A card is a child page, made in the lane it's added to.
    await lane(page, "未着手").getByTestId("ChildBoardBlock.addCardButton").click();
    await page.getByTestId("ChildBoardBlock.addCardInput").fill("最初のタスク");
    await page.keyboard.press("Enter");
    const card = page.locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "最初のタスク" });
    await expect(lane(page, "未着手").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);
    await expect(lane(page, "未着手").getByTestId("ChildBoardBlock.laneCount")).toHaveText("1");
    const cardId = (await card.getAttribute("data-id"))!;

    // Moved with the card's own select (the way without dragging).
    await card.getByTestId("ChildBoardBlock.cardLaneSelect").selectOption({ label: "進行中" });
    await expect(lane(page, "進行中").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);
    await expect(lane(page, "未着手").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(0);

    // Moved by dragging.
    // With real mouse moves in several steps: a browser only starts a drag
    // once the pointer has travelled a little. First let the select's move be
    // saved: the board draws its cards again after that, and a card being
    // drawn again has no box.
    await expect(page.getByTestId("ChildBoardBlock.board")).toHaveAttribute("aria-busy", "false");
    const cardLink = lane(page, "進行中").getByTestId("ChildBoardBlock.cardLink");
    await expect(cardLink).toBeVisible();
    const from = (await cardLink.boundingBox())!;
    const to = (await lane(page, "完了").boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 24, from.y + from.height / 2 + 6, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect(lane(page, "完了").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);
    await expect(lane(page, "進行中").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(0);
    // The page's own text wasn't dragged along by the editor.
    await expect(editorBody(page).locator('[data-content-type="paragraph"]').filter({ hasText: "最初のタスク" })).toHaveCount(0);

    // Stored on the server: still there after a reload. (A move shows at once
    // and is saved just after; the board says when that is done.)
    await expect(page.getByTestId("ChildBoardBlock.board")).toHaveAttribute("aria-busy", "false");
    await page.reload();
    await expect(lane(page, "完了").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);

    // A new lane.
    await page.getByTestId("ChildBoardBlock.addLaneButton").click();
    await page.getByTestId("ChildBoardBlock.addLaneInput").fill("保留");
    await page.keyboard.press("Enter");
    await expect(lane(page, "保留")).toBeVisible();

    // The card opens as a page.
    await page.locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "最初のタスク" }).getByTestId("ChildBoardBlock.cardLink").click();
    await expect(page).toHaveURL(new RegExp(`/pages/${cardId}$`));
    await expect(page.getByTestId("TitleField")).toHaveValue("最初のタスク");

    await openPage(page, board.id);
    await trashOpenPage(page);
  });

  test("cards can be filtered, each viewer for themselves, kept on their account", async ({ page }) => {
    const board = await createPage(page, "E2E ボードのフィルター");
    await insertBoard(page);
    await page.getByTestId("ChildBoardBlock.createStatusButton").click();
    for (const name of ["請求書の確認", "会議の準備"]) {
      await lane(page, "未着手").getByTestId("ChildBoardBlock.addCardButton").click();
      await page.getByTestId("ChildBoardBlock.addCardInput").fill(name);
      await page.keyboard.press("Enter");
      await expect(page.locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: name })).toBeVisible();
    }
    await expect(page.getByTestId("ChildBoardBlock.board")).toHaveAttribute("aria-busy", "false");
    const cards = page.locator('[data-ui="ChildBoardBlock.card"]');
    await expect(cards).toHaveCount(2);

    // By words in the title.
    await page.getByTestId("ChildBoardBlock.filterMenu").click();
    await page.locator('[data-ui="FilterPanel.textInput"][data-key="title"]').fill("会議");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("会議の準備");
    await expect(lane(page, "未着手").getByTestId("ChildBoardBlock.laneCount")).toHaveText("1");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ChildBoardBlock.filterMenu")).toContainText("1");

    // Kept on the account: still filtered after a reload (saved a moment after the change).
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.reload();
    await expect(cards).toHaveCount(1);

    // Nothing matches: says so.
    await page.getByTestId("ChildBoardBlock.filterMenu").click();
    await page.locator('[data-ui="FilterPanel.textInput"][data-key="title"]').fill("該当なし");
    await expect(page.getByTestId("ChildBoardBlock.noMatchStatus")).toBeVisible();
    await page.getByTestId("FilterPanel.clearButton").click();
    await expect(cards).toHaveCount(2);

    // A card moved out of what the filter shows stays until the filter changes.
    await page.locator('[data-ui="FilterPanel.textInput"][data-key="title"]').fill("会議");
    await page.locator("label").filter({ has: page.locator('[data-ui="FilterPanel.choiceCheckbox"]'), hasText: "未着手" }).click();
    await expect(cards).toHaveCount(1);
    await page.keyboard.press("Escape");
    await cards.first().dragTo(lane(page, "完了"));
    await expect(lane(page, "完了").getByTestId("ChildBoardBlock.laneCount")).toHaveText("1");
    await expect(page.getByTestId("ChildBoardBlock.board")).toHaveAttribute("aria-busy", "false");
    await expect(cards).toHaveCount(1);

    // Made the board's, for everyone: kept in the page.
    await page.getByTestId("ChildBoardBlock.setDefaultFilterButton").click();
    await expect(page.getByTestId("ChildBoardBlock.viewStatus")).toContainText("全員の既定のフィルター");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(page.getByTestId("ChildBoardBlock.noMatchStatus")).toBeVisible();
    await expect(page.getByTestId("ChildBoardBlock.viewStatus")).toHaveText("全員の既定のフィルター · 2 件中 0 件");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await openPage(page, board.id);
    await trashOpenPage(page);
  });

  test("a viewer sees the cards but can't move them", async ({ page, browser }) => {
    const board = await createPage(page, "E2E ボード 閲覧");
    await insertBoard(page);
    await page.getByTestId("ChildBoardBlock.createStatusButton").click();
    await lane(page, "未着手").getByTestId("ChildBoardBlock.addCardButton").click();
    await page.getByTestId("ChildBoardBlock.addCardInput").fill("見るだけのカード");
    await page.keyboard.press("Enter");
    await expect(lane(page, "未着手").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(1);
    // Let the block reach the server before someone else opens the page.
    await page.waitForTimeout(1500);

    const viewerContext = await browser.newContext({ storageState: authFile("viewer") });
    const viewer = await viewerContext.newPage();
    try {
      await openPage(viewer, board.id);
      const card = viewer.locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "見るだけのカード" });
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("draggable", "false");
      await expect(viewer.getByTestId("ChildBoardBlock.cardLaneSelect")).toHaveCount(0);
      await expect(viewer.getByTestId("ChildBoardBlock.addCardButton")).toHaveCount(0);
      await expect(viewer.getByTestId("ChildBoardBlock.addLaneButton")).toHaveCount(0);
    } finally {
      await viewerContext.close();
    }
    await trashOpenPage(page);
  });

  test("sub-groups: a board per value of a second column, and cards move between them", async ({ page }) => {
    await createPage(page, "E2E ボードのサブグループ");
    await insertBoard(page);
    await page.getByTestId("ChildBoardBlock.createStatusButton").click();
    await expect(lane(page, "未着手")).toBeVisible();

    // A second select column, from a child page table below the board.
    await editorBody(page).locator('.bn-block-content[data-content-type="paragraph"]').last().click();
    await page.keyboard.type("/table");
    await page.getByRole("option", { name: /子ページテーブル/ }).click();
    await page.getByTestId("ChildTableBlock.addColumn").click();
    await page.getByTestId("AddColumnForm.nameInput").fill("チーム");
    await page.getByTestId("AddColumnForm.typeSelect").selectOption("SELECT");
    await page.getByTestId("AddColumnForm.submitButton").click();
    const editor = page.getByTestId("OptionsEditor");
    await expect(async () => {
      await page.getByRole("columnheader", { name: /チーム/ }).getByTestId("ChildTableBlock.columnMenu").click();
      await expect(editor).toBeVisible({ timeout: 2000 });
    }).toPass();
    for (const name of ["開発", "営業"]) {
      await editor.getByTestId("OptionsEditor.addButton").click();
      await editor.getByTestId("OptionsEditor.nameInput").last().fill(name);
    }
    await editor.getByTestId("OptionsEditor.saveButton").click();
    await expect(editor.getByTestId("OptionsEditor.status")).toHaveText("✓ 保存しました");
    await page.keyboard.press("Escape");

    await page.getByTestId("ChildBoardBlock.subGroupBySelect").selectOption({ label: "チームごとにボードを分ける" });
    const group = (name: string) => page.getByTestId("ChildBoardBlock.subGroup").filter({ has: page.locator("summary", { hasText: name }) });
    await expect(group("開発")).toBeVisible();
    await expect(group("営業")).toBeVisible();

    // A card added in a sub-group's board gets its value.
    await group("開発").locator('[data-ui="ChildBoardBlock.lane"][aria-label="未着手"]').getByTestId("ChildBoardBlock.addCardButton").click();
    await page.getByTestId("ChildBoardBlock.addCardInput").fill("開発のタスク");
    await page.keyboard.press("Enter");
    const card = group("開発").locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "開発のタスク" });
    await expect(card).toBeVisible();
    await expect(group("開発").getByTestId("ChildBoardBlock.subGroupCount")).toHaveText("1");

    // Moved to the other sub-group with its picker.
    await card.getByTestId("ChildBoardBlock.cardSubGroupSelect").selectOption({ label: "営業" });
    await expect(group("営業").locator('[data-ui="ChildBoardBlock.card"]').filter({ hasText: "開発のタスク" })).toBeVisible();
    await expect(group("開発").locator('[data-ui="ChildBoardBlock.card"]')).toHaveCount(0);
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await trashOpenPage(page);
  });
});