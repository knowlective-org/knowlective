// The sidebar's expanded pages (components/doc-tree.tsx), kept for the tab:
// every page screen draws its own sidebar, so following a link remounts the
// trees, and without this they would go back to only the path to the new
// page. Kept in sessionStorage (one tab's, gone when it closes; survives a
// reload) as one list of page ids for all the trees (ids are unique).

const KEY = "knowlective-sidebar-expanded";
// The most kept: a long-lived tab expanding page after page shouldn't grow
// the list forever (the oldest go first).
const MAX = 2000;

let ids: Set<string> | null = null;

function load(): Set<string> {
  if (ids) return ids;
  ids = new Set();
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(parsed)) for (const id of parsed) if (typeof id === "string") ids.add(id);
  } catch {
    // Unreadable or not allowed: start empty.
  }
  return ids;
}

export function rememberedExpanded(): ReadonlySet<string> {
  return load();
}

// Records which of a tree's pages are expanded now.
export function rememberExpanded(treeIds: Iterable<string>, expanded: ReadonlySet<string>) {
  const all = load();
  let changed = false;
  for (const id of treeIds) {
    const want = expanded.has(id);
    if (want === all.has(id)) continue;
    if (want) all.add(id);
    else all.delete(id);
    changed = true;
  }
  if (!changed) return;
  while (all.size > MAX) all.delete(all.values().next().value!);
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...all]));
  } catch {
    // Private mode and the like: kept for this page only.
  }
}

// Set once the app has hydrated: before that the sidebar is drawn as the
// server drew it (no sessionStorage there), so the remembered pages are
// added after hydrating; after it (a link followed), a new sidebar starts
// with them.
let hydrated = false;
export const sidebarHydrated = () => hydrated;
export const markSidebarHydrated = () => {
  hydrated = true;
};
