// The views of a child page table (its `views` prop): like a database's views,
// tabs over the table that show the same child pages, columns and values in
// another layout — a table, board, calendar, timeline, list or gallery —
// each with its own filter, sort and settings for everyone (and, over them,
// each viewer's own filter and sort: child-filter.tsx, keyed by viewKey()).
//
// The first view the block had, MAIN_VIEW, is a table whose settings stay
// in the block's own props (order, hidden, sort, filter, summary), as before
// views: so a block without `views` is that table alone, and everything that
// reads those props (the API, the export, copies of pages) goes on working.
// The other views keep theirs in the JSON, in the same forms as the blocks'
// props (block-configs.ts). Which view is shown is each viewer's own (kept in
// the browser), not the block's.
//
// From the shared document: parseViews() checks everything. Shared by the
// editor and the server (copies of pages) — keep dependency-free (unit
// tests: test/child-views.test.ts).

import { filtersPeople, mapFiltersPeople } from "./table-view";

export const VIEW_LAYOUTS = ["table", "board", "calendar", "timeline", "list", "gallery"] as const;
export type ViewLayout = (typeof VIEW_LAYOUTS)[number];
export const isViewLayout = (v: unknown): v is ViewLayout => (VIEW_LAYOUTS as readonly unknown[]).includes(v);

// The layouts that need a start and an end date (made when such a view is
// added, if the page hasn't got them: child-views.tsx).
export const DATED_LAYOUTS: readonly ViewLayout[] = ["calendar", "timeline"];

export const MAIN_VIEW = "main";
export const MAX_VIEWS = 20;
export const MAX_VIEW_NAME = 50;

// A view's own settings (all strings, as the blocks' props). Unused ones for
// its layout stay, so switching a view's layout back keeps them.
export const VIEW_SETTINGS = ["order", "hidden", "sort", "filter", "summary", "groupBy", "subGroupBy", "dateBy", "endBy", "ganttRange"] as const;
export type ViewSetting = (typeof VIEW_SETTINGS)[number];

export type ChildView = { id: string; name: string; layout: ViewLayout } & Partial<Record<ViewSetting, string>>;

const ID = /^[A-Za-z0-9_-]{1,16}$/;
// The longest a setting's string is kept (a filter's JSON is the long one).
const MAX_SETTING_LENGTH = 20_000;

const mainView = (name = ""): ChildView => ({ id: MAIN_VIEW, name, layout: "table" });

// The views as kept in the prop: always the main view, once; each view a
// known layout with a unique id. What doesn't fit is left out.
export function parseViews(raw: unknown): ChildView[] {
  let list: unknown = [];
  if (typeof raw === "string" && raw !== "") {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  const views: ChildView[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(list) ? list : []) {
    if (views.length >= MAX_VIEWS) break;
    if (!item || typeof item !== "object") continue;
    const v = item as Record<string, unknown>;
    if (typeof v.id !== "string" || !ID.test(v.id) || seen.has(v.id)) continue;
    const name = typeof v.name === "string" ? cleanName(v.name) : "";
    if (v.id === MAIN_VIEW) {
      seen.add(v.id);
      views.push(mainView(name));
      continue;
    }
    if (!isViewLayout(v.layout)) continue;
    const view: ChildView = { id: v.id, name, layout: v.layout };
    for (const key of VIEW_SETTINGS) {
      const value = v[key];
      if (typeof value === "string" && value !== "" && value.length <= MAX_SETTING_LENGTH) view[key] = value;
    }
    seen.add(v.id);
    views.push(view);
  }
  if (!seen.has(MAIN_VIEW)) views.unshift(mainView());
  return views;
}

// The prop's value: "" while there's only the main view, unnamed.
export function serializeViews(views: ChildView[]): string {
  if (views.length === 1 && views[0].id === MAIN_VIEW && !views[0].name) return "";
  return JSON.stringify(views.map((v) => (v.id === MAIN_VIEW ? { id: v.id, name: v.name, layout: "table" } : v)));
}

export const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_VIEW_NAME);

// Where each viewer's own filter and sort of a view are kept (TableViewPref's
// blockId): the main view's are the block's, as before views.
export const viewKey = (blockId: string, viewId: string) => (viewId === MAIN_VIEW ? blockId : `${blockId}__${viewId}`);

// A new view's id, not one of `views`.
export function newViewId(views: ChildView[], random: () => number = Math.random): string {
  for (;;) {
    const id = `v${Math.floor(random() * 36 ** 6)
      .toString(36)
      .padStart(6, "0")}`;
    if (!views.some((v) => v.id === id)) return id;
  }
}

// The views with one changed (its name, layout or settings). The main view
// keeps its layout and settings in the block's props: only its name here.
export function updateView(views: ChildView[], id: string, change: Partial<Omit<ChildView, "id">>): ChildView[] {
  return views.map((v) => {
    if (v.id !== id) return v;
    if (v.id === MAIN_VIEW) return change.name === undefined ? v : { ...v, name: cleanName(change.name) };
    const next: ChildView = { ...v };
    if (change.name !== undefined) next.name = cleanName(change.name);
    if (change.layout !== undefined && isViewLayout(change.layout)) next.layout = change.layout;
    for (const key of VIEW_SETTINGS) {
      const value = change[key];
      if (value === undefined) continue;
      if (value === "") delete next[key];
      else next[key] = value;
    }
    return next;
  });
}

// A view moved by one place (-1 left, 1 right).
export function moveView(views: ChildView[], id: string, by: -1 | 1): ChildView[] {
  const from = views.findIndex((v) => v.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= views.length) return views;
  const next = [...views];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// The people the views' filters name, and the views with them mapped (null:
// removed), for copies of the page (lib/page-transfer/format.ts).
export function viewsPeople(raw: unknown): string[] {
  return parseViews(raw).flatMap((v) => (v.filter ? filtersPeople(v.filter) : []));
}

export function mapViewsPeople(raw: unknown, map: (id: string) => string | null): unknown {
  if (viewsPeople(raw).length === 0) return raw;
  return serializeViews(
    parseViews(raw).map((v) => {
      if (!v.filter) return v;
      const filter = mapFiltersPeople(v.filter, map) as string;
      const next = { ...v };
      if (filter) next.filter = filter;
      else delete next.filter;
      return next;
    }),
  );
}
