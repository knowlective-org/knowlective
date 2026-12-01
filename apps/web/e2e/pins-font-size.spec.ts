import { type Locator, type Page, expect, test } from "@playwright/test";
import { createKnowledgeRoot } from "shared";
import { ACCOUNTS, HOME_PAGE_ID, authFile } from "./accounts";
import { userWhere, withPrisma } from "./db";
import { editorBody, openPage } from "./helpers";

// One's own settings of how the app looks: the pages pinned at the top of the
// sidebar (User.pinnedPageIds) and the text size (User.fontScale).

test.use({ storageState: authFile("editor") });

// Put back as they were, whatever a test did.
test.afterEach(() =>
  withPrisma(async (prisma) => {
    for (const account of [ACCOUNTS.editor, ACCOUNTS.viewer]) {
      await prisma.user.updateMany({ where: await userWhere(prisma, account.email), data: { pinnedPageIds: [], fontScale: 100 } });
    }
  }),
);

const savedUser = () =>
  withPrisma(async (prisma) =>
    prisma.user.findFirstOrThrow({
      where: await userWhere(prisma, ACCOUNTS.editor.email),
      select: { pinnedPageIds: true, fontScale: true },
    }),
  );

const byId = (page: Page, name: string, id: string) => page.locator(`[data-ui="${name}"][data-id="${id}"]`);
const fontSize = (locator: Locator) => locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

// A knowledge root the editors can edit, with pages in it.
async function makeRoot(stamp: number, titles: string[]) {
  return withPrisma(async (prisma) => {
    const editor = await prisma.user.findFirstOrThrow({ where: await userWhere(prisma, ACCOUNTS.editor.email), select: { id: true } });
    const editors = await prisma.group.findFirstOrThrow({ where: { name: "E2E 編集" }, select: { id: true } });
    return prisma.$transaction(async (tx) => {
      const root = await createKnowledgeRoot(tx, { title: `E2E ピン ${stamp}`, createdById: editor.id });
      const grant = await tx.pageGrant.create({ data: { pageId: root.rootPageId, groupId: editors.id, access: "EDIT" }, select: { id: true } });
      const ids: string[] = [];
      for (const [sortOrder, title] of titles.entries()) {
        const page = await tx.page.create({
          data: { title, rootId: root.rootId, parentId: root.rootPageId, createdById: editor.id, sortOrder },
          select: { id: true },
        });
        ids.push(page.id);
      }
      return { rootId: root.rootId, rootPageId: root.rootPageId, grantId: grant.id, ids };
    });
  });
}

const deleteRoot = (rootId: string) =>
  withPrisma((prisma) => prisma.knowledgeRoot.update({ where: { id: rootId }, data: { deletedAt: new Date() } }));

test("pages are pinned from the tree and from the page, reordered and unpinned, for oneself only", async ({ page, browser }) => {
  const stamp = Date.now();
  const root = await makeRoot(stamp, [`E2E ピンA ${stamp}`, `E2E ピンB ${stamp}`]);
  const [a, b] = root.ids;
  const links = page.getByTestId("PinnedPages.link");
  try {
    await openPage(page, a);
    await expect(page.getByTestId("PinnedPages")).toHaveCount(0);

    // On the page, beside Follow.
    const pageButton = page.getByTestId("PageView.pinButton");
    await expect(pageButton).toHaveAttribute("aria-pressed", "false");
    await pageButton.click();
    await expect(pageButton).toHaveAttribute("aria-pressed", "true");
    await expect(links).toHaveText([`E2E ピンA ${stamp}`]);

    // In the tree, shown when the row is pointed at; the new one goes last.
    const treeButton = byId(page, "DocTree.pinButton", b);
    await expect(treeButton).toHaveCSS("opacity", "0");
    await byId(page, "DocTree.link", b).hover();
    await expect(treeButton).toHaveCSS("opacity", "1");
    await treeButton.click();
    await expect(links).toHaveText([`E2E ピンA ${stamp}`, `E2E ピンB ${stamp}`]);
    await expect(treeButton).toHaveAttribute("aria-pressed", "true");
    // It stays in its place in the tree.
    await expect(byId(page, "DocTree.link", b)).toBeVisible();

    // Dragged, then with the keyboard; saved.
    await byId(page, "PinnedPages.row", b).dragTo(byId(page, "PinnedPages.row", a), { targetPosition: { x: 60, y: 3 } });
    await expect(links).toHaveText([`E2E ピンB ${stamp}`, `E2E ピンA ${stamp}`]);
    await expect.poll(async () => (await savedUser()).pinnedPageIds).toEqual([b, a]);
    await byId(page, "PinnedPages.link", b).focus();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(links).toHaveText([`E2E ピンA ${stamp}`, `E2E ピンB ${stamp}`]);
    await expect.poll(async () => (await savedUser()).pinnedPageIds).toEqual([a, b]);
    await page.reload();
    await expect(links).toHaveText([`E2E ピンA ${stamp}`, `E2E ピンB ${stamp}`]);

    // A pinned page opens from there.
    await byId(page, "PinnedPages.link", b).click();
    await page.waitForURL(`**/pages/${b}`);
    await expect(byId(page, "PinnedPages.link", b)).toHaveAttribute("aria-current", "page");

    // Nobody else's sidebar has them.
    const other = await browser.newContext({ storageState: authFile("viewer") });
    try {
      const viewer = await other.newPage();
      await openPage(viewer, HOME_PAGE_ID);
      await expect(viewer.getByTestId("PageView.pinButton")).toHaveAttribute("aria-pressed", "false");
      await expect(viewer.getByTestId("PinnedPages")).toHaveCount(0);
    } finally {
      await other.close();
    }

    // Unpinned from the list.
    await byId(page, "PinnedPages.row", a).hover();
    await byId(page, "PinnedPages.unpinButton", a).click();
    await expect(links).toHaveText([`E2E ピンB ${stamp}`]);

    // A page that can't be opened any more isn't listed, and comes back with the access.
    await withPrisma((prisma) => prisma.pageGrant.update({ where: { id: root.grantId }, data: { access: "NONE" } }));
    await openPage(page, HOME_PAGE_ID);
    await expect(page.getByTestId("PinnedPages")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(`E2E ピンB ${stamp}`);
    await withPrisma((prisma) => prisma.pageGrant.update({ where: { id: root.grantId }, data: { access: "EDIT" } }));
    await page.reload();
    await expect(links).toHaveText([`E2E ピンB ${stamp}`]);
  } finally {
    await deleteRoot(root.rootId);
  }
});

test("a page one can't open can't be pinned", async ({ page, browser }) => {
  const stamp = Date.now();
  const root = await makeRoot(stamp, [`E2E 非公開 ${stamp}`]);
  try {
    await openPage(page, root.ids[0]);
    const request = page.waitForRequest((r) => !!r.headers()["next-action"] && r.postData() === JSON.stringify([root.ids[0], true]));
    await page.getByTestId("PageView.pinButton").click();
    const action = (await request).headers()["next-action"];
    await expect(page.getByTestId("PageView.pinButton")).toHaveAttribute("aria-pressed", "true");

    const other = await browser.newContext({ storageState: authFile("viewer") });
    try {
      const url = new URL(`pages/${HOME_PAGE_ID}`, test.info().project.use.baseURL);
      const call = (pageId: string) =>
        other.request.post(url.href, {
          headers: { Origin: url.origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
          data: JSON.stringify([pageId, true]),
        });
      const pinned = () =>
        withPrisma(async (prisma) =>
          prisma.user.findFirstOrThrow({ where: await userWhere(prisma, ACCOUNTS.viewer.email), select: { pinnedPageIds: true } }),
        ).then((u) => u.pinnedPageIds);
      await call(root.ids[0]);
      expect(await pinned()).toEqual([]);
      // (The same request works for a page they can open.)
      await call(HOME_PAGE_ID);
      expect(await pinned()).toEqual([HOME_PAGE_ID]);
    } finally {
      await other.close();
    }
  } finally {
    await deleteRoot(root.rootId);
  }
});

test("the text size is tried out at once, kept only when saved, and not applied to whiteboards or print", async ({ page }) => {
  // Pinned: the way to a page from the account screen, where the trees are closed.
  await withPrisma(async (prisma) =>
    prisma.user.updateMany({ where: await userWhere(prisma, ACCOUNTS.editor.email), data: { pinnedPageIds: [HOME_PAGE_ID] } }),
  );
  await page.goto("account");
  const note = page.getByTestId("SidebarForm").locator("label").first();
  const percent = page.getByTestId("FontSizeForm.percentInput");
  const slider = page.getByTestId("FontSizeForm.sliderInput");
  const sample = page.getByTestId("FontSizeForm.sample");
  const usual = await fontSize(note);
  const usualSample = await fontSize(sample.locator("p").first());

  // Shown on the whole screen while it's chosen, the form staying put.
  await percent.scrollIntoViewIfNeeded();
  const top = (await percent.boundingBox())!.y;
  await percent.fill("150");
  await expect.poll(() => fontSize(note)).toBeCloseTo(usual * 1.5, 1);
  expect(await fontSize(sample.locator("p").first())).toBeCloseTo(usualSample * 1.5, 1);
  await expect(slider).toHaveValue("150");
  await page.waitForTimeout(300);
  expect(Math.abs((await percent.boundingBox())!.y - top)).toBeLessThan(40);

  // Something that can't be used changes nothing.
  await percent.fill("500");
  expect(await fontSize(note)).toBeCloseTo(usual * 1.5, 1);

  // Left without saving: back to the size it was (also without a reload).
  await byId(page, "PinnedPages.link", HOME_PAGE_ID).click();
  await page.waitForURL(`**/pages/${HOME_PAGE_ID}`);
  const body = editorBody(page);
  await expect(body).toBeVisible();
  const usualBody = await fontSize(body);
  expect(usualBody).toBe(14);
  expect((await savedUser()).fontScale).toBe(100);

  // Saved: on every screen, from the first HTML on.
  await page.goto("account");
  await slider.focus();
  await slider.fill("130");
  await expect(percent).toHaveValue("130");
  await page.getByTestId("FontSizeForm.submitButton").click();
  await expect(page.getByTestId("FontSizeForm.status")).not.toBeEmpty();
  await expect.poll(async () => (await savedUser()).fontScale).toBe(130);
  expect(await fontSize(note)).toBeCloseTo(usual * 1.3, 1);
  await byId(page, "PinnedPages.link", HOME_PAGE_ID).click();
  await page.waitForURL(`**/pages/${HOME_PAGE_ID}`);
  await expect(body).toBeVisible();
  expect(await fontSize(body)).toBeCloseTo(usualBody * 1.3, 1);
  expect(await (await page.request.get(page.url())).text()).toContain("--font-scale:1.3");

  // Changed while the page is open (saved in another tab): the title's field
  // still fits its text.
  const title = page.getByTestId("TitleField");
  await page.evaluate(() => document.documentElement.style.setProperty("--font-scale", "2"));
  await expect.poll(() => title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await page.evaluate(() => document.documentElement.style.setProperty("--font-scale", "1.3"));

  // Printed at the usual size.
  await page.emulateMedia({ media: "print" });
  expect(await fontSize(body)).toBe(usualBody);
  await page.emulateMedia({ media: null });

  // A whiteboard's text keeps its size; the screen around it doesn't.
  const stamp = Date.now();
  const root = await makeRoot(stamp, [`E2E 文字 ${stamp}`]);
  try {
    await withPrisma((prisma) => prisma.page.update({ where: { id: root.ids[0] }, data: { kind: "WHITEBOARD" } }));
    await page.goto(`pages/${root.ids[0]}`);
    await page.getByTestId("Whiteboard.stickyToolButton").click();
    const box = (await page.getByTestId("Whiteboard.canvas").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.type("付箋");
    await page.keyboard.press("Escape");
    const item = page.locator('[data-type="sticky"]');
    await expect(item).toContainText("付箋");
    expect(await fontSize(item)).toBe(14);
    expect(await fontSize(page.getByTestId("PageView.pinButton"))).toBeCloseTo(14 * 1.3, 1);
  } finally {
    await deleteRoot(root.rootId);
  }

  // Back to 100%.
  await page.goto("account");
  await page.getByTestId("FontSizeForm.resetButton").click();
  await expect(percent).toHaveValue("100");
  await page.getByTestId("FontSizeForm.submitButton").click();
  await expect.poll(async () => (await savedUser()).fontScale).toBe(100);
  expect(await fontSize(note)).toBeCloseTo(usual, 1);
});
