import { expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, trashOpenPage } from "./helpers";

// Callouts (components/editor/callout-block.tsx): a colored box with an emoji
// and a heading, holding the blocks nested under it.
test.use({ storageState: authFile("editor") });

test("a callout holds blocks; its kind, heading and emoji are chosen, and kept", async ({ page }) => {
  const shotDir = process.env.E2E_SHOT_DIR;
  await createPage(page, "E2E コールアウト");
  await editorBody(page).click();
  await page.keyboard.type("/コールアウト");
  await page.getByRole("option", { name: /コールアウト/ }).click();

  const callout = page.getByTestId("CalloutBlock");
  await expect(callout).toBeVisible();
  // The box: the BlockNote block holding the callout and what's nested in it.
  const box = page.locator(".bn-block").filter({ has: callout }).last();
  // A note at first: the kind's emoji and name.
  await expect(callout.getByTestId("CalloutBlock.emojiButton")).toHaveText("📝");
  await expect(callout.getByTestId("CalloutBlock.titleInput")).toHaveAttribute("placeholder", "メモ");

  // The caret is in the box: what's written, and the next block, are in it.
  await page.keyboard.type("一つ目の段落");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- 箇条書き");
  await expect(box.locator(".bn-block-group [data-content-type='paragraph']")).toContainText("一つ目の段落");
  await expect(box.locator(".bn-block-group [data-content-type='bulletListItem']")).toContainText("箇条書き");

  // Another kind: its colors, emoji and name.
  const noteBackground = await box.evaluate((el) => getComputedStyle(el).backgroundColor);
  await callout.hover();
  await callout.getByTestId("CalloutBlock.kindSelect").selectOption("tip");
  await expect(callout.getByTestId("CalloutBlock.emojiButton")).toHaveText("💡");
  await expect(callout.getByTestId("CalloutBlock.titleInput")).toHaveAttribute("placeholder", "ヒント");
  await expect.poll(() => box.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(noteBackground);

  // A heading of its own.
  await callout.getByTestId("CalloutBlock.titleInput").fill("覚えておくこと");
  await callout.getByTestId("CalloutBlock.titleInput").press("Enter");

  // Any emoji, found by name.
  await callout.getByTestId("CalloutBlock.emojiButton").click();
  const picker = page.getByTestId("CalloutBlock.emojiPicker");
  await expect(picker).toBeVisible();
  await picker.getByTestId("CalloutBlock.emojiSearchInput").fill("rocket");
  await expect(picker.getByTestId("CalloutBlock.emojiItem").first()).toHaveText("🚀");
  if (shotDir) await page.screenshot({ path: `${shotDir}/callout-picker.png` });
  await picker.getByTestId("CalloutBlock.emojiItem").first().click();
  await expect(picker).toBeHidden();
  await expect(callout.getByTestId("CalloutBlock.emojiButton")).toHaveText("🚀");
  if (shotDir) await box.screenshot({ path: `${shotDir}/callout.png` });

  // All of it kept.
  await expect(page.getByTestId("PageView.status")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(callout.getByTestId("CalloutBlock.emojiButton")).toHaveText("🚀");
  await expect(callout.getByTestId("CalloutBlock.titleInput")).toHaveValue("覚えておくこと");
  await expect(callout.getByTestId("CalloutBlock.kindSelect")).toHaveValue("tip");
  await expect(box.locator(".bn-block-group")).toContainText("一つ目の段落");

  // Back to the kind's emoji.
  await callout.getByTestId("CalloutBlock.emojiButton").click();
  await page.getByTestId("CalloutBlock.emojiResetButton").click();
  await expect(callout.getByTestId("CalloutBlock.emojiButton")).toHaveText("💡");
  await trashOpenPage(page);
});
