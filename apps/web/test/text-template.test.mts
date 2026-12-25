import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { blocksToMarkdown, blocksToUpdate, stateToBlocks } from "../server/markdown-engine.mjs";
import { type ExportBlock, prepareBlocksForExport } from "../src/components/editor/markdown-export";

// The text template (components/editor/text-template-block.ts) in the server's
// schema and in exports.
//   pnpm --filter web test:unit

type Block = { type: string; content: { type: string; text: string; styles: Record<string, unknown> }[] };
const TEXT = "お世話になっております。\n\n**太字ではない** <@u1>\n  - 字下げ";
const options = { origin: "https://example.com", pageId: "p", childPages: null, untitled: "Untitled" };

describe("text template", () => {
  test("its lines and spaces survive a round trip; styles don't get in", () => {
    const [read] = stateToBlocks(blocksToUpdate([{ type: "textTemplate", content: [{ type: "text", text: TEXT, styles: { bold: true } }] }])) as Block[];
    assert.equal(read.type, "textTemplate");
    assert.equal(read.content.map((c) => c.text).join(""), TEXT);
    assert.deepEqual(read.content.map((c) => c.styles), [{}]);
  });

  test("exported as a code block with its text as it is; left out while empty", async () => {
    const read = stateToBlocks(blocksToUpdate([{ type: "textTemplate", content: TEXT }, { type: "textTemplate" }])) as ExportBlock[];
    const out = prepareBlocksForExport(read, options);
    assert.deepEqual(out.map((b) => b.type), ["codeBlock"]);
    assert.ok((await blocksToMarkdown(out)).includes(`\n${TEXT}\n\`\`\``));
  });
});
