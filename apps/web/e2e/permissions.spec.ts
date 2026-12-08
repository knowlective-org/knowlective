import { expect, test } from "@playwright/test";
import { HOME_PAGE_ID, authFile } from "./accounts";
import { editorBody, expectPageUnavailable, openPage } from "./helpers";

test.describe("Permissions", () => {
  test.describe("View only", () => {
    test.use({ storageState: authFile("viewer") });

    test("can read a page but not edit it or add child pages", async ({ page }) => {
      await openPage(page, HOME_PAGE_ID);
      await expect(page.getByTestId("PageView.readOnlyBadge")).toBeVisible();
      await expect(editorBody(page)).toHaveAttribute("contenteditable", "false");
      await expect(page.getByTestId("TitleField")).toHaveAttribute("readonly", "");
      await expect(page.locator(`[data-ui="AddPageMenu.toggleButton"][data-id="${HOME_PAGE_ID}"]`)).toHaveCount(0);
    });
  });

  test.describe("Users without access", () => {
    test.use({ storageState: authFile("outsider") });

    test("opening the page sends them to their own page with a notice, and it isn't in the sidebar", async ({ page }) => {
      await expectPageUnavailable(page, `pages/${HOME_PAGE_ID}`);
      await page.goto("./");
      await expect(page.locator(`[data-ui="DocTree.link"][data-id="${HOME_PAGE_ID}"]`)).toHaveCount(0);
    });
  });
});