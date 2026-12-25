import { createBlockSpec, createExtension } from "@blocknote/core";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { showCopyText } from "../dialog";
import { showNotice } from "../notice";
import { BLOCK_CONFIGS } from "./block-configs";
import { selectAllIn } from "./code-block";

// A text template: text kept to be copied (a reply, a form to fill in…), with
// a button at its top right that puts it on the clipboard as plain text. It
// holds text only ("plain" content, as a code block): no bold, colors, links
// or mentions, and "/" and "@" are just characters in it. Several lines are
// one block, so all of it is copied at once.
//
// Drawn without React, as the code block; its text comes from
// blockNoteDictionary() (knowlective_template).

const TYPE = BLOCK_CONFIGS.textTemplate.type;

type TemplateText = { copy: string; copyTitle: string; copied: string; empty: string; copyManually: string };
const templateText = (editor: { dictionary: unknown }) =>
  (editor.dictionary as { knowlective_template: TemplateText }).knowlective_template;

// Enter (and Shift+Enter) is a new line of the template; Ctrl/⌘+Enter leaves
// it for a new paragraph below.
const templateKeys = createExtension(() => {
  const newLine = ({ editor }: { editor: { transact: <T>(change: (tr: Transaction) => T) => T } }) =>
    editor.transact((tr) => {
      const { $from, $to } = tr.selection;
      if ($from.parent.type.name !== TYPE || !$from.sameParent($to)) return false;
      tr.insertText("\n").scrollIntoView();
      return true;
    });
  return {
    key: "knowlective-text-template",
    keyboardShortcuts: {
      Enter: newLine,
      "Shift-Enter": newLine,
      "Mod-Enter": ({ editor }) => {
        const { block } = editor.getTextCursorPosition();
        if ((block.type as string) !== TYPE) return false;
        const [below] = editor.insertBlocks([{ type: "paragraph" }], block, "after");
        editor.setTextCursorPosition(below, "start");
        return true;
      },
    },
  };
});

// What's pasted into a template is its text as it is, never read as Markdown,
// a table or a link. True when it was handled.
export function pasteIntoTemplate(view: EditorView | undefined, text: string): boolean {
  if (!view || !text) return false;
  const { $from, $to } = view.state.selection;
  if ($from.parent.type.name !== TYPE || !$from.sameParent($to)) return false;
  view.dispatch(view.state.tr.insertText(text.replace(/\r\n?/g, "\n")).scrollIntoView());
  return true;
}

export const textTemplateBlock = createBlockSpec(
  BLOCK_CONFIGS.textTemplate,
  {
    // `code`: line breaks and spaces are kept, and what's typed isn't turned
    // into something else ("- ", "**…**", "/", "@").
    meta: { code: true, defining: true, isolating: false },
    render(block, editor) {
      const text = templateText(editor);
      const dom = document.createElement("div");
      dom.className = "knowlective-template";
      dom.dataset.ui = "TextTemplate";
      const contentDOM = document.createElement("div");
      contentDOM.className = "knowlective-template-text";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "knowlective-template-copy";
      button.contentEditable = "false";
      button.dataset.ui = "TextTemplate.copyButton";
      button.textContent = text.copy;
      button.title = text.copyTitle;
      // The press is for the button: the caret stays, and the editor doesn't
      // select the block.
      button.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      button.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = editor.getBlock(block.id);
        if (!current || current.type !== TYPE) return;
        const content = (current.content as { text?: string }[]).map((c) => c.text ?? "").join("");
        if (!content) {
          showNotice(text.empty);
          return;
        }
        const byHand = () => void showCopyText(text.copyManually, content, { title: text.copyTitle });
        // No clipboard without https (or when the browser refuses).
        if (!navigator.clipboard) byHand();
        else navigator.clipboard.writeText(content).then(() => showNotice(text.copied), byHand);
      });
      dom.append(contentDOM, button);
      return { dom, contentDOM };
    },
    // Copied to other apps: preformatted text, which keeps its lines.
    toExternalHTML() {
      const dom = document.createElement("pre");
      const contentDOM = document.createElement("code");
      dom.append(contentDOM);
      return { dom, contentDOM };
    },
  },
  [templateKeys(), selectAllIn(TYPE)],
)();
