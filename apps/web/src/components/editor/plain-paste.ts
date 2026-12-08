import { DOMParser as PMDOMParser } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

// Text pasted without formatting (Ctrl/⌘+Shift+V, collaborative-editor.tsx):
// a paragraph per line where the selection is, as ProseMirror's own plain
// paste does, but not dispatched as a paste: Tiptap's paste rules (`**…**`
// to bold, links) would read Markdown into it.
export function insertPlainText(view: EditorView, text: string) {
  const { state } = view;
  const dom = document.createElement("div");
  for (const line of text.split("\n")) {
    const p = document.createElement("p");
    p.textContent = line;
    dom.appendChild(p);
  }
  const slice = PMDOMParser.fromSchema(state.schema).parseSlice(dom, { preserveWhitespace: "full", context: state.selection.$from });
  view.dispatch(state.tr.replaceSelection(slice).scrollIntoView());
}
