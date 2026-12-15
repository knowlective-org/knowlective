import { expect, test, type Page } from "@playwright/test";
import { authFile, HOME_PAGE_ID } from "./accounts";
import { addPageFromTree, createPage, editorBody, openPage, trashOpenPage } from "./helpers";

// The sidebar's trees keep what was expanded when another page is opened
// (lib/sidebar-expanded.ts), not only the path to the new page.
test.use({ storageState: authFile("editor") });

const link = (page: Page, id: string) => page.locator(`[data-ui="DocTree.link"][data-id="${id}"]`);
const toggle = (page: Page, id: string) => page.locator(`[data-ui="DocTree.item"][data-id="${id}"]`).getByTestId("DocTree.toggle").first();

test("opening a page leaves the other pages expanded or collapsed as they were", async ({ page }) => {
  const parent = await createPage(page, "E2E 展開の親");
  await addPageFromTree(page, parent.id);
  await page.waitForURL((url) => !url.pathname.endsWith(`/${parent.id}`) && !url.pathname.endsWith(`/${HOME_PAGE_ID}`));
  await expect(editorBody(page)).toBeVisible();
  const child = new URL(page.url()).pathname.split("/").pop()!;
  await expect(link(page, child)).toBeVisible();

  // The home page opened from the sidebar: the parent isn't on its path, and
  // stays expanded.
  await link(page, HOME_PAGE_ID).click();
  await page.waitForURL(`**/pages/${HOME_PAGE_ID}`);
  await expect(editorBody(page)).toBeVisible();
  await expect(link(page, child)).toBeVisible();
  await expect(toggle(page, parent.id)).toHaveAttribute("aria-expanded", "true");

  // Kept after a reload too (the same tab).
  await page.reload();
  await expect(editorBody(page)).toBeVisible();
  await expect(link(page, child)).toBeVisible();

  // Collapsed, it stays collapsed when another page is opened.
  await toggle(page, parent.id).click();
  await expect(link(page, child)).toBeHidden();
  await openPage(page, HOME_PAGE_ID);
  await expect(toggle(page, parent.id)).toHaveAttribute("aria-expanded", "false");
  await expect(link(page, child)).toBeHidden();

  await openPage(page, parent.id);
  await trashOpenPage(page);
});
