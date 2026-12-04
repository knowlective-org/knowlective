import { expect, test } from "@playwright/test";
import { openAdmin } from "./admin-login";
import { withPrisma } from "./db";

// File storage signed in to with an IAM role instead of a key (/admin/files,
// lib/storage-auth.ts): no key is stored, and going back to keys asks for a
// new secret. Not connected to AWS: the storage settings in use before the
// test are put back afterwards.

test("file storage with an IAM role keeps no key, and keys need a new secret again", async ({ page }) => {
  const before = await withPrisma((prisma) => prisma.storageSettings.findUnique({ where: { id: 1 } }));
  try {
    await openAdmin(page, "/files");
    const form = page.getByTestId("StorageSettingsForm.settingsForm");
    const method = form.getByTestId("StorageSettingsForm.authMethodSelect");

    // With a role, no key fields, and what the role needs is said.
    await method.selectOption("INSTANCE");
    await expect(form.getByTestId("StorageSettingsForm.accessKeyIdInput")).toHaveCount(0);
    await expect(form.getByTestId("StorageSettingsForm.secretAccessKeyInput")).toHaveCount(0);
    await expect(form.getByTestId("StorageSettingsForm.authMethodNote")).toContainText("ホップ制限");

    await form.getByTestId("StorageSettingsForm.endpointInput").fill("https://s3.ap-northeast-1.amazonaws.com");
    await form.getByTestId("StorageSettingsForm.bucketInput").fill("knowlective-e2e-role");
    await form.getByTestId("StorageSettingsForm.forcePathStyleCheckbox").uncheck();
    await form.getByTestId("StorageSettingsForm.saveButton").click();
    // Files already attached elsewhere: confirm they were moved (they weren't; put back below).
    const confirm = form.getByTestId("StorageSettingsForm.confirmMigratedCheckbox");
    const status = form.getByTestId("StorageSettingsForm.status");
    await expect(confirm.or(status.getByText("保存しました"))).toBeVisible();
    if (await confirm.isVisible()) {
      await confirm.check();
      await form.getByTestId("StorageSettingsForm.saveButton").click();
    }
    await expect(status).toContainText("保存しました");

    const saved = await withPrisma((prisma) => prisma.storageSettings.findUniqueOrThrow({ where: { id: 1 } }));
    expect(saved.authMethod).toBe("INSTANCE");
    expect(saved.accessKeyId).toBe("");
    expect(saved.secretAccessKeyEnc).toBeNull();

    await page.reload();
    await expect(method).toHaveValue("INSTANCE");

    // Back to keys: no secret is stored, so one has to be entered.
    await method.selectOption("KEYS");
    await expect(form.getByTestId("StorageSettingsForm.secretAccessKeyInput")).toHaveAttribute("required", "");
  } finally {
    await withPrisma(async (prisma) => {
      await prisma.storageSettings.deleteMany({});
      if (before) await prisma.storageSettings.create({ data: before });
    });
  }
});
