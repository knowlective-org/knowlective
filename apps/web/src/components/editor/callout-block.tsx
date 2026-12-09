"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createReactBlockSpec } from "@blocknote/react";
import { type BlockNoteEditor, getDefaultEmojiPickerItems } from "@blocknote/core";
import { CALLOUT_KINDS, type CalloutKind, calloutEmoji, calloutKind, shownCalloutEmoji } from "@/lib/callout";
import { BLOCK_CONFIGS } from "./block-configs";
import { BlockTitle } from "./block-title";
import styles from "./callout-block.module.css";

// A callout: a colored box with an emoji and a heading, holding the blocks
// nested under it. The block has no text of its own: what's in the box are
// its children, ordinary blocks (written, moved and nested as anywhere), which
// globals.css draws inside the box with it. Its colors come from the theme
// (lib/callout-colors.ts); its props are read through lib/callout.ts.
export const calloutBlock = createReactBlockSpec(BLOCK_CONFIGS.callout, {
  render: ({ block, editor }) => (
    <Callout
      editor={editor as unknown as BlockNoteEditor}
      blockId={block.id}
      kind={calloutKind(block.props.kind)}
      emoji={block.props.emoji}
      title={block.props.title}
      empty={block.children.length === 0}
    />
  ),
});

function Callout({
  editor,
  blockId,
  kind,
  emoji,
  title,
  empty,
}: {
  editor: BlockNoteEditor;
  blockId: string;
  kind: CalloutKind;
  emoji: string;
  title: string;
  empty: boolean;
}) {
  const t = useTranslations("editor.callout");
  const editable = editor.isEditable;
  // The emoji picker, open under its button: the button and where it opens.
  const [picking, setPicking] = useState<{ anchor: HTMLElement; top: number; left: number } | null>(null);
  const set = (props: Partial<{ kind: CalloutKind; emoji: string; title: string }>) => {
    const block = editor.getBlock(blockId);
    if (block) editor.updateBlock(block, { props });
  };
  // A first block in the box, with the caret in it.
  const addContent = () => {
    const block = editor.getBlock(blockId);
    if (!block) return;
    editor.updateBlock(block, { children: [{ type: "paragraph" }] });
    const child = editor.getBlock(blockId)?.children[0];
    if (child) {
      editor.setTextCursorPosition(child, "start");
      editor.focus();
    }
  };
  const shown = shownCalloutEmoji(kind, emoji);

  return (
    <div className={styles.callout} contentEditable={false} data-callout-kind={kind} data-ui="CalloutBlock">
      <div className={styles.header}>
        {editable ? (
          <button
            type="button"
            className={styles.emojiButton}
            title={t("emojiButton")}
            aria-label={t("emojiButton")}
            aria-haspopup="dialog"
            aria-expanded={!!picking}
            data-ui="CalloutBlock.emojiButton"
            onClick={(e) => {
              const anchor = e.currentTarget;
              const rect = anchor.getBoundingClientRect();
              setPicking((p) => (p ? null : { anchor, top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - 328)) }));
            }}
          >
            {shown}
          </button>
        ) : (
          <span className={styles.emoji} aria-hidden data-ui="CalloutBlock.emoji">
            {shown}
          </span>
        )}
        <div className={styles.title}>
          <BlockTitle value={title} placeholder={t(`kinds.${kind}`)} editable={editable} onSave={(next) => set({ title: next })} uiName="CalloutBlock" />
        </div>
        {editable && (
          <select
            className={styles.kind}
            value={kind}
            aria-label={t("kindLabel")}
            title={t("kindLabel")}
            data-ui="CalloutBlock.kindSelect"
            onChange={(e) => set({ kind: calloutKind(e.target.value) })}
          >
            {CALLOUT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        )}
      </div>
      {editable && empty && (
        <button type="button" className={styles.addContent} data-ui="CalloutBlock.addContentButton" onClick={addContent}>
          {t("addContent")}
        </button>
      )}
      {picking && (
        <EmojiPicker
          editor={editor}
          anchor={picking.anchor}
          place={picking}
          current={calloutEmoji(emoji)}
          onPick={(next) => {
            set({ emoji: next });
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

// The most emoji shown at once: a search narrows them.
const MAX_SHOWN = 160;

// Any emoji, searched by name (BlockNote's emoji data, loaded on first use).
// In the page's body (a portal): inside the editor, ProseMirror would take its
// keys and clicks.
function EmojiPicker({
  editor,
  anchor,
  place,
  current,
  onPick,
  onClose,
}: {
  editor: BlockNoteEditor;
  anchor: HTMLElement;
  place: { top: number; left: number };
  current: string;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("editor.callout");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    void getDefaultEmojiPickerItems(editor, query).then((items) => {
      if (!current) return;
      const seen = new Set<string>();
      setFound(items.map((i) => i.id).filter((id) => !seen.has(id) && seen.add(id) && calloutEmoji(id)).slice(0, MAX_SHOWN));
    });
    return () => {
      current = false;
    };
  }, [editor, query]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
      anchor.focus();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      className={styles.picker}
      style={{ top: place.top, left: place.left }}
      role="dialog"
      aria-label={t("emojiPicker")}
      data-ui="CalloutBlock.emojiPicker"
    >
      <input
        className={styles.search}
        type="search"
        autoFocus
        value={query}
        placeholder={t("emojiSearch")}
        aria-label={t("emojiSearch")}
        data-ui="CalloutBlock.emojiSearchInput"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // The first one found, from the keyboard.
          if (e.key === "Enter" && !e.nativeEvent.isComposing && found?.[0]) {
            e.preventDefault();
            onPick(found[0]);
          }
        }}
      />
      <div className={styles.grid} role="listbox" aria-label={t("emojiPicker")}>
        {found?.map((e) => (
          <button
            key={e}
            type="button"
            role="option"
            aria-selected={e === current}
            className={styles.choice}
            data-ui="CalloutBlock.emojiItem"
            onClick={() => onPick(e)}
          >
            {e}
          </button>
        ))}
      </div>
      {found && found.length === 0 && (
        <p className={styles.none} data-ui="CalloutBlock.emojiNone">
          {t("emojiNone")}
        </p>
      )}
      {current && (
        <button type="button" className={styles.reset} data-ui="CalloutBlock.emojiResetButton" onClick={() => onPick("")}>
          {t("emojiDefault")}
        </button>
      )}
    </div>,
    document.body,
  );
}
