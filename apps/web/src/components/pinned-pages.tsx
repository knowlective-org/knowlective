"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { savePinOrder } from "@/app/(app)/pin-actions";
import { useDisplayTitle } from "@/i18n/use-display-title";
import { showAlert } from "./dialog";
import type { DocTreeNode } from "./doc-tree";
import { Icon } from "./icons";
import styles from "./doc-tree.module.css";

const DRAG_TYPE = "application/x-knowlective-pin";

// The pages the user pinned, at the top of the sidebar (they stay in their
// place in the trees too). Dragged, or moved with Alt+↑/↓ on their link, to
// reorder them.
export function PinnedPages({
  pages,
  currentPageId,
  currentTitle,
  busy,
  onUnpin,
}: {
  // In the saved order.
  pages: DocTreeNode[];
  currentPageId: string | null;
  currentTitle?: string;
  // A page is being pinned or unpinned.
  busy: boolean;
  onUnpin: (pageId: string) => void;
}) {
  const t = useTranslations("pins");
  const displayTitle = useDisplayTitle();
  // A new order shows at once. It's for the list it was made from: once the
  // server's list is another one (with it saved, or a page more or less),
  // that one is shown.
  const saved = pages.map((p) => p.id).join();
  const [moved, setMoved] = useState<{ from: string; ids: string[] } | null>(null);
  const order = moved?.from === saved ? moved.ids : null;
  const shown = order ? [...pages].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : pages;
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);

  // `id` placed before the page now at `beforeIndex` (the list's length = last).
  const move = async (id: string, beforeIndex: number) => {
    const ids = shown.map((p) => p.id);
    const from = ids.indexOf(id);
    const next = ids.filter((x) => x !== id);
    next.splice(beforeIndex > from ? beforeIndex - 1 : beforeIndex, 0, id);
    if (next.join() === ids.join()) return;
    setMoved({ from: saved, ids: next });
    const result = await savePinOrder(next).catch(() => ({ error: t("failed") }));
    if (result.error) {
      setMoved(null);
      await showAlert(result.error);
    }
  };
  const endDrag = () => {
    setDragged(null);
    setDrop(null);
  };

  return (
    <nav aria-label={t("heading")} data-ui="PinnedPages">
      <ul className={styles.list}>
        {shown.map((page, i) => {
          const isCurrent = page.id === currentPageId;
          const title = displayTitle(isCurrent && currentTitle !== undefined ? currentTitle : page.title);
          const dropHere =
            drop?.id === page.id && dragged !== page.id ? (drop.after ? styles.dropAfter : styles.dropBefore) : null;
          return (
            <li
              key={page.id}
              className={[
                isCurrent ? styles.rowCurrent : styles.row,
                styles.pinnedRow,
                dropHere,
                dragged === page.id && styles.dragging,
              ]
                .filter(Boolean)
                .join(" ")}
              data-ui="PinnedPages.row"
              data-id={page.id}
              draggable={shown.length > 1}
              title={shown.length > 1 ? t("reorderHint") : undefined}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                // Needed for the drag to start in Firefox; the value isn't used.
                e.dataTransfer.setData(DRAG_TYPE, page.id);
                setDragged(page.id);
              }}
              onDragEnd={endDrag}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const box = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > box.top + box.height / 2;
                if (drop?.id !== page.id || drop.after !== after) setDrop({ id: page.id, after });
              }}
              onDrop={(e) => {
                if (!dragged) return;
                e.preventDefault();
                if (drop) void move(dragged, i + (drop.after ? 1 : 0));
                endDrag();
              }}
            >
              <span className={styles.pinMark} aria-hidden>
                <Icon name="pin" size={14} />
              </span>
              <Link
                href={`/pages/${page.id}`}
                className={styles.link}
                data-ui="PinnedPages.link"
                data-id={page.id}
                aria-current={isCurrent ? "page" : undefined}
                // The row is dragged, not the link (that would drag its URL).
                draggable={false}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  if (e.key === "ArrowUp" && i > 0) void move(page.id, i - 1);
                  if (e.key === "ArrowDown" && i < shown.length - 1) void move(page.id, i + 2);
                }}
              >
                {page.icon ? `${page.icon} ` : ""}
                {title}
              </Link>
              <button
                type="button"
                className={styles.add}
                data-ui="PinnedPages.unpinButton"
                data-id={page.id}
                aria-label={t("unpin")}
                title={t("unpin")}
                disabled={busy}
                onClick={() => onUnpin(page.id)}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
