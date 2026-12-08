import { type Locator, type Page, expect } from "@playwright/test";
import { HOME_PAGE_ID, PASSWORD } from "./accounts";

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("login");
  await page.getByTestId("LoginForm.emailInput").fill(email);
  await page.getByTestId("LoginForm.passwordInput").fill(password);
  await page.getByTestId("LoginForm.submitButton").click();
}

// The page's body (BlockNote), once the collaboration connection has synced.
export function editorBody(page: Page): Locator {
  return page.locator(".bn-editor");
}

export async function openPage(page: Page, pageId: string) {
  await page.goto(`pages/${pageId}`);
  await expect(editorBody(page)).toBeVisible();
}

// Opening `path` (a page, its history or its permissions) as someone logged
// in who can't open the page: sent to their usual page ("/"), and told the
// page doesn't exist or isn't theirs to see (lib/page-unavailable.ts). The
// dialog is closed after.
export const PAGE_UNAVAILABLE_TEXT = "アクセスしたページは存在しないか、表示する権限がありませんでした。";
export async function expectPageUnavailable(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  await expect(page.getByTestId("AppDialog.message")).toHaveText(PAGE_UNAVAILABLE_TEXT);
  const now = new URL(page.url());
  expect(now.pathname, path).not.toMatch(new RegExp(`/${path}$`));
  await expect.poll(() => new URL(page.url()).searchParams.has("notice")).toBe(false);
  await page.getByTestId("AppDialog.closeButton").click();
  await expect(page.getByTestId("AppDialog")).toHaveCount(0);
}

// Adds a page under parentId through the sidebar: the row's "＋" and its
// menu. The caller waits for the new page.
export async function addPageFromTree(page: Page, parentId: string, kind: "document" | "whiteboard" | "presentation" = "document") {
  // The add button only shows while its row is hovered.
  await page.locator(`[data-ui="DocTree.link"][data-id="${parentId}"]`).hover();
  await page.locator(`[data-ui="AddPageMenu.toggleButton"][data-id="${parentId}"]`).click();
  await page.getByTestId(`AddPageMenu.${kind}Item`).click();
}

// Adds a page under the E2E home page, titles it, and returns its id. The
// title carries a timestamp, so runs don't collide.
export async function createPage(page: Page, label: string): Promise<{ id: string; title: string }> {
  await openPage(page, HOME_PAGE_ID);
  await addPageFromTree(page, HOME_PAGE_ID);
  await page.waitForURL((url) => /\/pages\/(?!e2e-home)[^/]+$/.test(url.pathname));
  await expect(editorBody(page)).toBeVisible();
  const title = `${label} ${Date.now()}`;
  await page.getByTestId("TitleField").fill(title);
  return { id: new URL(page.url()).pathname.split("/").pop()!, title };
}

// Types into the body, starting on a new line at the end.
export async function typeInBody(page: Page, text: string) {
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

// Puts a file into the editor the way pasting one does (BlockNote treats a
// pasted and a dropped file the same; a paste needs no coordinates).
export async function pasteFile(page: Page, file: { name: string; type: string; base64: string }) {
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.evaluate(({ name, type, base64 }) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], name, { type }));
    const target = document.querySelector(".bn-editor")!;
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, file);
}

// Pastes a file, chooses "attach" and waits until the upload is stored. The
// file block shows before that, and closing or leaving the page cancels the
// upload (on a fresh server the upload route is compiled first).
export async function attachFile(page: Page, file: { name: string; type: string; base64: string }) {
  const uploaded = page.waitForResponse(
    (res) => res.request().method() === "POST" && new URL(res.url()).pathname.endsWith("/api/files"),
    { timeout: 120_000 },
  );
  await pasteFile(page, file);
  await page.locator('[data-ui="AppDialog.choiceButton"][data-id="attach"]').click();
  expect((await uploaded).ok()).toBe(true);
}

// Pastes plain text into the body, on a new empty line at the end.
export async function pasteText(page: Page, text: string) {
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const target = document.querySelector(".bn-editor")!;
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

// Clicks into the editor's text and waits until the editor has the caret
// there. ProseMirror takes the browser's selection on a later selectionchange
// event: a key pressed at once (Tab, an arrow) would still act where the caret
// was before (seen on CI), while the typing lands where it was clicked.
export async function clickInEditor(target: Locator) {
  await target.click();
  await expect
    .poll(() => target.evaluate((el) => !!getSelection()?.anchorNode && el.contains(getSelection()!.anchorNode)))
    .toBe(true);
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

// Moves the open page to the trash through its menu.
export async function trashOpenPage(page: Page) {
  await page.getByTestId("PageMenu.button").click();
  await page.getByTestId("PageMenu.delete").click();
  await page.getByTestId("AppDialog.confirmButton").click();
  await page.waitForURL(`**/pages/${HOME_PAGE_ID}`);
}