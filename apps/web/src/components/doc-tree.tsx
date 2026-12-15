"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type DragEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import { createChildPage } from "@/app/(app)/actions";
import { deletePage } from "@/app/(app)/pages/[pageId]/page-actions";
import { useTranslations } from "next-intl";
import { useDisplayTitle } from "@/i18n/use-display-title";
import { showAlert, showConfirm } from "./dialog";
import { getDraggedPage, setDraggedPage, useConfirmAndMovePage } from "./move-page";
import { withBasePath } from "@/lib/base-path";
import { markSidebarHydrated, rememberExpanded, rememberedExpanded, sidebarHydrated } from "@/lib/sidebar-expanded";
import { Icon } from "./icons";
import styles from "./doc-tree.module.css";

type DropZone = "before" | "after" | "into";
type MoveTarget = { parentId: string; beforeId: string | null };

const DRAG_TYPE = "application/x-knowlective-page";
// A knowledge root being reordered (rootReorder): not a page move.
const ROOT_DRAG_TYPE = "application/x-knowlective-root";
// Hovering a collapsed page this long while dragging expands it.
const EXPAND_DELAY_MS = 600;

export type DocTreeNode = {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  // Last change, ms since the epoch.
  updatedAt: number;
  // Someone not logged in can open it (a globe after the title).
  isPublic?: boolean;
  // The user has EDIT on this page.
  canEdit: boolean;
  // The page is locked (read-only for everyone until unlocked).
  locked: boolean;
  // Child pages can be added under it: EDIT, and no lock covering its
  // child pages.
  canAddChild: boolean;
  // A shortcut (lib/shortcuts.ts): the page it opens, null when the viewer
  // can't open it (its title is then not shown either).
  shortcut?: { targetId: string | null } | null;
  // A presentation: it holds slides, and takes no other page.
  presentation?: boolean;
};

// The visible part of one knowledge root's page tree. It starts at the
// entry pages (the root page, and/or subtrees shared without their parent).
// The path to the current page starts expanded, and so do the pages expanded
// before in this tab (lib/sidebar-expanded.ts): opening a page leaves the
// other trees as they were.
//
// Pages can be dragged: onto the upper/lower edge of a row to go before/after
// it, onto the middle to become its last child. The server checks every move
// (lib/page-move.ts); a change of parent is confirmed first.
const noSubscription = () => () => {};

export function DocTree({
  nodes,
  entryIds,
  currentPageId,
  currentTitle,
  maxDepth,
  rootReorder,
  rootBadge,
  rootIcon,
  childLimit = null,
  pins,
  personal = false,
}: {
  nodes: DocTreeNode[];
  entryIds: string[];
  // Null when no page is open (e.g. the empty home screen).
  currentPageId: string | null;
  // Live title of the open page, so renaming shows here before it's saved.
  currentTitle?: string;
  maxDepth: number;
  // The user's setting (User.sidebarChildLimit): a page with more child pages
  // than this lists only this many, the most recently changed (newest first),
  // plus the one on the way to the open page, and a row saying how many others
  // there are, which lists them all in place. Null: always all.
  childLimit?: number | null;
  // The pages pinned at the top of the sidebar, and pinning or unpinning one
  // (a shortcut's row does it for the page it opens). Not for someone not
  // logged in.
  pins?: { ids: Set<string>; busy: boolean; set: (pageId: string, pin: boolean) => void };
  // Set when the knowledge roots can be reordered (Sidebar): the root page's
  // row is then dragged to move the whole root among the others — not to
  // move the page, which a root page can't be — and Alt+↑/↓ on its link does
  // the same from the keyboard. Where it lands is up to the Sidebar.
  rootReorder?: { onDragStart: () => void; onDragEnd: () => void; onKeyMove: (by: -1 | 1) => void };
  // A label after the root page's title (e.g. "personal" for a personal root).
  rootBadge?: string;
  // The knowledge root's favicon, before the root page's title.
  rootIcon?: string;
  // The user's personal root: pages from other roots can't be dropped in it.
  personal?: boolean;
}) {
  const t = useTranslations("docTree");
  const tp = useTranslations("pins");
  const displayTitle = useDisplayTitle();
  const confirmAndMovePage = useConfirmAndMovePage();
  const { byId, childrenOf } = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const childrenOf = new Map<string, DocTreeNode[]>();
    for (const n of nodes) {
      if (!n.parentId) continue;
      childrenOf.set(n.parentId, [...(childrenOf.get(n.parentId) ?? []), n]);
    }
    return { byId, childrenOf };
  }, [nodes]);

  // The open page and the pages above it: under a page with many children,
  // the one of them on this path is the one listed.
  const onPath = useMemo(() => {
    const path = new Set<string>();
    for (let id = currentPageId, i = 0; id && byId.has(id) && i <= maxDepth; i++) {
      path.add(id);
      id = byId.get(id)?.parentId ?? null;
    }
    return path;
  }, [byId, currentPageId, maxDepth]);
  // The parent whose full list of child pages is open.
  // Pages whose "N more" row was opened: all their child pages are listed.
  const [showAll, setShowAll] = useState<Set<string>>(() => new Set());

  // The path to the open page (plus the page itself, to show its children).
  const pathOf = (pageId: string | null) => {
    const open = new Set<string>();
    if (!pageId || !byId.has(pageId)) return open;
    open.add(pageId);
    // Walk up from the page; the depth cap also stops a corrupted cycle.
    let cursor = byId.get(pageId)?.parentId ?? null;
    for (let i = 0; cursor && i <= maxDepth; i++) {
      open.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return open;
  };
  // Hydrating, the tree is drawn as the server drew it (the path only; there
  // is no sessionStorage there); the pages expanded before are added on the
  // render just after (`afterHydration` turns true).
  const [hydrating] = useState(() => !sidebarHydrated());
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const open = pathOf(currentPageId);
    if (!hydrating) for (const id of rememberedExpanded()) if (byId.has(id)) open.add(id);
    return open;
  });
  const afterHydration = useSyncExternalStore(noSubscription, () => true, () => false);
  const [merged, setMerged] = useState(!hydrating);
  if (!merged && afterHydration) {
    setMerged(true);
    setExpanded((prev) => new Set([...prev, ...[...rememberedExpanded()].filter((id) => byId.has(id))]));
  }
  useEffect(markSidebarHydrated, []);
  // Another page opened without the tree being drawn again: its path opens too.
  const [pathFor, setPathFor] = useState(currentPageId);
  if (pathFor !== currentPageId) {
    setPathFor(currentPageId);
    setExpanded((prev) => new Set([...prev, ...pathOf(currentPageId)]));
  }
  // Kept for the tab, for the next page's sidebar.
  // (Not before the remembered pages are added: that would forget them.)
  useEffect(() => {
    if (merged) rememberExpanded(byId.keys(), expanded);
  }, [byId, expanded, merged]);

  const router = useRouter();
  const [moving, startMoving] = useTransition();
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const expandTimer = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const cancelExpand = () => {
    if (expandTimer.current) clearTimeout(expandTimer.current.timer);
    expandTimer.current = null;
  };
  useEffect(() => () => {
    if (expandTimer.current) clearTimeout(expandTimer.current.timer);
  }, []);

  const canDrag = (node: DocTreeNode) =>
    !moving && node.parentId !== null && (node.canEdit || !!byId.get(node.parentId)?.canEdit);

  const subtreeOf = (id: string) => {
    const result = new Set<string>();
    const walk = (nodeId: string, depth: number) => {
      if (result.has(nodeId) || depth > maxDepth) return;
      result.add(nodeId);
      for (const c of childrenOf.get(nodeId) ?? []) walk(c.id, depth + 1);
    };
    walk(id, 0);
    return result;
  };

  // Where dropping on `node` in `zone` would put the dragged page, or null
  // if the user can't (a before/after that isn't allowed falls back to into).
  const targetFor = (node: DocTreeNode, zone: DropZone): { zone: DropZone; target: MoveTarget } | null => {
    const d = getDraggedPage();
    if (!d || d.subtree.has(node.id) || (personal && !d.personal)) return null;
    // A slide goes into another presentation, wherever on its row it's dropped.
    if (d.slide) {
      if (!node.presentation || !node.canEdit || !d.canEdit || node.id === d.parentId) return null;
      return { zone: "into", target: { parentId: node.id, beforeId: null } };
    }
    const into = (): { zone: DropZone; target: MoveTarget } | null => {
      if (node.presentation) return null;
      if (!node.canEdit || (node.id !== d.parentId && !d.canEdit)) return null;
      return { zone: "into", target: { parentId: node.id, beforeId: null } };
    };
    if (zone === "into") return into();
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    // Entry pages have no visible siblings to be ordered among.
    if (!parent || entryIds.includes(node.id) || !parent.canEdit || (parent.id !== d.parentId && !d.canEdit)) {
      return into();
    }
    const siblings = (childrenOf.get(parent.id) ?? []).filter((c) => c.id !== d.id);
    const beforeId = zone === "before" ? node.id : (siblings[siblings.indexOf(node) + 1]?.id ?? null);
    return { zone, target: { parentId: parent.id, beforeId } };
  };

  // Dropping a page right where it already is.
  const isNoop = (target: MoveTarget) => {
    const d = getDraggedPage();
    if (!d || target.parentId !== d.parentId) return false;
    const siblings = childrenOf.get(d.parentId) ?? [];
    const next = siblings[siblings.findIndex((c) => c.id === d.id) + 1]?.id ?? null;
    return target.beforeId === next;
  };

  const zoneAt = (e: DragEvent<HTMLElement>): DropZone => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    return y < 0.25 ? "before" : y > 0.75 ? "after" : "into";
  };

  const onDragStart = (e: DragEvent<HTMLElement>, node: DocTreeNode, title: string) => {
    setDraggedPage({ id: node.id, title, parentId: node.parentId!, canEdit: node.canEdit, subtree: subtreeOf(node.id), personal });
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(DRAG_TYPE, node.id);
    setDraggingId(node.id);
  };

  const onDragEnd = () => {
    setDraggedPage(null);
    setDraggingId(null);
    setDrop(null);
    cancelExpand();
  };

  const onDragOver = (e: DragEvent<HTMLElement>, node: DocTreeNode, hasChildren: boolean) => {
    if (!getDraggedPage() || moving) return;
    const result = targetFor(node, zoneAt(e));
    if (!result) {
      if (drop?.id === node.id) setDrop(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (drop?.id !== node.id || drop.zone !== result.zone) setDrop({ id: node.id, zone: result.zone });
    if (result.zone === "into" && hasChildren && !expanded.has(node.id)) {
      if (expandTimer.current?.id !== node.id) {
        cancelExpand();
        expandTimer.current = {
          id: node.id,
          timer: setTimeout(() => setExpanded((prev) => new Set(prev).add(node.id)), EXPAND_DELAY_MS),
        };
      }
    } else if (expandTimer.current?.id === node.id) {
      cancelExpand();
    }
  };

  const onDragLeave = (e: DragEvent<HTMLElement>, node: DocTreeNode) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (drop?.id === node.id) setDrop(null);
    if (expandTimer.current?.id === node.id) cancelExpand();
  };

  const onDrop = (e: DragEvent<HTMLElement>, node: DocTreeNode) => {
    e.preventDefault();
    const d = getDraggedPage();
    const result = targetFor(node, zoneAt(e));
    onDragEnd();
    if (!d || !result || isNoop(result.target)) return;
    const { parentId, beforeId } = result.target;
    startMoving(async () => {
      const moved = await confirmAndMovePage({ pageId: d.id, title: d.title, parentId, beforeId });
      if (!moved) return;
      setExpanded((prev) => new Set(prev).add(parentId));
      router.refresh();
    });
  };

  const [creating, startCreating] = useTransition();
  const addChild = (parentId: string, kind: NewPageKind = "DOCUMENT") =>
    startCreating(async () => {
      // On success the action redirects to the new page, which remounts the
      // tree with the path to it expanded.
      const result = await createChildPage(parentId, kind);
      if (result?.error) await showAlert(result.error, { title: t("cannotCreate") });
    });

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const entries = entryIds.map((id) => byId.get(id)).filter((n): n is DocTreeNode => !!n);
  if (entries.length === 0) return null;

  // Asked before the transition: a dialog opened inside it wouldn't show
  // until the transition ends, which waits for the dialog.
  const removeShortcut = async (node: DocTreeNode, title: string) => {
    const ok = await showConfirm(t("removeShortcutConfirm", { title }), {
      title: t("removeShortcut"),
      confirmLabel: t("removeShortcutLabel"),
      danger: true,
    });
    if (!ok) return;
    startMoving(async () => {
      const result = await deletePage(node.id);
      if ("error" in result) await showAlert(result.error, { title: t("removeShortcut") });
      else router.refresh();
    });
  };

  const renderNode = (node: DocTreeNode, depth: number, seen: Set<string>) => {
    const children = (childrenOf.get(node.id) ?? []).filter((c) => !seen.has(c.id));
    // Many: the most recently changed, the one on the path to the open page
    // (if not among them), and a row for the rest.
    const limited = childLimit !== null && children.length > childLimit;
    const all = showAll.has(node.id);
    const listed = limited && !all ? recentChildren(children, onPath, childLimit) : children;
    const unlisted = children.length - listed.length;
    const isOpen = expanded.has(node.id);
    const isCurrent = node.id === currentPageId;
    const title = isCurrent && currentTitle !== undefined ? currentTitle : node.title;
    const shortcut = node.shortcut ?? null;
    // A shortcut opens its target; one the viewer can't open goes nowhere and
    // says so, without the target's title.
    const href = shortcut ? (shortcut.targetId ? `/pages/${shortcut.targetId}` : null) : `/pages/${node.id}`;
    const label =
      shortcut && !shortcut.targetId ? t("shortcutUnavailable") : `${node.icon ? `${node.icon} ` : ""}${displayTitle(title)}`;
    const pinId = shortcut ? shortcut.targetId : node.id;
    const isPinned = pinId !== null && !!pins?.ids.has(pinId);
    const dropZone = drop?.id === node.id ? drop.zone : null;
    const rowClass = [
      isCurrent ? styles.rowCurrent : styles.row,
      dropZone === "before" && styles.dropBefore,
      dropZone === "after" && styles.dropAfter,
      dropZone === "into" && styles.dropInto,
      draggingId === node.id && styles.dragging,
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <li key={node.id} data-ui="DocTree.item" data-id={node.id}>
        <div
          className={rowClass}
          style={{ paddingLeft: 4 + depth * 14 }}
          data-ui="DocTree.row"
          data-id={node.id}
          data-drop={dropZone ?? undefined}
          draggable={canDrag(node) || (node.parentId === null && !!rootReorder)}
          title={node.parentId === null && rootReorder ? t("reorderHint") : undefined}
          onDragStart={(e) => {
            if (node.parentId === null && rootReorder) {
              e.dataTransfer.effectAllowed = "move";
              // Needed for the drag to start in Firefox; the value isn't used.
              e.dataTransfer.setData(ROOT_DRAG_TYPE, node.id);
              rootReorder.onDragStart();
              return;
            }
            onDragStart(e, node, title);
          }}
          onDragEnd={() => {
            onDragEnd();
            rootReorder?.onDragEnd();
          }}
          onDragOver={(e) => onDragOver(e, node, children.length > 0)}
          onDragLeave={(e) => onDragLeave(e, node)}
          onDrop={(e) => onDrop(e, node)}
        >
          {children.length > 0 ? (
            <button
              type="button"
              className={styles.toggle}
              data-ui="DocTree.toggle"
              aria-label={isOpen ? t("collapse") : t("expand")}
              aria-expanded={isOpen}
              onClick={() => toggle(node.id)}
            >
              {/* Drawn, not a "▸" character: those come out tiny and differ by font. Turned by CSS when open. */}
              <svg className={styles.chevron} viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : (
            <span className={styles.toggleSpacer} />
          )}
          {href === null ? (
            <span className={styles.linkUnavailable} data-ui="DocTree.unavailableShortcut" data-id={node.id}>
              {label}
            </span>
          ) : (
            <Link
              href={href}
              className={styles.link}
              data-ui={shortcut ? "DocTree.shortcutLink" : "DocTree.link"}
              data-id={node.id}
              aria-current={isCurrent ? "page" : undefined}
              onKeyDown={(e) => {
                if (node.parentId !== null || !rootReorder || !e.altKey) return;
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                rootReorder.onKeyMove(e.key === "ArrowUp" ? -1 : 1);
              }}
              // The row is dragged, not the link (that would drag its URL).
              draggable={false}
            >
              {node.parentId === null && rootIcon && (
                // eslint-disable-next-line @next/next/no-img-element -- a small icon from our own API
                <img src={withBasePath(rootIcon)} alt="" width={16} height={16} className={styles.rootIcon} data-ui="DocTree.rootIcon" />
              )}
              {label}
            </Link>
          )}
          {shortcut && (
            <span className={styles.shortcutMark} title={t("shortcut")} aria-label={t("shortcut")} data-ui="DocTree.shortcutStatus">
              ↗
            </span>
          )}
          {shortcut && node.canEdit && !node.locked && (
            <button
              type="button"
              className={styles.add}
              data-ui="DocTree.removeShortcutButton"
              data-id={node.id}
              aria-label={t("removeShortcut")}
              title={t("removeShortcut")}
              disabled={moving}
              onClick={() => void removeShortcut(node, shortcut.targetId ? displayTitle(title) : t("shortcutUnavailable"))}
            >
              ×
            </button>
          )}
          {node.isPublic && (
            <span className={styles.public} title={t("public")} aria-label={t("public")} data-ui="DocTree.publicStatus" data-id={node.id}>
              <Icon name="globe" size={14} />
            </span>
          )}
          {node.parentId === null && rootBadge && (
            <span className={styles.badge} data-ui="DocTree.rootBadge">
              {rootBadge}
            </span>
          )}
          {node.locked && (
            <span className={styles.lock} title={t("locked")} aria-label={t("locked")} data-ui="DocTree.lockStatus" data-id={node.id}>
              🔒
            </span>
          )}
          {pins && pinId && (
            <button
              type="button"
              className={styles.pin}
              data-ui="DocTree.pinButton"
              data-id={node.id}
              aria-pressed={isPinned}
              aria-label={isPinned ? tp("unpin") : tp("pin")}
              title={isPinned ? tp("unpin") : tp("pin")}
              disabled={pins.busy}
              onClick={() => pins.set(pinId, !isPinned)}
            >
              <Icon name={isPinned ? "pinFilled" : "pin"} size={14} />
            </button>
          )}
          {node.canAddChild && <AddPageMenu parentId={node.id} disabled={creating} onAdd={(kind) => addChild(node.id, kind)} />}
        </div>
        {isOpen && children.length > 0 && depth < maxDepth && (
          <ul className={styles.list}>
            {listed.map((c) => renderNode(c, depth + 1, new Set([...seen, c.id])))}
            {limited && (
              <li>
                <button
                  type="button"
                  className={styles.moreRow}
                  style={{ paddingLeft: 4 + (depth + 1) * 14 + 24 }}
                  data-ui={all ? "DocTree.lessButton" : "DocTree.moreButton"}
                  data-id={node.id}
                  aria-expanded={all}
                  onClick={() =>
                    setShowAll((prev) => {
                      const next = new Set(prev);
                      if (all) next.delete(node.id);
                      else next.add(node.id);
                      return next;
                    })
                  }
                >
                  {all ? t("fewerChildren") : t("moreChildren", { count: unlisted })}
                </button>
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <nav aria-label={t("label")} data-ui="DocTree" aria-busy={moving}>
      <ul className={styles.list}>{entries.map((e) => renderNode(e, 0, new Set([e.id])))}</ul>
    </nav>
  );
}

// Of many child pages, the ones listed: the `limit` most recently changed,
// newest first, and the one on the path to the open page.
function recentChildren(children: DocTreeNode[], onPath: Set<string>, limit: number): DocTreeNode[] {
  const recent = [...children].sort((a, b) => b.updatedAt - a.updatedAt);
  const listed = recent.slice(0, limit);
  const open = recent.slice(limit).find((c) => onPath.has(c.id));
  return open ? [...listed, open] : listed;
}

type NewPageKind = "DOCUMENT" | "WHITEBOARD" | "PRESENTATION";

// The row's "＋": a menu to add a child page: a document, a whiteboard or a
// presentation.
// Put in the body, position: fixed: inside the sidebar (sticky, so a stacking
// context of its own) it would go under the page beside it.
function AddPageMenu({ parentId, disabled, onAdd }: { parentId: string; disabled: boolean; onAdd: (kind: NewPageKind) => void }) {
  const t = useTranslations("docTree");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const close = () => setPos(null);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // A fixed menu would drift away from its row.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const choose = (kind: NewPageKind) => {
    setPos(null);
    onAdd(kind);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={styles.add}
        data-ui="AddPageMenu.toggleButton"
        data-id={parentId}
        aria-label={t("addChild")}
        title={t("addChild")}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) return setPos(null);
          const r = buttonRef.current!.getBoundingClientRect();
          // Kept inside the window: the button is at the sidebar's right edge.
          setPos({
            top: r.bottom + 4,
            left: Math.max(8, Math.min(r.left, window.innerWidth - 208)),
          });
        }}
      >
        ＋
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className={styles.addMenu}
            style={{ top: pos.top, left: pos.left }}
            data-ui="AddPageMenu"
            data-id={parentId}
          >
            <button
              type="button"
              role="menuitem"
              className={styles.addMenuItem}
              data-ui="AddPageMenu.documentItem"
              onClick={() => choose("DOCUMENT")}
            >
              <span className={styles.addMenuIcon} aria-hidden>
                📄
              </span>
              {t("addDocument")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.addMenuItem}
              data-ui="AddPageMenu.whiteboardItem"
              onClick={() => choose("WHITEBOARD")}
            >
              <span className={styles.addMenuIcon} aria-hidden>
                ▦
              </span>
              {t("addWhiteboard")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.addMenuItem}
              data-ui="AddPageMenu.presentationItem"
              onClick={() => choose("PRESENTATION")}
            >
              <span className={styles.addMenuIcon} aria-hidden>
                ▭
              </span>
              {t("addPresentation")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
