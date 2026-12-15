import { CHECKED, type GridColumn, normalizeDate } from "./grid-types";

// An extended table made a child page table (grid-table-block.ts, the
// table's menus): each body row becomes a child page, its first cell the
// page's title, and each other column a column of the child page table, of
// the nearest kind it has:
//   text      text (several lines if any cell has them; only the text: the
//             formatting, images and other blocks are left out)
//   number    text (as typed)
//   date      date
//   select    an option: the same options; several options: text, the
//             names joined with "、"
//   checkbox  an option, "✓"
//   user      a person
//   masked    a masked column (the same sealed values: the same passphrase)
// The header row, if any, names the columns. The rest is checked again by
// the server (convertGridToChildTable()). No dependencies (unit tests:
// test/grid-to-child-table.test.ts).

export type ChildColumnType = "TEXT" | "LONG_TEXT" | "DATE" | "SELECT" | "USER" | "MASKED" | "AUTO_NUMBER";
export type ChildOption = { id: string; name: string; color: string };
export type ChildColumnPlan = { name: string; type: ChildColumnType; options: ChildOption[] };
export type ChildTablePlan = { columns: ChildColumnPlan[]; rows: { title: string; values: string[] }[] };

// A cell as read from the document: its text (lines joined by "\n") and the
// person it mentions, if that's all it holds.
export type GridCellSnapshot = { text: string; user: string | null };
export type GridSnapshot = {
  headerRow: boolean;
  columns: (GridColumn | null)[];
  rows: GridCellSnapshot[][];
};

// As the child page tables take them (lib/page-properties.ts).
const MAX_NAME = 50;
const MAX_TEXT = 2000;
const MAX_LONG_TEXT = 10000;
const MAX_OPTIONS = 50;
const JOIN = "、";
const OPTION_COLORS = ["#e3e2e0", "#fadec9", "#fdecc8", "#dbeddb", "#d3e5ef", "#e8deee", "#f5e0e9", "#ffe2dd"];

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

// `fallbackName(n)`: a column's name when the header row doesn't give one
// (n counts from 1, the title column being 0).
export function gridToChildTable(grid: GridSnapshot, fallbackName: (n: number) => string): ChildTablePlan {
  const width = Math.max(0, ...grid.rows.map((r) => r.length));
  const head = grid.headerRow ? grid.rows[0] : undefined;
  const body = (grid.headerRow ? grid.rows.slice(1) : grid.rows).filter((row) => row.some((c) => c.text.trim() || c.user));
  const cell = (row: GridCellSnapshot[], c: number): GridCellSnapshot => row[c] ?? { text: "", user: null };

  const columns: ChildColumnPlan[] = [];
  // How a column's cell becomes its value.
  const readers: ((c: GridCellSnapshot) => string)[] = [];
  for (let c = 1; c < width; c++) {
    const name = clip(oneLine(head ? cell(head, c).text : ""), MAX_NAME) || fallbackName(c);
    const rule = grid.columns[c] ?? null;
    const plan = columnFor(rule, body.map((row) => cell(row, c)));
    columns.push({ name, type: plan.type, options: plan.options });
    readers.push(plan.read);
  }
  return {
    columns,
    rows: body.map((row) => ({
      title: oneLine(cell(row, 0).text),
      values: readers.map((read, i) => read(cell(row, i + 1))),
    })),
  };
}

function columnFor(
  rule: GridColumn | null,
  cells: GridCellSnapshot[],
): { type: ChildColumnType; options: ChildOption[]; read: (c: GridCellSnapshot) => string } {
  switch (rule?.type) {
    case "date":
      return { type: "DATE", options: [], read: (c) => normalizeDate(c.text.trim()) ?? "" };
    case "user":
      return { type: "USER", options: [], read: (c) => c.user ?? "" };
    case "masked":
      return { type: "MASKED", options: [], read: (c) => c.text.trim() };
    case "autoNumber":
      // The rows keep their numbers; the child pages added later go on from the highest.
      return { type: "AUTO_NUMBER", options: [], read: (c) => (/^[1-9]\d{0,14}$/.test(c.text.trim()) ? c.text.trim() : "") };
    case "checkbox": {
      const options = [{ id: "o1", name: CHECKED, color: OPTION_COLORS[3] }];
      return { type: "SELECT", options, read: (c) => (c.text.trim() === CHECKED ? "o1" : "") };
    }
    case "select": {
      if (rule.multiple) return { type: "TEXT", options: [], read: (c) => clip(lines(c.text).join(JOIN), MAX_TEXT) };
      const options: ChildOption[] = [];
      const byName = new Map<string, string>();
      for (const o of rule.options) {
        if (options.length >= MAX_OPTIONS) break;
        const name = clip(oneLine(o.name), MAX_NAME);
        if (!name || byName.has(name)) continue;
        const id = `o${options.length + 1}`;
        byName.set(name, id);
        options.push({ id, name, color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : OPTION_COLORS[options.length % OPTION_COLORS.length] });
      }
      return { type: "SELECT", options, read: (c) => byName.get(clip(oneLine(lines(c.text)[0] ?? ""), MAX_NAME)) ?? "" };
    }
    case "number":
      return { type: "TEXT", options: [], read: (c) => clip(oneLine(c.text), MAX_TEXT) };
    default: {
      // Text: several lines if any cell has them.
      const long = cells.some((c) => lines(c.text).length > 1 || c.text.trim().length > MAX_TEXT);
      return long
        ? { type: "LONG_TEXT", options: [], read: (c) => clip(lines(c.text).join("\n"), MAX_LONG_TEXT) }
        : { type: "TEXT", options: [], read: (c) => clip(oneLine(c.text), MAX_TEXT) };
    }
  }
}
