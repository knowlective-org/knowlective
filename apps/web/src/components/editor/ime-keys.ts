import { createExtension } from "@blocknote/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

// Backspace in an IME (Japanese input, for one) while composing shortens
// what's being composed. ProseMirror reads that change from the page and,
// since it looks like a deletion, passes a made-up Backspace key press to
// the key handlers first (readDOMChange, for keyboards that send no key
// events). BlockNote's Backspace (a Tiptap command) dispatches a
// transaction even when it does nothing, and that update, made while the
// page already shows the shorter text but the editor doesn't yet, ends the
// composition: Chrome commits the kana as they are ("かん" of "かんじ").
//
// ProseMirror itself keeps real key presses away from the handlers while
// composing; this does the same for the made-up ones (not trusted: the
// browser didn't send them). Not on Android, where that made-up key press
// is how Backspace works while composing (its keyboards compose every word).

const key = new PluginKey("knowlective-ime-keys");
const android = typeof navigator !== "undefined" && /Android/.test(navigator.userAgent);

// EditorView.someProp, untyped (its overloads can't be wrapped as they are).
type SomeProp = (name: string, f?: (value: unknown) => unknown) => unknown;
type KeyHandler = (view: EditorView, event: KeyboardEvent) => boolean;

function imeKeysPlugin(): Plugin {
  return new Plugin({
    key,
    view(view) {
      if (android) return {};
      const target = view as unknown as { someProp: SomeProp };
      const original = target.someProp;
      const guarded: SomeProp = function (this: EditorView, name, f) {
        if (name !== "handleKeyDown" || !f) return original.call(this, name, f);
        return original.call(this, name, (handler) =>
          f(((v: EditorView, event: KeyboardEvent) => (view.composing && !event.isTrusted ? false : (handler as KeyHandler)(v, event))) as KeyHandler),
        );
      };
      target.someProp = guarded;
      return {
        destroy() {
          if (target.someProp === guarded) target.someProp = original;
        },
      };
    },
  });
}

export function imeKeysExtension() {
  return createExtension(() => ({ key: "knowlective-ime-keys", prosemirrorPlugins: [imeKeysPlugin()] }))();
}
