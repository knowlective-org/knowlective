import { expect, test } from "@playwright/test";
import { loadDataKey, sealEmail } from "shared";
import { ACCOUNTS, authFile } from "./accounts";
import { userWhere, withPrisma } from "./db";
import { openAdmin } from "./admin-login";
import { startMailCapture } from "./mail-capture";

// The account screen's name and email address. Mail goes to a capture
// server; every test puts the account back as it was.

const NEW_EMAIL = "e2e-editor-new@example.com";

async function editorRow() {
  return withPrisma(async (prisma) =>
    prisma.user.findUniqueOrThrow({ where: await userWhere(prisma, ACCOUNTS.editor.email), select: { id: true, name: true } }),
  );
}

test.use({ storageState: authFile("editor") });

test.describe("Name and email address", () => {
  let original: { id: string; name: string | null };

  test.beforeAll(async () => {
    original = await editorRow();
  });

  test.afterEach(async () => {
    await withPrisma(async (prisma) => {
      const key = await loadDataKey(prisma);
      await prisma.user.update({
        where: { id: original.id },
        data: { name: original.name, oidcIssuer: null, oidcSubject: null, ...sealEmail(key, ACCOUNTS.editor.email) },
      });
      await prisma.emailChangeRequest.deleteMany({ where: { userId: original.id } });
      await prisma.emailCode.deleteMany({ where: { userId: original.id } });
      await prisma.adminEmailChange.deleteMany({ where: { userId: original.id } });
    });
  });

  test("the name is changed on the account screen", async ({ page }) => {
    await page.goto("account");
    await page.getByTestId("ProfileSection.nameInput").fill("E2E 新しい名前");
    await page.getByTestId("ProfileSection.nameSubmitButton").click();
    await expect(page.getByTestId("ProfileSection.nameStatus")).toHaveText("保存しました。");
    await page.reload();
    await expect(page.getByTestId("ProfileSection.nameInput")).toHaveValue("E2E 新しい名前");
  });

  test("a single sign-on account keeps its name unless the admin console allows changing it (and doesn't sync it)", async ({ page, browser }) => {
    await withPrisma((prisma) =>
      prisma.user.update({ where: { id: original.id }, data: { oidcIssuer: "https://idp.example.com", oidcSubject: "e2e-sub" } }),
    );
    const previous = await withPrisma((prisma) =>
      prisma.oidcSettings.findUnique({ where: { id: 1 }, select: { allowNameChange: true, syncName: true } }),
    );
    const set = (allowNameChange: boolean, syncName: boolean) =>
      withPrisma((prisma) =>
        prisma.oidcSettings.upsert({
          where: { id: 1 },
          create: { id: 1, enabled: false, issuer: "", clientId: "", clientSecretEnc: new Uint8Array(), buttonLabel: "", allowNameChange, syncName },
          update: { allowNameChange, syncName },
        }),
      );
    try {
      await set(false, false);
      await page.goto("account");
      await expect(page.getByTestId("ProfileSection.nameLocked")).toBeVisible();
      await expect(page.getByTestId("ProfileSection.nameInput")).toHaveCount(0);

      // Allowed, but the name is set again at every sign-in: still locked.
      await set(true, true);
      await page.reload();
      await expect(page.getByTestId("ProfileSection.nameLocked")).toBeVisible();

      await set(true, false);
      await page.reload();
      await expect(page.getByTestId("ProfileSection.nameInput")).toBeVisible();

      // The admin console: while the name is synced, "allow changing it" is
      // off-limits and says why, and its value is still sent as it is.
      await set(true, true);
      const admin = await browser.newContext({ storageState: authFile("admin") });
      try {
        const adminPage = await admin.newPage();
        await openAdmin(adminPage, "/users");
        // The settings show while single sign-on is on (not saved here).
        await adminPage.getByTestId("OidcSettingsForm.enabled").check();
        const allow = adminPage.getByTestId("OidcSettingsForm.allowNameChange");
        await expect(allow).toBeDisabled();
        await expect(allow).toBeChecked();
        await expect(adminPage.getByTestId("OidcSettingsForm.allowNameChangeBlocked")).toBeVisible();
        const sent = () =>
          adminPage.evaluate(() => new FormData(document.querySelector<HTMLFormElement>('[data-ui="OidcSettingsForm"]')!).getAll("allowNameChange"));
        expect(await sent()).toEqual(["on"]);
        await adminPage.getByTestId("OidcSettingsForm.syncName").uncheck();
        await expect(allow).toBeEnabled();
        await expect(adminPage.getByTestId("OidcSettingsForm.allowNameChangeBlocked")).toHaveCount(0);
        expect(await sent()).toEqual(["on"]);
      } finally {
        await admin.close();
      }
    } finally {
      await withPrisma(async (prisma) => {
        if (previous) await prisma.oidcSettings.update({ where: { id: 1 }, data: previous });
        else await prisma.oidcSettings.deleteMany({});
      });
    }
  });

  test("a single sign-on account changes its email address at once when the admin console allows it", async ({ page }) => {
    await withPrisma((prisma) =>
      prisma.user.update({ where: { id: original.id }, data: { oidcIssuer: "https://idp.example.com", oidcSubject: "e2e-sub" } }),
    );
    const previous = await withPrisma((prisma) =>
      prisma.oidcSettings.findUnique({ where: { id: 1 }, select: { allowEmailChangeUnconfirmed: true } }),
    );
    const set = (allowEmailChangeUnconfirmed: boolean) =>
      withPrisma((prisma) =>
        prisma.oidcSettings.upsert({
          where: { id: 1 },
          create: { id: 1, enabled: false, issuer: "", clientId: "", clientSecretEnc: new Uint8Array(), buttonLabel: "", allowEmailChangeUnconfirmed },
          update: { allowEmailChangeUnconfirmed },
        }),
      );
    // Mail set up, so "off" offers the confirmed change, and the old address is told.
    const mail = await startMailCapture();
    try {
      // Off: the confirmed change (a code first).
      await set(false);
      await page.goto("account");
      await page.getByTestId("ProfileSection.changeEmailButton").click();
      await expect(page.getByTestId("ProfileSection.sendCodeButton")).toBeVisible();
      await expect(page.getByTestId("ProfileSection.changeNowButton")).toHaveCount(0);

      await set(true);
      await page.reload();
      await page.getByTestId("ProfileSection.changeEmailButton").click();
      await expect(page.getByTestId("ProfileSection.sendCodeButton")).toHaveCount(0);
      // Another account's address can't be taken.
      await page.getByTestId("ProfileSection.newEmailInput").fill(ACCOUNTS.viewer.email);
      await page.getByTestId("ProfileSection.changeNowButton").click();
      await expect(page.getByTestId("ProfileSection.emailError")).toContainText("このメールアドレスは使えません");
      // Any other address: changed at once; the old address is told.
      const notice = mail.next(ACCOUNTS.editor.email);
      await page.getByTestId("ProfileSection.newEmailInput").fill(NEW_EMAIL);
      await page.getByTestId("ProfileSection.changeNowButton").click();
      await expect(page.getByTestId("ProfileSection.emailChangedStatus")).toContainText(NEW_EMAIL);
      expect((await notice).text).toContain(NEW_EMAIL);
      await page.reload();
      await expect(page.getByTestId("AccountPage.email")).toHaveText(NEW_EMAIL);
      const logged = await withPrisma((prisma) =>
        prisma.auditLog.count({ where: { action: "user.email.change", createdAt: { gte: new Date(Date.now() - 60_000) } } }),
      );
      expect(logged).toBeGreaterThanOrEqual(1);

      // Not for accounts that aren't linked to single sign-on.
      await withPrisma((prisma) => prisma.user.update({ where: { id: original.id }, data: { oidcIssuer: null, oidcSubject: null } }));
      await page.reload();
      await page.getByTestId("ProfileSection.changeEmailButton").click();
      await expect(page.getByTestId("ProfileSection.changeNowButton")).toHaveCount(0);
    } finally {
      await mail.close();
      await withPrisma(async (prisma) => {
        if (previous) await prisma.oidcSettings.update({ where: { id: 1 }, data: previous });
        else await prisma.oidcSettings.deleteMany({});
      });
    }
  });

  test("the email address changes after a code to the current one and a link to the new one", async ({ page }) => {
    const mail = await startMailCapture();
    try {
      await page.goto("account");
      await page.getByTestId("ProfileSection.changeEmailButton").click();
      await page.getByTestId("ProfileSection.newEmailInput").fill(NEW_EMAIL);
      // Confirmed with a code to the current address (no passkey here).
      const codeMail = mail.next(ACCOUNTS.editor.email);
      await page.getByTestId("ProfileSection.sendCodeButton").click();
      const code = /^(\d{6})$/m.exec((await codeMail).text)![1];
      await page.getByTestId("ProfileSection.codeInput").fill(code);
      const linkMail = mail.next(NEW_EMAIL);
      await page.getByTestId("ProfileSection.codeButton").click();
      await expect(page.getByTestId("ProfileSection.linkStatus")).toContainText(NEW_EMAIL);
      // Nothing changed yet.
      await page.reload();
      await expect(page.getByTestId("AccountPage.email")).toHaveText(ACCOUNTS.editor.email);

      // The link: opening it shows the change; the button makes it.
      const link = /https?:\/\/\S+\/email-change\/\S+/.exec((await linkMail).text)![0];
      const notice = mail.next(ACCOUNTS.editor.email);
      await page.goto(link);
      await expect(page.getByTestId("EmailChangePage.summary")).toContainText(NEW_EMAIL);
      await page.getByTestId("ConfirmEmailChangeForm.submitButton").click();
      await expect(page.getByTestId("ConfirmEmailChangeForm.done")).toContainText(NEW_EMAIL);
      // The old address is told.
      expect((await notice).text).toContain(NEW_EMAIL);
      await page.goto("account");
      await expect(page.getByTestId("AccountPage.email")).toHaveText(NEW_EMAIL);

      // The link works once.
      await page.goto(link);
      await expect(page.getByTestId("EmailChangePage.invalid")).toBeVisible();
    } finally {
      await mail.close();
    }
  });

  test("an address already in use isn't revealed on the screen: the mail says so", async ({ page }) => {
    const mail = await startMailCapture();
    try {
      await page.goto("account");
      await page.getByTestId("ProfileSection.changeEmailButton").click();
      await page.getByTestId("ProfileSection.newEmailInput").fill(ACCOUNTS.viewer.email);
      const codeMail = mail.next(ACCOUNTS.editor.email);
      await page.getByTestId("ProfileSection.sendCodeButton").click();
      await page.getByTestId("ProfileSection.codeInput").fill(/^(\d{6})$/m.exec((await codeMail).text)![1]);
      const inUse = mail.next(ACCOUNTS.viewer.email);
      await page.getByTestId("ProfileSection.codeButton").click();
      // Looks like any other request…
      await expect(page.getByTestId("ProfileSection.linkStatus")).toContainText(ACCOUNTS.viewer.email);
      // …but no link went out, and nothing changes.
      expect((await inUse).text).not.toMatch(/email-change\//);
      await page.reload();
      await expect(page.getByTestId("AccountPage.email")).toHaveText(ACCOUNTS.editor.email);
    } finally {
      await mail.close();
    }
  });

  test("an admin asks to change the address: it changes when the user enters the code mailed to the new one", async ({ page, browser, baseURL }) => {
    const mail = await startMailCapture();
    const adminContext = await browser.newContext({ storageState: authFile("admin") });
    const auditorContext = await browser.newContext({ storageState: authFile("auditor") });
    try {
      const admin = await adminContext.newPage();
      await openAdmin(admin, `/users/${original.id}/email`);
      await expect(admin.getByTestId("AdminEmailChangePage.currentEmail")).toHaveText(ACCOUNTS.editor.email);

      // Another account's address: the admin is told.
      await admin.getByTestId("AdminEmailChangeForm.newEmailInput").fill(ACCOUNTS.viewer.email);
      await admin.getByTestId("AdminEmailChangeForm.submitButton").click();
      await expect(admin.getByTestId("AdminEmailChangeForm.error")).toContainText("ほかのアカウント");

      const codeMail = mail.next(NEW_EMAIL);
      await admin.getByTestId("AdminEmailChangeForm.newEmailInput").fill(NEW_EMAIL);
      await admin.getByTestId("AdminEmailChangeForm.submitButton").click();
      await expect(admin.getByTestId("AdminEmailChangeForm.status")).toContainText(NEW_EMAIL);
      const { text } = await codeMail;
      expect(text).toMatch(/\/account$/m);
      const code = /^(\d{6})$/m.exec(text)![1];
      await admin.reload();
      await expect(admin.getByTestId("AdminEmailChangePage.pendingStatus")).toContainText(NEW_EMAIL);

      // An auditor (read-only in the admin console) can't open the page, nor
      // cancel the request by posting the action directly.
      const auditor = await auditorContext.newPage();
      await openAdmin(auditor, `/users/${original.id}/email`, "auditor");
      await expect(auditor.getByTestId("AdminEmailChangePage")).toHaveCount(0);
      const action = (await admin.locator('[data-ui="CancelEmailChangeForm"] input[name^="$ACTION_ID_"]').getAttribute("name"))!;
      await auditor.request.post(`admin/users/${original.id}/email`, {
        headers: { Origin: new URL(baseURL!).origin },
        multipart: { [action]: "", userId: original.id },
        maxRedirects: 0,
      });
      await admin.reload();
      await expect(admin.getByTestId("AdminEmailChangePage.pendingStatus")).toContainText(NEW_EMAIL);

      // Nothing changes until the user enters the code.
      await page.goto("account");
      await expect(page.getByTestId("AccountPage.email")).toHaveText(ACCOUNTS.editor.email);
      await expect(page.getByTestId("AdminEmailChange.lead")).toContainText(NEW_EMAIL);
      await page.getByTestId("AdminEmailChange.codeInput").fill(code === "000000" ? "111111" : "000000");
      await page.getByTestId("AdminEmailChange.confirmButton").click();
      await expect(page.getByTestId("AdminEmailChange.error")).toContainText("コードが違います");
      await expect(page.getByTestId("AccountPage.email")).toHaveText(ACCOUNTS.editor.email);

      const notice = mail.next(ACCOUNTS.editor.email);
      await page.getByTestId("AdminEmailChange.codeInput").fill(code);
      await page.getByTestId("AdminEmailChange.confirmButton").click();
      await expect(page.getByTestId("AccountPage.email")).toHaveText(NEW_EMAIL);
      await expect(page.getByTestId("AdminEmailChange")).toHaveCount(0);
      // The old address is told.
      expect((await notice).text).toContain(NEW_EMAIL);

      await admin.reload();
      await expect(admin.getByTestId("AdminEmailChangePage.currentEmail")).toHaveText(NEW_EMAIL);
      await expect(admin.getByTestId("AdminEmailChangePage.pendingStatus")).toHaveCount(0);
    } finally {
      await adminContext.close();
      await auditorContext.close();
      await mail.close();
    }
  });

  test("the user can turn down an admin's change, and the admin can cancel it", async ({ page, browser }) => {
    const mail = await startMailCapture();
    const adminContext = await browser.newContext({ storageState: authFile("admin") });
    try {
      const admin = await adminContext.newPage();
      const ask = async () => {
        await openAdmin(admin, `/users/${original.id}/email`);
        const sent = mail.next(NEW_EMAIL);
        await admin.getByTestId("AdminEmailChangeForm.newEmailInput").fill(NEW_EMAIL);
        await admin.getByTestId("AdminEmailChangeForm.submitButton").click();
        await expect(admin.getByTestId("AdminEmailChangeForm.status")).toContainText(NEW_EMAIL);
        await sent;
      };

      // Turned down by the user.
      await ask();
      await page.goto("account");
      await page.getByTestId("AdminEmailChange.declineButton").click();
      await page.getByTestId("AppDialog.confirmButton").click();
      await expect(page.getByTestId("AdminEmailChange")).toHaveCount(0);
      await admin.reload();
      await expect(admin.getByTestId("AdminEmailChangePage.pendingStatus")).toHaveCount(0);

      // Cancelled by the admin.
      await ask();
      await admin.reload();
      await admin.getByTestId("CancelEmailChangeForm.cancelButton").click();
      await admin.getByTestId("AppDialog.confirmButton").click();
      await expect(admin.getByTestId("AdminEmailChangePage.pendingStatus")).toHaveCount(0);
      await page.reload();
      await expect(page.getByTestId("AdminEmailChange")).toHaveCount(0);
      await expect(page.getByTestId("AccountPage.email")).toHaveText(ACCOUNTS.editor.email);
    } finally {
      await adminContext.close();
      await mail.close();
    }
  });
});
