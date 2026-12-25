import { expect, test } from "@playwright/test";
import { authFile } from "./accounts";
import { createPage, editorBody, openPage, trashOpenPage } from "./helpers";

// The text template (components/editor/text-template-block.ts): text only,
// copied as it is with the button at its top right.
test.use({ storageState: authFile("editor"), permissions: ["clipboard-read", "clipboard-write"] });

test("a text template takes text only, and its button copies all of it as plain text, for viewers too", async ({ page, browser }) => {
  const { id } = await createPage(page, "E2E テキストテンプレート");
  await editorBody(page).click();
  await page.keyboard.type("/テキストテンプレート");
  await page.getByRole("option", { name: /テキストテンプレート/ }).click();
  const template = page.getByTestId("TextTemplate");
  await expect(template).toBeVisible();

  // Markdown signs, "/" and "@" are just characters; Enter is a new line.
  await page.keyboard.type("- **件名** /表 @");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("本文");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(template).toHaveCount(1);

  // No formatting by key; formatted text is pasted as its text.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("ArrowRight");
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob(["<h2>見出し</h2><p><b>太字</b></p>"], { type: "text/html" }),
        "text/plain": new Blob(["\n見出し\n太字"], { type: "text/plain" }),
      }),
    ]),
  );
  await page.keyboard.press("Control+v");
  await expect(template.locator("strong, b, h2, a")).toHaveCount(0);

  const text = "- **件名** /表 @\n\n本文\n見出し\n太字";
  // (Windows puts CRLF on the clipboard.)
  const clipboard = (p: typeof page) =>
    p.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return { types: [...item.types], text: (await navigator.clipboard.readText()).replace(/\r\n/g, "\n") };
    });
  await template.getByTestId("TextTemplate.copyButton").click();
  await expect(page.getByTestId("Notice")).toHaveText("テキストをコピーしました。");
  expect(await clipboard(page)).toEqual({ types: ["text/plain"], text });

  // Someone who can only view the page copies it too.
  const viewerContext = await browser.newContext({ storageState: authFile("viewer"), permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const viewer = await viewerContext.newPage();
    await openPage(viewer, id);
    await expect(viewer.getByTestId("TextTemplate")).toContainText("太字");
    await viewer.evaluate(() => navigator.clipboard.writeText(""));
    await viewer.getByTestId("TextTemplate.copyButton").click();
    await expect.poll(async () => (await clipboard(viewer)).text).toBe(text);
  } finally {
    await viewerContext.close();
  }
  await trashOpenPage(page);
});
