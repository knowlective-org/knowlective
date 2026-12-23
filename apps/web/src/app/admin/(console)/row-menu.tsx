"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { showConfirm } from "@/components/dialog";
import styles from "@/styles/ui.module.css";
import { AddToGroupsDialog } from "./users/add-to-groups-dialog";

export type RowMenuItem = {
  label: string;
  action: (formData: FormData) => Promise<void>;
  // Hidden inputs posted with the action (e.g. { userId }).
  fields: Record<string, string>;
  danger?: boolean;
  // Asked (showConfirm) before submitting.
  confirm?: string;
};

// "⋯" menu at the end of a table row. The menu is position: fixed so the
// table's horizontal-scroll wrapper doesn't clip it. `addToGroups` (the users
// list) puts an item first that opens a dialog instead of posting an action.
export function RowMenu({
  items,
  label,
  addToGroups,
}: {
  items: RowMenuItem[];
  label: string;
  addToGroups?: { label: string; userId: string; who: string };
}) {
  const [addingToGroups, setAddingToGroups] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const close = () => setPos(null);
    const openedAt = buttonRef.current?.getBoundingClientRect();
    // A fixed menu would drift away from its row. Only if the row moved: the
    // event of a scroll that ended before the menu opened can come after it.
    const onScroll = () => {
      const now = buttonRef.current?.getBoundingClientRect();
      if (!openedAt || !now || Math.abs(now.top - openedAt.top) > 1 || Math.abs(now.left - openedAt.left) > 1) close();
    };
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        data-ui="RowMenu.toggle"
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={styles.kebab}
        onClick={() => {
          if (open) return setPos(null);
          const r = buttonRef.current!.getBoundingClientRect();
          setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
        }}
      >
        ⋯
      </button>
      {open && (
        <div ref={menuRef} data-ui="RowMenu.menu" role="menu" className={styles.menu} style={{ top: pos.top, right: pos.right }}>
          {addToGroups && (
            <button
              data-ui="RowMenu.addToGroupsItem"
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setPos(null);
                setAddingToGroups(true);
              }}
            >
              {addToGroups.label}
            </button>
          )}
          {items.map((item) => (
            <form
              key={item.label}
              data-ui="RowMenu.itemForm"
              action={item.action}
              onSubmit={(e) => {
                setPos(null);
                if (!item.confirm) return;
                // The menu (and this form) closes now, so the action is
                // called directly once confirmed.
                e.preventDefault();
                const formData = new FormData(e.currentTarget);
                void showConfirm(item.confirm, { title: item.label, confirmLabel: item.label, danger: item.danger }).then(
                  (ok) => ok && startTransition(() => item.action(formData)),
                );
              }}
            >
              {Object.entries(item.fields).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <button
                data-ui="RowMenu.item"
                type="submit"
                role="menuitem"
                className={item.danger ? styles.menuItemDanger : styles.menuItem}
              >
                {item.label}
              </button>
            </form>
          ))}
        </div>
      )}
      {addToGroups && addingToGroups && (
        <AddToGroupsDialog
          userId={addToGroups.userId}
          who={addToGroups.who}
          onClose={() => {
            setAddingToGroups(false);
            buttonRef.current?.focus();
          }}
        />
      )}
    </>
  );
}
