import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { clickInEditor, createPage, editorBody, trashOpenPage } from "./helpers";

// Japanese input (an IME composition): Backspace while composing shortens
// what's being composed, and the composition goes on (editor/ime-keys.ts).
// It used to commit the kana typed so far. Chrome's IME is driven through
// the DevTools protocol: Input.imeSetComposition changes the text being
// composed as a key press in the IME does.

test.use({ storageState: authFile("editor") });

// Composes "かんじ", takes "じ" back with Backspace, composes it again and
// converts it to "漢字": `target` holds "漢字" only.
async function composeWithBackspace(page: Page, context: BrowserContext, target: Locator) {
  // Compositions that ended, as the browser reports them.
  await page.evaluate(() => {
    const w = window as unknown as { ended?: string[] };
    if (!w.ended) document.addEventListener("compositionend", (e) => w.ended!.push((e as CompositionEvent).data), true);
    w.ended = [];
  });
  const ended = () => page.evaluate(() => (window as unknown as { ended: string[] }).ended);
  const cdp = await context.newCDPSession(page);
  const compose = (text: string) => cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await compose("か");
  await compose("かん");
  await compose("かんじ");
  // Backspace in the IME: "じ" goes, still composing.
  await compose("かん");
  await compose("かんじ");
  await cdp.send("Input.insertText", { text: "漢字" });
  await expect(target).toHaveText("漢字");
  expect(await ended()).toEqual(["漢字"]);
  await cdp.detach();
}

test("Backspace while composing Japanese keeps the composition, in the body and in a table cell", async ({ page, context }) => {
  await createPage(page, "E2E IME");
  await editorBody(page).click();
  await page.keyboard.press("Control+End");
  await composeWithBackspace(page, context, page.locator(".bn-block-content").last());

  // A cell of the extended table.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/拡張テーブル");
  await page.getByRole("option", { name: /拡張テーブル/ }).click();
  const cell = page.getByTestId("GridTable.cell").nth(3);
  await clickInEditor(cell.locator(".bn-inline-content").first());
  await composeWithBackspace(page, context, cell.locator(".bn-inline-content").first());

  await trashOpenPage(page);
});
