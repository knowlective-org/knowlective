// What a child page table, board, calendar (or list: its sort) shows. The
// filter and sort for everyone are the block's (its `filter` and `sort`
// props); over them, a person's own view: their filters and sort, saved
// to their account (TableViewPref; Server Actions loadTableView /
// saveTableView in child-pages-actions.ts) and applied in the browser.
// Shared by the block (browser) and the Server Actions — keep dependency-free.
//
// The view comes back from the client, and the block's filter is in the
// shared document: normalizeView() and parseFilters() check them.

// One condition per column: the row must match every condition.
//   text   — the cell contains the words (title, text columns)
//   values — the cell is one of these (select options, users; "" = empty)
//   people — the same for people ("" = empty): apart from options, so that
//            copies of the page can tell whose ids they are (views saved
//            before this have "values" for both)
//   dates  — the cell's date is within from..to (YYYY-MM-DD, either may be "")
export type FilterCondition =
  | { kind: "text"; q: string }
  | { kind: "values"; ids: string[] }
  | { kind: "people"; ids: string[] }
  | { kind: "dates"; from: string; to: string };

export type Filters = Record<string, FilterCondition>;

export type TableView = {
  // "<key>:asc" / "<key>:desc", "" for creation order; null to follow the
  // table's own sort (the one set for everyone).
  sort: string | null;
  // By column key (built-in names, column ids, or "title"). None: the
  // block's own (for everyone) apply…
  filters: Filters;
  // …unless everything is to be shown whatever they are.
  showAll?: true;
};

export const EMPTY_VIEW: TableView = { sort: null, filters: {} };

const MAX_FILTERS = 40;
const MAX_QUERY_LENGTH = 200;
const MAX_VALUES = 100;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^(\d{4}-\d{2}-\d{2})?$/;

export function isEmptyView(view: TableView): boolean {
  return view.sort === null && !hasOwnFilters(view);
}

// Whether the view's filters are used in place of the block's.
export function hasOwnFilters(view: TableView): boolean {
  return !!view.showAll || Object.keys(view.filters).length > 0;
}

// The view with these filters chosen: none of its own when they're the
// block's (`shared`).
export function withFilters(view: TableView, filters: Filters, shared: Filters): TableView {
  const { sort } = view;
  if (serializeFilters(filters) === serializeFilters(shared)) return { sort, filters: {} };
  return Object.keys(filters).length > 0 ? { sort, filters } : { sort, filters: {}, showAll: true };
}

// The block's filter: as kept in its `filter` prop ("" = none), in the same
// form whatever order it was chosen in.
export function serializeFilters(filters: Filters): string {
  const clean = normalizeView({ filters })?.filters ?? {};
  const keys = Object.keys(clean).sort();
  if (keys.length === 0) return "";
  return JSON.stringify(
    Object.fromEntries(keys.map((key) => [key, "ids" in clean[key] ? { ...clean[key], ids: [...clean[key].ids].sort() } : clean[key]])),
  );
}

export function parseFilters(raw: unknown): Filters {
  if (typeof raw !== "string" || raw === "") return {};
  try {
    return normalizeView({ filters: JSON.parse(raw) })?.filters ?? {};
  } catch {
    return {};
  }
}

// The filters that apply to the columns as they are now. `optionsOf`: a
// column's option ids, null for one without options, undefined for one that's
// gone (its filter is left out, rather than hiding every row, like options
// that are gone).
export function currentFilters(filters: Filters, optionsOf: (key: string) => readonly string[] | null | undefined): Filters {
  const out: Filters = {};
  for (const [key, condition] of Object.entries(filters)) {
    const options = optionsOf(key);
    if (options === undefined) continue;
    if (options === null || condition.kind !== "values") {
      out[key] = condition;
      continue;
    }
    const ids = condition.ids.filter((id) => id === "" || options.includes(id));
    if (ids.length > 0) out[key] = { kind: "values", ids };
  }
  return out;
}

// The people the block's filter names, and it with them mapped (null:
// removed), for copies of the page (lib/page-transfer/format.ts).
export function filtersPeople(raw: unknown): string[] {
  return Object.values(parseFilters(raw)).flatMap((c) => (c.kind === "people" ? c.ids.filter(Boolean) : []));
}

export function mapFiltersPeople(raw: unknown, map: (id: string) => string | null): unknown {
  if (filtersPeople(raw).length === 0) return raw;
  return serializeFilters(
    Object.fromEntries(
      Object.entries(parseFilters(raw)).map(([key, c]) => [
        key,
        c.kind === "people" ? { ...c, ids: c.ids.flatMap((id) => (id === "" ? [""] : (map(id) ?? []))) } : c,
      ]),
    ),
  );
}

// A clean copy of a view sent by the client, or null if it isn't one.
// Conditions that would match everything (no words, no values, no dates) are
// dropped.
export function normalizeView(raw: unknown): TableView | null {
  if (!raw || typeof raw !== "object") return null;
  const { sort, filters, showAll } = raw as { sort?: unknown; filters?: unknown; showAll?: unknown };
  if (sort !== null && sort !== undefined && (typeof sort !== "string" || !/^([A-Za-z0-9_-]{1,64}:(asc|desc))?$/.test(sort))) {
    return null;
  }
  if (filters !== undefined && (typeof filters !== "object" || filters === null || Array.isArray(filters))) return null;
  const entries = Object.entries((filters ?? {}) as Record<string, unknown>);
  if (entries.length > MAX_FILTERS) return null;
  const clean: Record<string, FilterCondition> = {};
  for (const [key, value] of entries) {
    if (!KEY.test(key) || !value || typeof value !== "object") return null;
    const c = value as Record<string, unknown>;
    if (c.kind === "text") {
      if (typeof c.q !== "string" || c.q.length > MAX_QUERY_LENGTH) return null;
      if (c.q.trim()) clean[key] = { kind: "text", q: c.q.trim() };
    } else if (c.kind === "values" || c.kind === "people") {
      if (!Array.isArray(c.ids) || c.ids.length > MAX_VALUES) return null;
      if (!c.ids.every((id) => typeof id === "string" && (id === "" || KEY.test(id)))) return null;
      const ids = [...new Set(c.ids as string[])];
      if (ids.length > 0) clean[key] = { kind: c.kind, ids };
    } else if (c.kind === "dates") {
      if (typeof c.from !== "string" || typeof c.to !== "string" || !DATE.test(c.from) || !DATE.test(c.to)) return null;
      if (c.from || c.to) clean[key] = { kind: "dates", from: c.from, to: c.to };
    } else {
      return null;
    }
  }
  const view: TableView = { sort: typeof sort === "string" ? sort : null, filters: clean };
  return showAll === true && Object.keys(clean).length === 0 ? { ...view, showAll: true } : view;
}

// For "contains": the same characters however they were typed (full-width,
// case).
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

// What a condition is checked against, per kind: the cell's text, its value
// id ("" when empty), or its date (YYYY-MM-DD, "" when empty).
export type CellReader = {
  text(key: string): string;
  value(key: string): string;
  date(key: string): string;
};

// Every word of `q`, in any order.
export function containsWords(cell: string, q: string): boolean {
  const text = fold(cell);
  return fold(q)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

export function matchesCondition(condition: FilterCondition, key: string, cell: CellReader): boolean {
  switch (condition.kind) {
    case "text":
      return containsWords(cell.text(key), condition.q);
    case "values":
    case "people":
      return condition.ids.includes(cell.value(key));
    case "dates": {
      const date = cell.date(key);
      if (!date) return false;
      return (!condition.from || date >= condition.from) && (!condition.to || date <= condition.to);
    }
  }
}

// `known`: the keys of the columns the table has now; a filter on a column
// that's gone (deleted) is ignored rather than hiding every row.
export function matchesFilters(filters: TableView["filters"], known: Set<string>, cell: CellReader): boolean {
  return Object.entries(filters).every(([key, condition]) => !known.has(key) || matchesCondition(condition, key, cell));
}
