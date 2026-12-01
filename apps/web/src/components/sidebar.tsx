"use client";

import { Avatar } from "./avatar";
import type { AvatarLook } from "@/lib/avatar-check";
import Link from "next/link";
import { withBasePath } from "@/lib/base-path";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { logout, saveRootOrder } from "@/app/(app)/actions";
import { showAlert } from "./dialog";
import { DocTree, type DocTreeNode } from "./doc-tree";
import { PinnedPages } from "./pinned-pages";
import { usePagePin } from "./use-page-pin";
import { AccountIcon, AdminIcon, BellIcon, LoginIcon, LogoutIcon, TrashIcon } from "./sidebar-icons";
import type { Brand as BrandSettings } from "@/lib/brand";
import { Brand } from "./brand";
import styles from "./sidebar.module.css";

const rank = (order: string[], id: string) => {
  const i = order.indexOf(id);
  return i === -1 ? Number.MAX_SAFE_INTEGER : i;
};

export type SidebarTree = {
  rootId: string;
  rootPageId: string | null;
  // The user's own personal knowledge root.
  personal: boolean;
  // The root's favicon (lib/root-favicon.ts), by its name; null: none.
  favicon?: string | null;
  pages: DocTreeNode[];
  entryIds: string[];
};

// App-wide navigation: the pages the user pinned, every knowledge root they
// can see (as its root page), then subtrees shared without their parent, then account links.
// Only the tree containing the open page starts expanded.
export function Sidebar({
  trees,
  currentPageId,
  currentTitle,
  maxDepth,
  userName,
  userId,
  userAvatar = null,
  canCreateRoot,
  canOpenAdmin,
  guest = false,
  searchQuery = "",
  brand,
  unreadNotifications = 0,
  childLimit = null,
  pinned = [],
}: {
  trees: SidebarTree[];
  currentPageId: string | null;
  currentTitle?: string;
  maxDepth: number;
  userName: string;
  userId?: string;
  userAvatar?: AvatarLook | null;
  canCreateRoot: boolean;
  canOpenAdmin: boolean;
  // Someone not logged in, viewing public pages: no search, no account links.
  guest?: boolean;
  // Prefills the search box (on the search screen).
  searchQuery?: string;
  // The bell's count.
  unreadNotifications?: number;
  brand: BrandSettings;
  // User.sidebarChildLimit (DocTree).
  childLimit?: number | null;
  // The pages pinned (User.pinnedPageIds) that the user can open, in order.
  pinned?: string[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const tr = useTranslations("sidebar");
  const tn = useTranslations("notifications");
  const tp = useTranslations("pins");
  const { pending: pinning, setPin } = usePagePin();
  const pinnedIds = useMemo(() => new Set(pinned), [pinned]);
  const pinnedPages = useMemo(() => {
    const byId = new Map(trees.flatMap((t) => t.pages.map((p) => [p.id, p] as const)));
    return pinned.flatMap((id) => byId.get(id) ?? []);
  }, [trees, pinned]);
  // Pins are the signed-in user's own.
  const pins = guest ? undefined : { ids: pinnedIds, busy: pinning, set: setPin };
  const listed = trees.filter((t) => t.rootPageId && t.entryIds.includes(t.rootPageId));
  // Knowledge root order: this user's own (User.rootOrder), changed by
  // dragging a root's row. Shown at once, then saved; the next data from the
  // server has it too.
  const [order, setOrder] = useState<string[] | null>(null);
  const [draggedRoot, setDraggedRoot] = useState<string | null>(null);
  const [rootDrop, setRootDrop] = useState<{ id: string; after: boolean } | null>(null);
  const rootTrees = order
    ? [...listed].sort((a, b) => rank(order, a.rootId) - rank(order, b.rootId))
    : listed;
  // The order is saved per user: not for someone not logged in.
  const reorderable = rootTrees.length > 1 && !guest;

  const saveOrder = async (next: string[]) => {
    const previous = order;
    setOrder(next);
    const result = await saveRootOrder(next).catch(() => ({ error: tr("saveFailed") }));
    if (result.error) {
      setOrder(previous);
      await showAlert(result.error);
      return;
    }
    router.refresh();
  };
  // `id` placed before the root now at `beforeIndex` (the list's length = last).
  const moveRoot = (id: string, beforeIndex: number) => {
    const ids = rootTrees.map((t) => t.rootId);
    const from = ids.indexOf(id);
    const next = ids.filter((x) => x !== id);
    next.splice(beforeIndex > from ? beforeIndex - 1 : beforeIndex, 0, id);
    if (next.join() !== ids.join()) void saveOrder(next);
  };
  const endRootDrag = () => {
    setDraggedRoot(null);
    setRootDrop(null);
  };
  // Entry pages other than a visible root page: shared without their parent.
  const shared = trees
    .map((t) => ({ ...t, entryIds: t.entryIds.filter((id) => id !== t.rootPageId) }))
    .filter((t) => t.entryIds.length > 0);

  return (
    <div className={styles.sidebar} data-ui="Sidebar">
      <Brand brand={brand} />
      {/* A plain GET form, so it works before hydration too. */}
      {!guest && (
      <form action={withBasePath("/search")} role="search" className={styles.search} data-ui="Sidebar.searchForm">
        <input
          type="search"
          name="q"
          defaultValue={searchQuery}
          maxLength={100}
          placeholder={tr("search")}
          aria-label={tr("searchLabel")}
          className={styles.searchInput}
          data-ui="Sidebar.searchInput"
        />
      </form>
      )}

      <div className={styles.scroll}>
        {/* At the top so it stays reachable however many roots are listed. */}
        {canCreateRoot && (
          <Link href="/roots/new" className={pathname === "/roots/new" ? styles.actionCurrent : styles.action}>
            {tr("newRoot")}
          </Link>
        )}
        {pinnedPages.length > 0 && (
          <div className={styles.pinned}>
            <div className={styles.sectionLabel}>{tp("heading")}</div>
            <PinnedPages
              pages={pinnedPages}
              currentPageId={currentPageId}
              currentTitle={currentTitle}
              busy={pinning}
              onUnpin={(id) => setPin(id, false)}
            />
          </div>
        )}
        {rootTrees.length === 0 && shared.length === 0 && (
          <p className={styles.empty}>{tr("nothingVisible")}</p>
        )}
        {rootTrees.map((t, i) => (
          // Drop target for a root being reordered: the upper half of its
          // own row puts it before this one, anywhere lower after. (A page
          // being moved is handled by the DocTree inside and passes by.)
          <div
            key={t.rootId}
            className={
              rootDrop?.id === t.rootId && draggedRoot !== t.rootId
                ? rootDrop.after
                  ? styles.rootDropAfter
                  : styles.rootDropBefore
                : undefined
            }
            data-ui="Sidebar.root"
            data-id={t.rootId}
            onDragOver={(e) => {
              if (!draggedRoot) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              // (Its own row is the tree's first; its height goes with the text size.)
              const box = (e.currentTarget.querySelector('[data-ui="DocTree.row"]') ?? e.currentTarget).getBoundingClientRect();
              const after = e.clientY > box.top + box.height / 2;
              if (rootDrop?.id !== t.rootId || rootDrop.after !== after) setRootDrop({ id: t.rootId, after });
            }}
            onDrop={(e) => {
              if (!draggedRoot) return;
              e.preventDefault();
              if (rootDrop) moveRoot(draggedRoot, i + (rootDrop.after ? 1 : 0));
              endRootDrag();
            }}
          >
            <DocTree
              nodes={t.pages}
              entryIds={[t.rootPageId!]}
              currentPageId={currentPageId}
              currentTitle={currentTitle}
              maxDepth={maxDepth}
              childLimit={childLimit}
              pins={pins}
              rootBadge={t.personal ? tr("personal") : undefined}
              personal={t.personal}
              rootIcon={t.favicon ?? undefined}
              rootReorder={
                reorderable
                  ? {
                      onDragStart: () => setDraggedRoot(t.rootId),
                      onDragEnd: endRootDrag,
                      onKeyMove: (by) => {
                        if (i + by >= 0 && i + by < rootTrees.length) moveRoot(t.rootId, by < 0 ? i - 1 : i + 2);
                      },
                    }
                  : undefined
              }
            />
          </div>
        ))}
        {shared.length > 0 && (
          <>
            <div className={styles.sectionLabel}>{guest ? tr("publicPages") : tr("sharedPages")}</div>
            {shared.map((t) => (
              <DocTree
                key={`shared-${t.rootId}`}
                nodes={t.pages}
                entryIds={t.entryIds}
                currentPageId={currentPageId}
                currentTitle={currentTitle}
                maxDepth={maxDepth}
                childLimit={childLimit}
                pins={pins}
              />
            ))}
          </>
        )}
      </div>

      {guest ? (
        <div className={styles.footer}>
          <Link
            href={`/login?next=${encodeURIComponent(pathname)}`}
            className={styles.footerLink}
            data-ui="Sidebar.loginLink"
          >
            <LoginIcon />
            {tr("login")}
          </Link>
        </div>
      ) : (
      <div className={styles.footer}>
        <span className={styles.user} title={userName} data-ui="Sidebar.user">
          {userId && <Avatar userId={userId} name={userName} look={userAvatar} size={22} />}
          <span className={styles.userName}>{userName}</span>
        </span>
        <Link
          href="/notifications"
          className={styles.footerIcon}
          aria-label={unreadNotifications > 0 ? tn("sidebarUnread", { count: unreadNotifications }) : tn("sidebar")}
          title={unreadNotifications > 0 ? tn("sidebarUnread", { count: unreadNotifications }) : tn("sidebar")}
          data-ui="Sidebar.notificationsLink"
        >
          <BellIcon />
          {unreadNotifications > 0 && (
            <span className={styles.unreadBadge} data-ui="Sidebar.unreadStatus">
              {unreadNotifications > 99 ? "99+" : unreadNotifications}
            </span>
          )}
        </Link>
        <Link href="/account" className={styles.footerIcon} aria-label={tr("account")} title={tr("account")} data-ui="Sidebar.accountLink">
          <AccountIcon />
        </Link>
        <Link href="/trash" className={styles.footerIcon} aria-label={tr("trash")} title={tr("trash")} data-ui="Sidebar.trashLink">
          <TrashIcon />
        </Link>
        {canOpenAdmin && (
          <Link href="/admin" className={styles.footerIcon} aria-label={tr("admin")} title={tr("admin")} data-ui="Sidebar.adminLink">
            <AdminIcon />
          </Link>
        )}
        <form action={logout} className={styles.logoutForm}>
          <button type="submit" className={styles.footerIcon} aria-label={tr("logout")} title={tr("logout")} data-ui="Sidebar.logoutButton">
            <LogoutIcon />
          </button>
        </form>
      </div>
      )}
    </div>
  );
}
