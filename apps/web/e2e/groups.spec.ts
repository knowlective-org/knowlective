import { type APIRequestContext, expect, test } from "@playwright/test";
import { ACCOUNTS, authFile } from "./accounts";
import { openAdmin } from "./admin-login";
import { userWhere, withPrisma } from "./db";

// Adding members to a group in the admin console: suggestions by name or
// email address while typing, several people picked as badges, added at once.

test.use({ storageState: authFile("admin") });

const GROUP = `E2E メンバー追加 ${Date.now()}`;

test.afterAll(async () => {
  await withPrisma((prisma) => prisma.group.deleteMany({ where: { name: { startsWith: GROUP } } }));
});

test("members are found by name or email address as you type, and several are added at once", async ({ page }) => {
  const groupId = await withPrisma(async (prisma) => (await prisma.group.create({ data: { name: GROUP } })).id);
  const [editor, viewer] = await withPrisma(async (prisma) =>
    Promise.all([
      prisma.user.findUniqueOrThrow({ where: await userWhere(prisma, ACCOUNTS.editor.email), select: { id: true } }),
      prisma.user.findUniqueOrThrow({ where: await userWhere(prisma, ACCOUNTS.viewer.email), select: { id: true } }),
    ]),
  );
  await openAdmin(page, `/groups/${groupId}`);
  const search = page.getByTestId("AddMemberForm.searchInput");
  const candidate = (id: string) => page.locator(`[data-ui="AddMemberForm.candidateItem"][data-id="${id}"]`);

  // Part of a display name (case and width don't matter), picked with a click.
  await search.fill("ｅ２ｅ 編集");
  await expect(candidate(editor.id)).toContainText(ACCOUNTS.editor.email);
  await candidate(editor.id).click();
  await expect(page.locator(`[data-ui="AddMemberForm.pickedItem"][data-id="${editor.id}"]`)).toHaveText(/E2E 編集者/);
  await expect(search).toHaveValue("");

  // Part of an email address, picked with the keyboard.
  await search.pressSequentially("viewer@exa");
  await expect(candidate(viewer.id)).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByTestId("AddMemberForm.pickedItem")).toHaveCount(2);

  // Someone already picked isn't suggested again; nothing matching says so.
  await search.fill("e2e-editor");
  await expect(page.getByTestId("AddMemberForm.noCandidates")).toBeVisible();
  // Backspace on an empty box drops the last badge; × drops any.
  await search.fill("");
  await search.press("Backspace");
  await expect(page.getByTestId("AddMemberForm.pickedItem")).toHaveCount(1);
  await search.fill("閲覧者");
  await candidate(viewer.id).click();

  await page.getByTestId("AddMemberForm.submitButton").click();
  await expect(page.getByTestId("AddMemberForm.status")).toHaveText("2 人を追加しました。");
  await expect(page.getByTestId("AddMemberForm.pickedItem")).toHaveCount(0);
  await expect(page.locator(`[data-ui="AdminGroupPage.memberRow"][data-id="${editor.id}"]`)).toBeVisible();
  await expect(page.locator(`[data-ui="AdminGroupPage.memberRow"][data-id="${viewer.id}"]`)).toBeVisible();
  // Members aren't suggested any more.
  await search.fill("e2e-viewer");
  await expect(page.getByTestId("AddMemberForm.noCandidates")).toBeVisible();
  // Each addition is in the audit log.
  const logged = await withPrisma((prisma) =>
    prisma.auditLog.count({ where: { action: "group.member.add", createdAt: { gte: new Date(Date.now() - 60_000) } } }),
  );
  expect(logged).toBeGreaterThanOrEqual(2);
});

// Someone single sign-on made an account for without an email address
// (OidcSettings.allowNoEmail) is found by their name and can be added.
test("a user without an email address is found by name and added", async ({ page }) => {
  const name = `E2E アドレスなし ${Date.now()}`;
  const [groupId, userId] = await withPrisma(async (prisma) => [
    (await prisma.group.create({ data: { name: `${GROUP} アドレスなし` } })).id,
    // Never signed in with: no password works with it.
    (await prisma.user.create({ data: { name, passwordHash: "!" }, select: { id: true } })).id,
  ]);
  try {
    await openAdmin(page, `/groups/${groupId}`);
    await page.getByTestId("AddMemberForm.searchInput").fill(name);
    const candidate = page.locator(`[data-ui="AddMemberForm.candidateItem"][data-id="${userId}"]`);
    await expect(candidate).toContainText(name);
    await candidate.click();
    await page.getByTestId("AddMemberForm.submitButton").click();
    await expect(page.getByTestId("AddMemberForm.status")).toHaveText("1 人を追加しました。");
    await expect(page.locator(`[data-ui="AdminGroupPage.memberRow"][data-id="${userId}"]`)).toBeVisible();
  } finally {
    await withPrisma(async (prisma) => {
      await prisma.group.deleteMany({ where: { id: groupId } });
      await prisma.user.delete({ where: { id: userId } });
    });
  }
});

test("a user is added to several groups from the users list; only a site admin can", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const names = [`${GROUP} 一覧から1`, `${GROUP} 一覧から2`, `${GROUP} 一覧から3`];
  const [viewerId, ...groupIds] = await withPrisma(async (prisma) => {
    const viewer = await prisma.user.findUniqueOrThrow({ where: await userWhere(prisma, ACCOUNTS.viewer.email), select: { id: true } });
    const ids = [viewer.id];
    for (const name of names) ids.push((await prisma.group.create({ data: { name } })).id);
    return ids;
  });
  const memberOf = () =>
    withPrisma(async (prisma) =>
      (await prisma.groupMember.findMany({ where: { userId: viewerId, groupId: { in: groupIds } } })).map((m) => m.groupId).sort(),
    );

  // The action's id, from the request the screen makes.
  let action = "";
  page.on("request", (request) => {
    const id = request.headers()["next-action"];
    if (id && (request.postData() ?? "").startsWith(`["${viewerId}",[`)) action = id;
  });

  await openAdmin(page, "/users");
  // What's typed before the page has hydrated doesn't filter (and a click on
  // a row's menu opens nothing); type it again until the list is filtered.
  await expect(async () => {
    await page.getByTestId("FilteredTable.filterInput").fill("");
    await page.getByTestId("FilteredTable.filterInput").fill(ACCOUNTS.viewer.email);
    await expect(page.getByTestId("AdminUsersPage.userRow")).toHaveCount(1, { timeout: 2000 });
  }).toPass();
  const row = page.locator(`[data-ui="AdminUsersPage.userRow"][data-id="${viewerId}"]`);
  const checkbox = (id: string) => page.locator(`[data-ui="AddToGroupsDialog.groupCheckbox"][data-id="${id}"]`);
  const open = async () => {
    await row.getByTestId("RowMenu.toggle").click();
    await page.getByTestId("RowMenu.addToGroupsItem").click();
    await expect(page.getByTestId("AddToGroupsDialog.filterInput")).toBeVisible();
  };
  await open();
  await expect(page.getByTestId("AddToGroupsDialog.submitButton")).toBeDisabled();
  // Filtered by name; what's ticked stays ticked under another filter.
  await page.getByTestId("AddToGroupsDialog.filterInput").fill(names[0]);
  await expect(page.getByTestId("AddToGroupsDialog.groupItem")).toHaveCount(1);
  await checkbox(groupIds[0]).check();
  await page.getByTestId("AddToGroupsDialog.filterInput").fill(names[1]);
  await checkbox(groupIds[1]).check();
  await page.getByTestId("AddToGroupsDialog.submitButton").click();
  await expect(page.getByTestId("AddToGroupsDialog")).toHaveCount(0);
  // The list shows them, still filtered.
  await expect(row).toContainText(names[0]);
  await expect(row).toContainText(names[1]);
  await expect(page.getByTestId("FilteredTable.filterInput")).toHaveValue(ACCOUNTS.viewer.email);
  expect(await memberOf()).toEqual([groupIds[0], groupIds[1]].sort());
  const logged = await withPrisma((prisma) =>
    prisma.auditLog.count({ where: { action: "group.member.add", createdAt: { gte: new Date(Date.now() - 60_000) } } }),
  );
  expect(logged).toBeGreaterThanOrEqual(2);

  // Groups they're in aren't offered again.
  await open();
  await expect(checkbox(groupIds[2])).toBeVisible();
  await expect(checkbox(groupIds[0])).toHaveCount(0);
  await page.getByTestId("AddToGroupsDialog.cancelButton").click();
  await expect(page.getByTestId("AddToGroupsDialog")).toHaveCount(0);

  // Called directly: refused for an auditor (who sees the console read-only),
  // and the same request works for the site admin.
  expect(action).not.toBe("");
  const call = (request: APIRequestContext) =>
    request.post("admin/users", {
      headers: {
        Origin: new URL(baseURL!).origin,
        "Next-Action": action,
        Accept: "text/x-component",
        "Content-Type": "text/plain;charset=UTF-8",
      },
      data: JSON.stringify([viewerId, [groupIds[2]]]),
      maxRedirects: 0,
    });
  const context = await browser.newContext();
  try {
    const auditor = await context.newPage();
    await openAdmin(auditor, "/users", "auditor");
    await call(auditor.request);
    expect(await memberOf()).toHaveLength(2);
  } finally {
    await context.close();
  }
  await call(page.request);
  expect(await memberOf()).toHaveLength(3);
});
