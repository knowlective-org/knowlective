import { expect, test } from "@playwright/test";
import { ACCOUNTS, PASSWORD, authFile } from "./accounts";
import { freshAdminCode, openAdmin } from "./admin-login";
import { withPrisma } from "./db";

test.describe("Admin console", () => {
  test("a site admin logs in with a password, then an authenticator code", async ({ page }) => {
    await page.goto("admin");
    await expect(page).toHaveURL(/\/admin\/login/);
    await expect(page.getByTestId("AdminLoginPage.appLink")).toBeVisible();

    await page.getByTestId("AccountLoginForm.emailInput").fill(ACCOUNTS.admin.email);
    await page.getByTestId("AccountLoginForm.passwordInput").fill(PASSWORD);
    await page.getByTestId("AccountLoginForm.submitButton").click();

    await expect(page).toHaveURL(/\/admin\/login\/verify/);
    await page.getByTestId("CodeField.input").fill(await freshAdminCode());
    await page.getByTestId("VerifyCodeForm.submitButton").click();
    await page.waitForURL((url) => url.pathname.endsWith("/admin"));

    // Users: the test accounts are listed.
    await page.getByTestId("AdminSidebar.navLink").filter({ hasText: "ユーザー" }).click();
    await expect(page.getByTestId("AdminUsersPage.userRow").filter({ hasText: ACCOUNTS.editor.email })).toBeVisible();

    // Overview: the link preview settings, on and public-only by default.
    await page.getByTestId("AdminSidebar.navLink").filter({ hasText: "概要" }).click();
    await expect(page.getByTestId("LinkPreviewSettingsForm.enabledCheckbox")).toBeChecked();
    await expect(page.getByTestId("LinkPreviewSettingsForm.allowPrivateCheckbox")).not.toBeChecked();
    // Saving: allow the intranet, check it's kept, and put it back.
    const allowPrivate = page.getByTestId("LinkPreviewSettingsForm.allowPrivateCheckbox");
    const status = page.getByTestId("LinkPreviewSettingsForm.status");
    await allowPrivate.check();
    await page.getByTestId("LinkPreviewSettingsForm.submitButton").click();
    await expect(status).toHaveText("保存しました。");
    await page.reload();
    await expect(allowPrivate).toBeChecked();
    await allowPrivate.uncheck();
    await page.getByTestId("LinkPreviewSettingsForm.submitButton").click();
    await expect(status).toHaveText("保存しました。");
    await page.reload();
    await expect(allowPrivate).not.toBeChecked();

    // Files: adding files can be turned off (and back on).
    await page.getByTestId("AdminSidebar.navLink").filter({ hasText: "ファイル" }).click();
    const uploads = page.getByTestId("UploadsEnabledForm.enabledCheckbox");
    await expect(uploads).toBeChecked();
    await uploads.uncheck();
    await page.getByTestId("UploadsEnabledForm.submitButton").click();
    await expect(page.getByTestId("UploadsEnabledForm.status")).toHaveText("保存しました。");
    await page.reload();
    await expect(uploads).not.toBeChecked();
    await uploads.check();
    await page.getByTestId("UploadsEnabledForm.submitButton").click();
    await expect(page.getByTestId("UploadsEnabledForm.status")).toHaveText("保存しました。");
    await page.reload();
    await expect(uploads).toBeChecked();

    // The allowed extensions are shown as tags, and adding one works.
    await expect(page.locator('[data-ui="UploadTypesForm.extensionItem"][data-id="pdf"]')).toBeVisible();
    await page.getByTestId("UploadTypesForm.extensionInput").fill("e2etest,");
    await expect(page.locator('[data-ui="UploadTypesForm.extensionItem"][data-id="e2etest"]')).toBeVisible();
    // Removed again without saving.
    await page.locator('[data-ui="UploadTypesForm.removeButton"][data-id="e2etest"]').click();
    await expect(page.locator('[data-ui="UploadTypesForm.extensionItem"][data-id="e2etest"]')).toHaveCount(0);
  });

  test.describe("Regular users", () => {
    test.use({ storageState: authFile("editor") });

    test("an account that isn't an admin can't get in, even with the right password", async ({ page }) => {
      await page.goto("admin/login");
      await page.getByTestId("AccountLoginForm.emailInput").fill(ACCOUNTS.editor.email);
      await page.getByTestId("AccountLoginForm.passwordInput").fill(PASSWORD);
      await page.getByTestId("AccountLoginForm.submitButton").click();
      await expect(page.getByTestId("AccountLoginForm.error")).not.toBeEmpty();
      await expect(page).toHaveURL(/\/admin\/login/);
    });
  });
});
test("the admin groups list is filtered by name and paged by 20 without navigating", async ({ page }) => {
  const prefix = "E2E ページ送り";
  const ids = await withPrisma(async (prisma) => {
    await prisma.group.deleteMany({ where: { name: { startsWith: prefix } } });
    return Promise.all(
      Array.from({ length: 21 }, (_, i) =>
        prisma.group.create({ data: { name: `${prefix} ${String(i + 1).padStart(2, "0")}` }, select: { id: true } }).then((g) => g.id),
      ),
    );
  });
  try {
    await openAdmin(page, "/groups");
    const rows = page.getByTestId("AdminGroupsPage.groupRow");
    const filter = page.getByTestId("FilteredTable.filterInput");
    await filter.fill(prefix);
    await expect(rows).toHaveCount(20);
    await expect(page.getByTestId("FilteredTable.status")).toContainText("中 21 件");
    const url = page.url();
    await page.getByTestId("Pagination.nextLink").click();
    await expect(rows).toHaveCount(1);
    expect(page.url()).toBe(url);
    // A narrower filter starts again from the first page.
    await filter.fill(`${prefix} 07`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(`${prefix} 07`);
    await filter.fill("一致しない名前の例");
    await expect(page.getByTestId("FilteredTable.empty")).toBeVisible();
  } finally {
    await withPrisma((prisma) => prisma.group.deleteMany({ where: { id: { in: ids } } }));
  }
});
