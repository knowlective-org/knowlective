import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BlockNoteSchema, SuggestionMenu, defaultBlockSpecs } from "@blocknote/core";
import { ServerBlockNoteEditor } from "@blocknote/server-util";
import type { EditorState, Plugin, Transaction } from "@tiptap/pm/state";

// A menu's trigger character typed over composed text
// (patches/@blocknote__core@*.patch): Japanese input turns "・" into "/"
// with F10, and the editor gets "/" for the range of "・". BlockNote put
// the "/" at the caret, after the "・", leaving "・/"; it replaces the
// range now. An ES module (.mts), like column-delete.test.mts.
//   pnpm --filter web test:unit

const editor = ServerBlockNoteEditor.create({
  schema: BlockNoteSchema.create({ blockSpecs: defaultBlockSpecs }),
}).editor as unknown as {
  document: unknown[];
  replaceBlocks(old: unknown[], blocks: unknown[]): void;
  getExtension(e: unknown): { addSuggestionMenu(o: { triggerCharacter: string }): void; prosemirrorPlugins: Plugin[] };
  prosemirrorState: EditorState;
};
// The headless editor has no plugins in its state: the menu's own.
const menu = editor.getExtension(SuggestionMenu);
menu.addSuggestionMenu({ triggerCharacter: "/" });
const plugin = menu.prosemirrorPlugins[0];

type TextInput = (view: unknown, from: number, to: number, text: string, deflt: () => Transaction) => boolean;

// Text input of `text` over `replaced`, the end of a paragraph holding
// `before` (with the caret after it, as while composing).
function typeOver(before: string, replaced: string, text: string): { handled: boolean; text: string } {
  editor.replaceBlocks(editor.document, [{ type: "paragraph", content: before }]);
  let state = editor.prosemirrorState;
  let end = 0;
  state.doc.descendants((node, pos) => {
    if (node.isTextblock) end = pos + 1 + node.content.size;
  });
  const view = {
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
  };
  const handled = (plugin.props.handleTextInput as unknown as TextInput)(view, end - replaced.length, end, text, () => state.tr);
  let out = "";
  state.doc.descendants((node) => {
    if (node.isTextblock) out += node.textContent;
  });
  return { handled, text: out };
}

describe("a menu's trigger character over composed text", () => {
  test("replaces the composed text", () => {
    assert.deepEqual(typeOver("・", "・", "/"), { handled: true, text: "/" });
    assert.deepEqual(typeOver("ab・", "・", "/"), { handled: true, text: "ab/" });
  });
  test("typed at the caret as before", () => {
    assert.deepEqual(typeOver("", "", "/"), { handled: true, text: "/" });
  });
});
