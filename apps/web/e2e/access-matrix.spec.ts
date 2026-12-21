import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { withPrisma } from "./db";
import { addPageFromTree, attachFile, createPage, editorBody, expectPageUnavailable, openPage, pasteFile, trashOpenPage } from "./helpers";

// Who gets what: every screen and route of a page, as each kind of account —
// not logged in, outsider (no group), viewer, editor, and the admin (who
// manages the E2E tree) — and Server Actions posted directly, without the
// screen, by people who mustn't use them.

type Account = "guest" | "outsider" | "viewer" | "editor" | "admin";
const ACCOUNTS: Account[] = ["guest", "outsider", "viewer", "editor", "admin"];
// What opening a URL should give: the page itself, a 404, the login screen,
// another path, or (someone logged in who can't open the page) their usual
// page with the notice that it can't be opened.
type Outcome = "ok" | "404" | "login" | "unavailable" | { to: string };

async function contextFor(browser: Browser, account: Account) {
  return browser.newContext({ storageState: account === "guest" ? { cookies: [], origins: [] } : authFile(account) });
}

test.use({ storageState: authFile("admin") });

test.describe("Access matrix", () => {
  let pageId: string;
  let fileId: string;
  let groupId: string;

  test.beforeAll(async ({ browser }) => {
    const context = await contextFor(browser, "admin");
    const page = await context.newPage();
    ({ id: pageId } = await createPage(page, "E2E 権限の一覧"));
    await attachFile(page, { name: "一覧.txt", type: "text/plain", base64: Buffer.from("matrix").toString("base64") });
    await expect(editorBody(page).locator('[data-content-type="file"]')).toHaveCount(1);
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await context.close();
    ({ fileId, groupId } = await withPrisma(async (prisma) => ({
      fileId: (await prisma.fileObject.findFirstOrThrow({ where: { pageId }, select: { id: true } })).id,
      groupId: (await prisma.group.create({ data: { name: `E2E 権限の一覧 ${Date.now()}` } })).id,
    })));
  });

  test.afterAll(async ({ browser }) => {
    if (groupId) await withPrisma((prisma) => prisma.group.delete({ where: { id: groupId } }));
    const context = await contextFor(browser, "admin");
    const page = await context.newPage();
    await openPage(page, pageId);
    await trashOpenPage(page);
    await context.close();
  });

  test("screens and routes answer each account as they should", async ({ browser }) => {
    // Long: a page that can't be opened loads the account's own page.
    test.setTimeout(480_000);
    const pagePath = `/pages/${pageId}`;
    const matrix: { path: string; expect: Record<Account, Outcome> }[] = [
      { path: `pages/${pageId}`, expect: { guest: "login", outsider: "unavailable", viewer: "ok", editor: "ok", admin: "ok" } },
      // No such page: the very same answer as a page that can't be opened.
      { path: "pages/no-such-page", expect: { guest: "login", outsider: "unavailable", viewer: "unavailable", editor: "unavailable", admin: "unavailable" } },
      // Permissions: managers only; others go back to the page.
      {
        path: `pages/${pageId}/share`,
        expect: { guest: "login", outsider: "unavailable", viewer: { to: pagePath }, editor: { to: pagePath }, admin: "ok" },
      },
      { path: `pages/${pageId}/history`, expect: { guest: "login", outsider: "unavailable", viewer: "ok", editor: "ok", admin: "ok" } },
      { path: "account", expect: { guest: "login", outsider: "ok", viewer: "ok", editor: "ok", admin: "ok" } },
      { path: "search?q=matrix", expect: { guest: "login", outsider: "ok", viewer: "ok", editor: "ok", admin: "ok" } },
      { path: "trash", expect: { guest: "login", outsider: "ok", viewer: "ok", editor: "ok", admin: "ok" } },
      { path: "notifications", expect: { guest: "login", outsider: "ok", viewer: "ok", editor: "ok", admin: "ok" } },
    ];
    for (const account of ACCOUNTS) {
      const context = await contextFor(browser, account);
      const page = await context.newPage();
      for (const row of matrix) {
        const outcome = row.expect[account];
        const where = `${account} ${row.path}`;
        if (outcome === "unavailable") {
          await expectPageUnavailable(page, row.path);
          continue;
        }
        const response = await page.goto(row.path);
        const path = new URL(page.url()).pathname;
        if (outcome === "404") expect(response?.status(), where).toBe(404);
        else if (outcome === "login") expect(path, where).toMatch(/\/login$/);
        else if (outcome === "ok") {
          expect(response?.status(), where).toBe(200);
          expect(path, where).toMatch(new RegExp(`/${row.path.split("?")[0]}$`));
        } else expect(path, where).toMatch(new RegExp(`${outcome.to}$`));
      }

      // The attachment: only for those who can see its page.
      const file = await context.request.get(`api/files/${fileId}`);
      expect(file.status(), `${account} attachment`).toBe(["guest", "outsider"].includes(account) ? 404 : 200);
      // The API takes keys only: a logged-in browser's cookies don't count
      // (401 without a key; 403 while the API is off in the admin console).
      for (const path of [
        "api/v1/me",
        `api/v1/pages/${pageId}/chats`, `api/v1/pages/${pageId}/chats/x/messages`,
        `api/v1/pages/${pageId}/whiteboard`,
        `api/v1/pages/${pageId}/slides`,
        `api/v1/pages/${pageId}/children`,
        `api/v1/pages/${pageId}/people`,
      ]) {
        expect([401, 403], `${account} ${path}`).toContain((await context.request.get(path)).status());
      }
      expect([401, 403], `${account} whiteboard POST`).toContain(
        (await context.request.post(`api/v1/pages/${pageId}/whiteboard`, { data: { remove: ["x"] } })).status(),
      );
      expect([401, 403], `${account} notifications POST`).toContain(
        (await context.request.post(`api/v1/pages/${pageId}/notifications`, { data: { userIds: ["x"], text: "x" } })).status(),
      );
      // Extended tables made and changed.
      expect([401, 403], `${account} tables POST`).toContain(
        (await context.request.post(`api/v1/pages/${pageId}/tables`, { data: { rows: [["x"]] } })).status(),
      );
      for (const part of ["rows", "columns"]) {
        expect([401, 403], `${account} ${part} POST`).toContain(
          (await context.request.post(`api/v1/pages/${pageId}/tables/x/${part}`, { data: { rows: [["x"]], cells: ["x"] } })).status(),
        );
        expect([401, 403], `${account} ${part} DELETE`).toContain((await context.request.delete(`api/v1/pages/${pageId}/tables/x/${part}?at=0`)).status());
      }
      // Copying pages (lib/page-transfer/): the link, its import and the copy take keys only.
      for (const part of ["export", "import", "copy"]) {
        expect([401, 403], `${account} ${part} POST`).toContain(
          (await context.request.post(`api/v1/pages/${pageId}/${part}`, { data: { url: "x", parentId: pageId } })).status(),
        );
      }
      // A copy link's token is its only key: a made-up one gives nothing.
      expect((await context.request.get(`api/v1/exports/knx_${"a".repeat(43)}`)).status(), `${account} export link`).toBe(404);
      expect((await context.request.get(`api/v1/exports/knx_${"a".repeat(43)}/files/${fileId}`)).status(), `${account} export file`).toBe(404);
      // The MCP server takes keys only too (404 while it's off).
      expect([401, 404], `${account} MCP`).toContain(
        (await context.request.post("api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } })).status(),
      );
      // For search engines: open to all, and listing no page that isn't public.
      expect((await context.request.get("robots.txt")).status(), `${account} robots.txt`).toBe(200);
      const sitemap = await context.request.get("sitemap.xml");
      expect(sitemap.status(), `${account} sitemap.xml`).toBe(200);
      expect(await sitemap.text(), `${account} sitemap.xml`).not.toContain(pageId);
      await context.close();
    }
  });

  test("the share screen's actions, posted directly, only work for a manager", async ({ page, browser, baseURL }) => {
    // The action ids, from the screen as its manager sees it (each form
    // carries its action's id for posting without JavaScript).
    await page.goto(`pages/${pageId}/share`);
    const actionField = async (form: string) =>
      (await page.locator(`[data-ui="${form}"] input[name^="$ACTION_ID_"]`).first().getAttribute("name"))!;
    const setGrant = await actionField("SharePage.addGrantForm");
    const origin = new URL(baseURL!).origin;
    const post = (request: APIRequestContext, action: string, fields: Record<string, string>) =>
      request.post(`pages/${pageId}/share`, { headers: { Origin: origin }, multipart: { [action]: "", ...fields }, maxRedirects: 0 });
    const grant = () => withPrisma((prisma) => prisma.pageGrant.findUnique({ where: { pageId_groupId: { pageId, groupId } } }));

    // Giving the test group Manage on the page: refused for everyone else…
    for (const account of ["guest", "outsider", "viewer", "editor"] as const) {
      const context = await contextFor(browser, account);
      await post(context.request, setGrant, { pageId, groupId, access: "MANAGE" });
      expect(await grant(), account).toBeNull();
      await context.close();
    }
    // …and the very same request works for the manager (so the refusals mean something).
    await post(page.request, setGrant, { pageId, groupId, access: "VIEW" });
    await expect.poll(async () => (await grant())?.access).toBe("VIEW");

    // Removing it again: refused for everyone else.
    await page.goto(`pages/${pageId}/share`);
    const removeGrant = await actionField("SharePage.removeGrantForm");
    for (const account of ["guest", "outsider", "viewer", "editor"] as const) {
      const context = await contextFor(browser, account);
      await post(context.request, removeGrant, { pageId, groupId });
      expect((await grant())?.access, account).toBe("VIEW");
      await context.close();
    }
  });

  test("the page picker's and whiteboard block's actions, called directly, show only what each account may see", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    // A whiteboard under the page, its title a marker.
    await openPage(page, pageId);
    await addPageFromTree(page, pageId, "whiteboard");
    await page.waitForURL((url) => !url.pathname.endsWith(`/${pageId}`));
    await expect(page.getByTestId("Whiteboard.canvas")).toBeVisible();
    const boardId = new URL(page.url()).pathname.split("/").pop()!;
    const boardTitle = `E2E 一覧のボード ${Date.now()}`;
    await page.getByTestId("TitleField").fill(boardTitle);
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await expect.poll(() => withPrisma(async (prisma) => (await prisma.page.findUniqueOrThrow({ where: { id: boardId } })).title)).toBe(boardTitle);

    // The actions' ids, from the requests the admin's screen makes when the
    // board is shown in the page (picker, then the board).
    const actions = new Map<string, string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      const body = request.postData() ?? "";
      if (id && body.startsWith('["whiteboard"')) actions.set("pickable", id);
      if (id && body === JSON.stringify([boardId])) actions.set("embed", id);
      if (id && body.startsWith('["http') && body.includes(`/pages/${boardId}`)) actions.set("linkTitle", id);
    });
    const boardUrl = new URL(`pages/${boardId}`, baseURL!.endsWith("/") ? baseURL : `${baseURL}/`).href;
    // (In a new page of its own under the page: an empty body.)
    await openPage(page, pageId);
    await addPageFromTree(page, pageId);
    await page.waitForURL((url) => !url.pathname.endsWith(`/${pageId}`) && !url.pathname.endsWith(`/${boardId}`));
    await editorBody(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("/ホワイトボード");
    await page.getByRole("option", { name: /ホワイトボード/ }).first().click();
    await page.getByTestId("WhiteboardEmbed.chooseButton").click();
    await page.getByTestId("PagePickerDialog.pageSelect").selectOption(boardId);
    await page.getByTestId("PagePickerDialog.submitButton").click();
    await expect(page.getByTestId("WhiteboardEmbed.openLink")).toHaveText(boardTitle);
    // The board's address pasted into text: a link reading as its title (loadLinkTitle).
    await editorBody(page).locator('[data-content-type="paragraph"]').last().click();
    await page.keyboard.type("見る: ");
    await page.evaluate((url) => {
      const data = new DataTransfer();
      data.setData("text/plain", url);
      document.querySelector(".bn-editor")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, boardUrl);
    await expect(editorBody(page).locator(`a[href="${boardUrl}"]`)).toHaveText(boardTitle);
    expect([...actions.keys()].sort()).toEqual(["embed", "linkTitle", "pickable"]);

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext, action: string, args: unknown[]) => {
      const response = await request.post(`pages/${pageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify(args),
        maxRedirects: 0,
      });
      return response.text();
    };
    for (const account of ACCOUNTS) {
      const context = await contextFor(browser, account);
      const sees = !["guest", "outsider"].includes(account);
      // The board and its title: for those who can open it.
      const embed = await call(context.request, actions.get("embed")!, [boardId]);
      expect(embed.includes(boardTitle), `${account} embed`).toBe(sees);
      // The pages to choose from: only those the account can see.
      const pickable = await call(context.request, actions.get("pickable")!, ["whiteboard", null]);
      expect(pickable.includes(boardTitle), `${account} pickable`).toBe(sees);
      // A pasted address's title: only of a page the account can open.
      const linkTitle = await call(context.request, actions.get("linkTitle")!, [boardUrl]);
      expect(linkTitle.includes(boardTitle), `${account} linkTitle`).toBe(sees);
      await context.close();
    }
  });

  test("the child page list and shortcut actions, called directly, give each account only what it may", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    // A child page of the page, its title a marker.
    const childTitle = `E2E 一覧の子ページ ${Date.now()}`;
    await openPage(page, pageId);
    await addPageFromTree(page, pageId);
    await page.waitForURL((url) => !url.pathname.endsWith(`/${pageId}`));
    const childId = new URL(page.url()).pathname.split("/").pop()!;
    await withPrisma((prisma) => prisma.page.update({ where: { id: childId }, data: { title: childTitle } }));

    // The actions' ids, from the requests the admin's screen makes: the page
    // menu's list of child pages, and creating a shortcut to the child under the page.
    const actions = new Map<string, string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      const body = request.postData() ?? "";
      if (id && body === JSON.stringify([childId, pageId])) actions.set("shortcut", id);
    });
    await openPage(page, pageId);
    await page.getByTestId("PageMenu.button").click();
    await expect(page.getByTestId("PageMenu.childPages")).toBeVisible();
    // (After the menu's page info, loaded with the same argument.)
    await expect(page.getByTestId("PageMenu.ownerGroups")).toBeVisible();
    // Other actions take the page's id alone too (such as the review threads'
    // list): each one asked for with it is a candidate, and the list is the
    // one whose answer, called again below, has the child's title.
    const candidates = new Set<string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (id && request.postData() === JSON.stringify([pageId])) candidates.add(id);
    });
    await page.getByTestId("PageMenu.childPages").click();
    await expect(page.getByTestId("ChildListDialog.pageLink").filter({ hasText: childTitle })).toBeVisible();
    await page.getByTestId("ChildListDialog.closeButton").click();
    await openPage(page, childId);
    await page.getByTestId("PageMenu.button").click();
    await page.getByTestId("PageMenu.createShortcut").click();
    await page.getByTestId("MoveDialog.parentSelect").selectOption(pageId);
    await page.getByTestId("MoveDialog.submitButton").click();
    await page.waitForURL((url) => url.pathname.endsWith(`/${pageId}`));
    expect(actions.has("shortcut")).toBe(true);
    const shortcuts = () => withPrisma((prisma) => prisma.page.count({ where: { kind: "SHORTCUT", shortcutTargetId: childId, deletedAt: null } }));
    expect(await shortcuts()).toBe(1);

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext, action: string, args: unknown[]) => {
      const response = await request.post(`pages/${pageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify(args),
        maxRedirects: 0,
      });
      return response.text();
    };
    for (const id of candidates) if ((await call(page.request, id, [pageId])).includes(childTitle)) actions.set("list", id);
    expect(actions.has("list")).toBe(true);
    for (const account of ACCOUNTS) {
      const context = await contextFor(browser, account);
      // The child pages and their titles: for those who can open the page.
      const list = await call(context.request, actions.get("list")!, [pageId]);
      expect(list.includes(childTitle), `${account} list`).toBe(!["guest", "outsider"].includes(account));
      // A shortcut: only where the account can add a page.
      if (account !== "admin" && account !== "editor") {
        await call(context.request, actions.get("shortcut")!, [childId, pageId]);
        expect(await shortcuts(), `${account} shortcut`).toBe(1);
      }
      await context.close();
    }
    // …and the very same request works for the admin.
    await call(page.request, actions.get("shortcut")!, [childId, pageId]);
    expect(await shortcuts()).toBe(2);
  });

  test("setting child page table cells, called directly, only works for who can edit the child page", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    // A child page table on the page, with a child page and a text column.
    // On a page of its own (made as the page is: the same groups' access).
    const { id: tablePageId } = await createPage(page, "E2E 権限の一覧の子ページテーブル");
    await editorBody(page).click();
    await page.keyboard.type("/table");
    await page.getByRole("option", { name: /子ページテーブル/ }).click();
    await page.getByTestId("ChildTableBlock.newPageButton").click();
    await page.getByTestId("ChildTableBlock.newPageInput").fill("一覧の値");
    await page.keyboard.press("Enter");
    const row = page.getByTestId("ChildTableBlock.row").filter({ hasText: "一覧の値" });
    await expect(row).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.getByTestId("ChildTableBlock.addColumn").click();
    await page.getByTestId("AddColumnForm.nameInput").fill("メモ");
    await page.getByTestId("AddColumnForm.typeSelect").selectOption("TEXT");
    await page.getByTestId("AddColumnForm.submitButton").click();
    const childId = (await row.getAttribute("data-id"))!;

    const cell = row.locator('[data-ui="ChildTableBlock.cell"][data-c="1"]');
    await expect(cell.locator("input")).toBeVisible();
    const columnId = await withPrisma(async (prisma) => (await prisma.pagePropertyDef.findFirstOrThrow({ where: { pageId: tablePageId }, select: { id: true } })).id);
    // The action's id, from the request a paste into the cell makes.
    let action = "";
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (id && (request.postData() ?? "").includes(columnId)) action = id;
    });
    await cell.evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "管理者の値");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(cell.locator("input")).toHaveValue("管理者の値");
    expect(action).not.toBe("");
    const values = () => withPrisma((prisma) => prisma.pagePropertyValue.count({ where: { pageId: childId, defId: columnId } }));
    const clear = () => withPrisma((prisma) => prisma.pagePropertyValue.deleteMany({ where: { pageId: childId, defId: columnId } }));

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext) => {
      await request.post(`pages/${tablePageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify([[{ pageId: childId, columnId, value: "直接の値" }]]),
        maxRedirects: 0,
      });
    };
    await clear();
    for (const account of ACCOUNTS) {
      if (account === "admin" || account === "editor") continue;
      const context = await contextFor(browser, account);
      await call(context.request);
      expect(await values(), account).toBe(0);
      await context.close();
    }
    // …and the very same request works for the admin.
    await call(page.request);
    expect(await values()).toBe(1);
    await openPage(page, tablePageId);
    await trashOpenPage(page);
  });

  test("converting an extended table to child pages, called directly, only works for who can edit the page", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    const { id: tablePageId } = await createPage(page, "E2E 権限の一覧の変換");
    await editorBody(page).click();
    await page.keyboard.type("/拡張テーブル");
    await page.getByRole("option", { name: /拡張テーブル/ }).click();
    const cell = page.getByTestId("GridTable.cell").nth(3).locator(".bn-inline-content").first();
    await cell.click();
    await page.keyboard.type("変換の行");
    // The action's id, from the request the conversion makes.
    let action = "";
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (id && (request.postData() ?? "").includes("変換の行")) action = id;
    });
    await page.getByTestId("GridTable.menuButton").click();
    await page.getByTestId("GridTable.toChildTableItem").click();
    await page.getByRole("dialog").getByRole("button", { name: "変換" }).click();
    await expect(page.getByTestId("ChildTableBlock.row")).toHaveCount(1);
    expect(action).not.toBe("");
    const children = () => withPrisma((prisma) => prisma.page.count({ where: { parentId: tablePageId, title: "直接の行" } }));

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext) => {
      await request.post(`pages/${tablePageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify([tablePageId, { columns: [{ name: "列", type: "TEXT", options: [] }], rows: [{ title: "直接の行", values: ["値"] }] }]),
        maxRedirects: 0,
      });
    };
    for (const account of ACCOUNTS) {
      if (account === "admin" || account === "editor") continue;
      const context = await contextFor(browser, account);
      await call(context.request);
      expect(await children(), account).toBe(0);
      await context.close();
    }
    // …and the very same request works for the admin.
    await call(page.request);
    expect(await children()).toBe(1);
    await openPage(page, tablePageId);
    await trashOpenPage(page);
  });

  test("an extended table's own filter, called directly: kept for who can open the page, and only theirs", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    const { id: tablePageId } = await createPage(page, "E2E 権限の一覧の拡張テーブル");
    // The actions' ids, from the requests the table's filter makes.
    const actions = new Map<string, string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      const body = request.postData() ?? "";
      if (!id || !body.startsWith(`["${tablePageId}",`)) return;
      if (body.includes('"filters"')) actions.set("save", id);
      else if (tableId && body === JSON.stringify([tablePageId, tableId])) actions.set("load", id);
    });
    let tableId = "";
    await editorBody(page).click();
    await page.keyboard.type("/拡張テーブル");
    await page.getByRole("option", { name: /拡張テーブル/ }).click();
    tableId = (await page.getByTestId("GridTable").getAttribute("data-id"))!;
    await page.getByTestId("GridTable.filterMenu").click();
    await page.getByTestId("GridTable.filterTextInput").first().fill("管理者の条件");
    await expect.poll(() => actions.has("save")).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await page.reload();
    await expect.poll(() => actions.has("load")).toBe(true);
    await expect(page.getByTestId("GridTable.filterMenu")).toHaveText("フィルター（1）");

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext, action: string, args: unknown[]) => {
      const response = await request.post(`pages/${tablePageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify(args),
        maxRedirects: 0,
      });
      return response.text();
    };
    const kept = () => withPrisma((prisma) => prisma.tableViewPref.count({ where: { pageId: tablePageId, blockId: tableId } }));
    const view = { filters: [{ cells: ["c1"], condition: { kind: "text", q: "直接の条件" } }] };
    let expected = 1;
    for (const account of ACCOUNTS.filter((a) => a !== "admin")) {
      const context = await contextFor(browser, account);
      expect(await call(context.request, actions.get("load")!, [tablePageId, tableId]), `${account} load`).not.toContain("管理者の条件");
      await call(context.request, actions.get("save")!, [tablePageId, tableId, view]);
      if (account === "viewer" || account === "editor") expected++;
      expect(await kept(), `${account} save`).toBe(expected);
      await context.close();
    }
    // The admin's own is still theirs, and something that isn't a filter is refused.
    expect(await call(page.request, actions.get("load")!, [tablePageId, tableId])).toContain("管理者の条件");
    await call(page.request, actions.get("save")!, [tablePageId, tableId, { filters: [{ cells: ["c1"], condition: { kind: "regex", q: ".*" } }] }]);
    expect(await call(page.request, actions.get("load")!, [tablePageId, tableId])).toContain("管理者の条件");
    await trashOpenPage(page);
  });

  test("review threads' actions, called directly: the list for who can open the page, resolving for who can edit it", async ({ page, browser, baseURL }) => {
    // A thread on the page's first block, by the admin; the actions' ids from
    // the requests their screen makes.
    await openPage(page, pageId);
    const first = editorBody(page).locator(".bn-block-outer").first();
    const blockId = (await first.getAttribute("data-id"))!;
    const actions = new Map<string, string>();
    // Several actions take the page alone: the list is found among them
    // below, by what they return. (Not from the responses the page gets:
    // the browser often no longer has their bodies, as seen on CI.)
    const candidates = new Set<string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (!id) return;
      const body = request.postData() ?? "";
      if (body === JSON.stringify([pageId, blockId, true])) actions.set("resolve", id);
      else if (body === JSON.stringify([pageId])) candidates.add(id);
    });
    await first.locator(".bn-block-content").first().hover();
    await page.locator(".bn-side-menu [draggable=true]").click();
    await page.getByTestId("BlockMenu.reviewItem").click();
    await page.getByTestId("ReviewPane").getByTestId("ChatBlock.messageInput").fill("一覧のレビュー");
    await page.getByTestId("ReviewPane").getByTestId("ChatBlock.sendButton").click();
    await expect(page.locator('[data-ui="ReviewMarkers.button"]')).toHaveText("1");
    await page.getByTestId("ReviewPane.resolveButton").click();
    await expect(page.locator('[data-ui="ReviewMarkers.button"]')).toHaveCount(0);
    await expect.poll(() => actions.has("resolve")).toBe(true);
    const resolved = () =>
      withPrisma(async (prisma) => !!(await prisma.reviewThread.findUnique({ where: { pageId_blockId: { pageId, blockId } } }))?.resolvedAt);
    await withPrisma((prisma) => prisma.reviewThread.update({ where: { pageId_blockId: { pageId, blockId } }, data: { resolvedAt: null } }));

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext, action: string, args: unknown[]) => {
      const response = await request.post(`pages/${pageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify(args),
        maxRedirects: 0,
      });
      return response.text();
    };
    for (const id of candidates) {
      if ((await call(page.request, id, [pageId])).includes(`"blockId":"${blockId}"`)) actions.set("list", id);
    }
    expect([...actions.keys()].sort()).toEqual(["list", "resolve"]);
    for (const account of ACCOUNTS) {
      const context = await contextFor(browser, account);
      const list = await call(context.request, actions.get("list")!, [pageId]);
      expect(list.includes(blockId), `${account} list`).toBe(!["guest", "outsider"].includes(account));
      if (account !== "admin" && account !== "editor") {
        await call(context.request, actions.get("resolve")!, [pageId, blockId, true]);
        expect(await resolved(), `${account} resolve`).toBe(false);
      }
      await context.close();
    }
    // …and the very same request works for the admin.
    await call(page.request, actions.get("resolve")!, [pageId, blockId, true]);
    expect(await resolved()).toBe(true);
  });

  test("a root's favicon: its actions, called directly, only work for a manager; its image only for who can open the root page", async ({ page, browser, baseURL }) => {
    test.setTimeout(150_000);
    // The E2E root, which the admin manages.
    const root = await withPrisma((prisma) =>
      prisma.page
        .findUniqueOrThrow({ where: { id: pageId }, select: { root: { select: { id: true, rootPageId: true } } } })
        .then((p) => ({ id: p.root.id, pageId: p.root.rootPageId! })),
    );
    const faviconSet = () =>
      withPrisma((prisma) => prisma.knowledgeRoot.findUniqueOrThrow({ where: { id: root.id }, select: { faviconUpdatedAt: true } })).then(
        (r) => r.faviconUpdatedAt !== null,
      );
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const openDialog = async () => {
      await openPage(page, root.pageId);
      await page.getByTestId("PageMenu.button").click();
      // (After the menu's page info, loaded with the same argument.)
      await expect(page.getByTestId("PageMenu.ownerGroups")).toBeVisible();
      const load = page.waitForRequest((r) => !!r.headers()["next-action"] && r.postData() === JSON.stringify([root.pageId]));
      await page.getByTestId("PageMenu.favicon").click();
      return (await load).headers()["next-action"];
    };
    const upload = async () => {
      await page.getByTestId("FaviconDialog.fileInput").setInputFiles({ name: "icon.png", mimeType: "image/png", buffer: png });
      await page.getByTestId("FaviconDialog.submitButton").click();
      await expect(page.getByTestId("FaviconDialog")).toHaveCount(0);
    };
    try {
      // The ids, from the admin's screen: the dialog's load, and removing.
      const loadAction = await openDialog();
      await upload();
      await openDialog();
      await expect(page.getByTestId("FaviconDialog.preview")).toBeVisible();
      const iconUrl = (await page.getByTestId("FaviconDialog.preview").getAttribute("src"))!;
      const removing = page.waitForRequest((r) => !!r.headers()["next-action"] && r.postData() === JSON.stringify([root.pageId]));
      await page.getByTestId("FaviconDialog.removeButton").click();
      const removeAction = (await removing).headers()["next-action"];
      await expect(page.getByTestId("FaviconDialog")).toHaveCount(0);
      expect(await faviconSet()).toBe(false);
      await openDialog();
      await upload();
      expect(await faviconSet()).toBe(true);

      const origin = new URL(baseURL!).origin;
      const call = async (request: APIRequestContext, action: string) => {
        const response = await request.post(`pages/${root.pageId}`, {
          headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
          data: JSON.stringify([root.pageId]),
          maxRedirects: 0,
        });
        return response.text();
      };
      for (const account of ACCOUNTS.filter((a) => a !== "admin")) {
        const context = await contextFor(browser, account);
        expect((await call(context.request, loadAction)).includes("/api/roots/"), `${account} load`).toBe(false);
        await call(context.request, removeAction);
        expect(await faviconSet(), `${account} remove`).toBe(true);
        // The image: for those who can open the root page.
        const image = await context.request.get(new URL(iconUrl, page.url()).toString());
        expect(image.status(), `${account} image`).toBe(["guest", "outsider"].includes(account) ? 404 : 200);
        await context.close();
      }
      // …and the very same request works for the admin.
      await call(page.request, removeAction);
      expect(await faviconSet()).toBe(false);
    } finally {
      await withPrisma((prisma) =>
        prisma.knowledgeRoot.update({ where: { id: root.id }, data: { faviconEnc: null, faviconType: null, faviconUpdatedAt: null } }),
      );
    }
  });

  test("copying another page's attachment, called directly, needs the page's Edit and the file's page", async ({ page, browser, baseURL }) => {
    // The action's id, from the request the admin's editor makes for the
    // page's own attachment when the page opens.
    let action: string | undefined;
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (id && request.postData() === JSON.stringify([pageId, [fileId], false])) action = id;
    });
    await openPage(page, pageId);
    await expect.poll(() => action).toBeTruthy();

    // A file on the admin's own root page (nobody else can open it), and a
    // page the editor can edit.
    const personalPageId = await withPrisma(async (prisma) => {
      const owner = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId }, select: { uploadedById: true } });
      return (await prisma.knowledgeRoot.findUniqueOrThrow({ where: { ownerId: owner.uploadedById! } })).rootPageId!;
    });
    const upload = await page.request.post(`api/files?pageId=${encodeURIComponent(personalPageId)}`, {
      multipart: { file: { name: "一覧.txt", mimeType: "text/plain", buffer: Buffer.from("personal") } },
    });
    expect(upload.status()).toBe(201);
    const personalFile = ((await upload.json()) as { url: string }).url.split("/").pop()!;
    const { id: targetId } = await createPage(page, "E2E 一覧の添付のコピー");
    const copies = () => withPrisma((prisma) => prisma.fileObject.count({ where: { copiedFromId: personalFile } }));

    const origin = new URL(baseURL!).origin;
    const call = (request: APIRequestContext) =>
      request.post(`pages/${targetId}`, {
        headers: { Origin: origin, "Next-Action": action!, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify([targetId, [personalFile], true]),
        maxRedirects: 0,
      });
    // Refused for those who can't edit the page, and for the editor, who can't
    // open the file's page…
    for (const account of ["guest", "outsider", "viewer", "editor"] as const) {
      const context = await contextFor(browser, account);
      await call(context.request);
      expect(await copies(), account).toBe(0);
      await context.close();
    }
    // …and the very same request works for the admin, who can.
    await call(page.request);
    expect(await copies()).toBe(1);
    await trashOpenPage(page);
  });
  test("editing an image, called directly: what was drawn only for who can edit the page, recorded only for who uploaded it", async ({ page, browser, baseURL }) => {
    await openPage(page, pageId);
    const png = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(200, 120);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 200, 120);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    });
    await pasteFile(page, { name: "一覧の絵.png", type: "image/png", base64: png });
    const image = editorBody(page).locator('[data-content-type="image"] img');
    await expect(image).toHaveAttribute("src", /\/api\/files\//);
    const original = new URL((await image.getAttribute("src"))!, baseURL).pathname.replace(/^.*(\/api\/files\/)/, "$1");

    // The actions' ids, from the requests the admin's editor makes.
    const actions = new Map<string, string>();
    page.on("request", (request) => {
      const id = request.headers()["next-action"];
      if (!id) return;
      const args = JSON.parse(request.postData() ?? "null") as unknown[] | null;
      if (!Array.isArray(args) || args[0] !== pageId) return;
      if (args.length === 2 && args[1] === original) actions.set("load", id);
      if (args.length === 4) actions.set("save", id);
    });
    await image.hover();
    await page.getByTestId("ImageEditButton").click();
    const editor = page.getByTestId("ImageEditor");
    const box = (await editor.getByTestId("ImageEditor.stage").boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 50);
    await page.mouse.move(box.x + 100, box.y + 80);
    await page.mouse.up();
    await editor.getByTestId("ImageEditor.saveButton").click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByTestId("PageView.status")).toHaveCount(0);
    await expect.poll(() => actions.size).toBe(2);

    const origin = new URL(baseURL!).origin;
    const call = async (request: APIRequestContext, action: string, args: unknown[]) => {
      const response = await request.post(`pages/${pageId}`, {
        headers: { Origin: origin, "Next-Action": action, Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8" },
        data: JSON.stringify(args),
        maxRedirects: 0,
      });
      return response.text();
    };
    // What to edit (the image it was drawn on, and what was drawn): only for
    // those who can edit the page.
    const edited = new URL((await image.getAttribute("src"))!, baseURL).pathname.replace(/^.*(\/api\/files\/)/, "$1");
    for (const account of ACCOUNTS) {
      const context = await contextFor(browser, account);
      const answer = await call(context.request, actions.get("load")!, [pageId, edited]);
      expect(answer.includes('"source":"/api/files/'), `${account} load`).toBe(account === "editor" || account === "admin");
      expect(answer.includes('"kind":"rect"'), `${account} load`).toBe(account === "editor" || account === "admin");
      await context.close();
    }

    // Recording an edit for an image the admin has just uploaded: refused for
    // everyone else (the editor too: it isn't theirs)…
    const upload = await page.request.post(`api/files?pageId=${encodeURIComponent(pageId)}`, {
      multipart: { file: { name: "一覧の絵2.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") } },
    });
    expect(upload.status()).toBe(201);
    const fresh = ((await upload.json()) as { url: string }).url;
    const recorded = () =>
      withPrisma(async (prisma) => (await prisma.fileObject.findUniqueOrThrow({ where: { id: fresh.split("/").pop()! } })).editSourceId);
    const edit = { v: 1, w: 200, h: 120, crop: null, items: [] };
    for (const account of ["guest", "outsider", "viewer", "editor"] as const) {
      const context = await contextFor(browser, account);
      await call(context.request, actions.get("save")!, [pageId, fresh, original, edit]);
      expect(await recorded(), account).toBeNull();
      await context.close();
    }
    // …and the very same request works for the admin.
    await call(page.request, actions.get("save")!, [pageId, fresh, original, edit]);
    expect(await recorded()).toBe(original.split("/").pop());
  });
});
