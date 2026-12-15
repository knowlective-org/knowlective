import { containsWords } from "../../lib/table-view";
import { CHECKED, type GridColumn, MAX_OPTION_NAME, cleanOptionName, normalizeCheckbox, normalizeDate, normalizeNumber, selectedOptions } from "./grid-types";

// The extended table's filters: at most one condition per column, and a body
// row is shown when it meets all of them (the header row always is).
// - Everyone's: the table's `filter` prop (JSON, one entry per column, null
//   for none; "" = no filter), set by those who can edit the page.
// - One's own (GridView), kept on the account (TableViewPref), in place of
//   everyone's. A column has no id, so each condition names its column by
//   some of its cells' ids: they go along when the column moves.
// A way of showing the table, not access control: every row is in the
// document. Search, the exports and the API have all of them.
//
// Both come from others (the shared document, a client), so they're read
// through the checks here. No dependencies (unit tests:
// test/grid-filter.test.ts); the editor's part is grid-filter-view.ts.

//   text     — the cell contains every word (text columns)
//   numbers  — within min..max (as stored, either may be "")
//   dates    — within from..to (YYYY-MM-DD, either may be "")
//   options  — one of the cell's options is one of these ("" = empty)
//   checkbox — ticked, or not
//   people   — the cell's person is one of these ids ("" = empty)
export type GridCondition =
  | { kind: "text"; q: string }
  | { kind: "numbers"; min: string; max: string }
  | { kind: "dates"; from: string; to: string }
  | { kind: "options"; names: string[] }
  | { kind: "checkbox"; checked: boolean }
  | { kind: "people"; ids: string[] };

export type GridConditions = (GridCondition | null)[];

// `cells`: ids of cells in the condition's column (columnAnchors()).
export type GridView = { filters: { cells: string[]; condition: GridCondition }[] };

export const MAX_FILTER_TEXT = 200;
const MAX_VALUES = 200;
const MAX_ANCHORS = 8;
const MAX_CONDITIONS = 20;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// Which conditions a column takes; null for a masked one (its values are
// sealed: there's nothing to compare).
export function conditionKind(column: GridColumn | null): GridCondition["kind"] | null {
  switch (column?.type) {
    case undefined:
      return "text";
    case "number":
    case "autoNumber":
      return "numbers";
    case "date":
      return "dates";
    case "select":
      return "options";
    case "checkbox":
      return "checkbox";
    case "user":
      return "people";
    case "masked":
      return null;
  }
}

const strings = (raw: unknown, ok: (s: string) => boolean): string[] | null => {
  if (!Array.isArray(raw) || raw.length > MAX_VALUES) return null;
  return raw.every((v): v is string => typeof v === "string" && (v === "" || ok(v))) ? [...new Set(raw)].sort() : null;
};

// A clean copy of a condition, or null when it isn't one or would match
// every row.
export function cleanCondition(raw: unknown): GridCondition | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  switch (c.kind) {
    case "text": {
      const q = typeof c.q === "string" && c.q.length <= MAX_FILTER_TEXT ? c.q.trim() : "";
      return q ? { kind: "text", q } : null;
    }
    case "numbers": {
      const bound = (v: unknown) => (typeof v === "string" && v.length <= 100 ? (normalizeNumber(v) ?? "") : "");
      const [min, max] = [bound(c.min), bound(c.max)];
      return min || max ? { kind: "numbers", min, max } : null;
    }
    case "dates": {
      const bound = (v: unknown) => (typeof v === "string" && v.length <= 20 && normalizeDate(v) === v ? v : "");
      const [from, to] = [bound(c.from), bound(c.to)];
      return from || to ? { kind: "dates", from, to } : null;
    }
    case "options": {
      const names = strings(c.names, (s) => s.length <= MAX_OPTION_NAME && cleanOptionName(s) === s);
      return names?.length ? { kind: "options", names } : null;
    }
    case "checkbox":
      return typeof c.checked === "boolean" ? { kind: "checkbox", checked: c.checked } : null;
    case "people": {
      const ids = strings(c.ids, (s) => ID.test(s));
      return ids?.length ? { kind: "people", ids } : null;
    }
    default:
      return null;
  }
}

// --- Everyone's filter (the `filter` prop) ---------------------------------------

export function parseGridFilter(value: unknown, columns: number): GridConditions {
  let list: unknown[] = [];
  if (typeof value === "string" && value) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      // Not JSON: no filter.
    }
  }
  return Array.from({ length: columns }, (_, i) => cleanCondition(list[i]));
}

// As stored: up to the last condition; "" when there's none.
export function serializeGridFilter(conditions: GridConditions): string {
  const count = conditions.findLastIndex(Boolean) + 1;
  return count > 0 ? JSON.stringify(conditions.slice(0, count)) : "";
}

// After inserting (`count` > 0) or deleting (< 0) columns at `at`.
export function shiftGridFilter(value: unknown, columns: number, at: number, count: number): string {
  const list = parseGridFilter(value, columns);
  if (count > 0) list.splice(at, 0, ...Array.from({ length: count }, () => null));
  else list.splice(at, -count);
  return serializeGridFilter(list);
}

// A column moved from `from` to `to`.
export function moveGridFilter(value: unknown, columns: number, from: number, to: number): string {
  const list = parseGridFilter(value, columns);
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  return serializeGridFilter(list);
}

// One of a column's options renamed (`to` null: deleted).
export function renameFilterOption(value: unknown, columns: number, col: number, name: string, to: string | null): string {
  const list = parseGridFilter(value, columns);
  const condition = list[col];
  if (condition?.kind === "options") {
    const names = condition.names.flatMap((n) => (n !== name ? [n] : to === null ? [] : [to]));
    list[col] = cleanCondition({ kind: "options", names });
  }
  return serializeGridFilter(list);
}

// The people everyone's filter names, and the filter with them mapped (null:
// removed), for copies of the page (lib/page-transfer/format.ts). A value
// naming nobody is left as it is.
export function filterPeople(value: unknown): string[] {
  return parseGridFilter(value, MAX_CONDITIONS).flatMap((c) => (c?.kind === "people" ? c.ids.filter(Boolean) : []));
}

export function mapFilterPeople(value: unknown, map: (id: string) => string | null): unknown {
  if (filterPeople(value).length === 0) return value;
  return serializeGridFilter(
    parseGridFilter(value, MAX_CONDITIONS).map((c) =>
      c?.kind === "people" ? cleanCondition({ kind: "people", ids: c.ids.flatMap((id) => (id === "" ? [""] : (map(id) ?? []))) }) : c,
    ),
  );
}

// --- One's own filter --------------------------------------------------------------

// A clean copy of a view sent by the client, or null if it isn't one. One
// without conditions is kept: it shows every row, whatever everyone's filter.
export function normalizeGridView(raw: unknown): GridView | null {
  if (!raw || typeof raw !== "object") return null;
  const { filters } = raw as { filters?: unknown };
  if (!Array.isArray(filters) || filters.length > MAX_CONDITIONS) return null;
  const clean: GridView["filters"] = [];
  for (const entry of filters as unknown[]) {
    if (!entry || typeof entry !== "object") return null;
    const { cells, condition } = entry as { cells?: unknown; condition?: unknown };
    if (!Array.isArray(cells) || cells.length === 0 || cells.length > MAX_ANCHORS) return null;
    if (!cells.every((id): id is string => typeof id === "string" && ID.test(id))) return null;
    const c = cleanCondition(condition);
    if (!c) return null;
    clean.push({ cells: [...cells], condition: c });
  }
  return { filters: clean };
}

// The ids kept for a column (its cells', from the top down): some at the top
// and some at the bottom, so that rows can go and come at either end.
export function columnAnchors(ids: string[]): string[] {
  const known = ids.filter((id) => ID.test(id));
  return known.length <= MAX_ANCHORS ? known : [...known.slice(0, MAX_ANCHORS / 2), ...known.slice(-MAX_ANCHORS / 2)];
}

// Where the column that had these cells is now; -1 when none of them is left.
// `rows`: the table's cells' ids, row by row.
export function columnOf(anchors: string[], rows: string[][]): number {
  for (const id of anchors) {
    for (const row of rows) {
      const col = row.indexOf(id);
      if (col >= 0) return col;
    }
  }
  return -1;
}

export function gridViewOf(conditions: GridConditions, rows: string[][]): GridView {
  return {
    filters: conditions.flatMap((condition, col) => {
      const cells = columnAnchors(rows.map((row) => row[col] ?? ""));
      return condition && cells.length > 0 ? [{ cells, condition }] : [];
    }),
  };
}

// The view's conditions by column, where the columns are now. Those on
// columns that are gone are left out.
export function viewConditions(view: GridView, rows: string[][], columns: number): GridConditions {
  const out: GridConditions = Array.from({ length: columns }, () => null);
  for (const { cells, condition } of view.filters) {
    const col = columnOf(cells, rows);
    if (col >= 0 && col < columns) out[col] ??= condition;
  }
  return out;
}

// --- Matching ----------------------------------------------------------------------

// The conditions that apply to the columns as they are now: not one for
// another type of column (its type was changed), nor options all gone.
export function applicable(conditions: GridConditions, rules: (GridColumn | null)[]): GridConditions {
  return conditions.map((condition, col) => {
    const rule = rules[col] ?? null;
    if (!condition || conditionKind(rule) !== condition.kind) return null;
    if (condition.kind !== "options" || rule?.type !== "select") return condition;
    const names = condition.names.filter((n) => n === "" || rule.options.some((o) => o.name === n));
    return names.length > 0 ? { kind: "options", names } : null;
  });
}

// What a cell is compared by: its text, and the person it names ("" for
// none, null when it holds something else; user columns only).
export type FilterCell = { text: string; person: string | null };

export function matchesGridCondition(condition: GridCondition, rule: GridColumn | null, cell: FilterCell): boolean {
  switch (condition.kind) {
    case "text":
      return containsWords(cell.text, condition.q);
    case "numbers": {
      const value = normalizeNumber(cell.text);
      if (!value) return false;
      const n = Number(value);
      return (!condition.min || n >= Number(condition.min)) && (!condition.max || n <= Number(condition.max));
    }
    case "dates": {
      const date = normalizeDate(cell.text);
      return !!date && (!condition.from || date >= condition.from) && (!condition.to || date <= condition.to);
    }
    case "options": {
      if (rule?.type !== "select") return true;
      const { names } = selectedOptions(cell.text, rule);
      return names.length === 0 ? condition.names.includes("") : names.some((n) => condition.names.includes(n));
    }
    case "checkbox":
      return (normalizeCheckbox(cell.text) === CHECKED) === condition.checked;
    case "people":
      return cell.person !== null && condition.ids.includes(cell.person);
  }
}

// `conditions`: the applicable ones (applicable()).
export function matchesGridRow(conditions: GridConditions, rules: (GridColumn | null)[], cell: (col: number) => FilterCell): boolean {
  return conditions.every((condition, col) => !condition || matchesGridCondition(condition, rules[col] ?? null, cell(col)));
}
