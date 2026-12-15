import { UniqueID, createBlockSpecFromTiptapNode, createExtension, type BlockNoteEditor } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { Node } from "@tiptap/core";
import { Fragment, type Node as PMNode, type Schema, Slice } from "@tiptap/pm/model";
import { ReplaceAroundStep } from "@tiptap/pm/transform";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { Decoration, EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { showAlert, showChoice, showConfirm } from "../dialog";
import { iconElement } from "../icons";
import { showNotice } from "../notice";
import { BorderInsert, rowLines } from "./border-insert";
import { clipboardTable } from "./grid-paste";
import { type GridColumn, parseColumns, serializeColumns, shiftColumns } from "./grid-types";
import { shiftGridFilter } from "./grid-filter";
import { GridFilterControls, type GridFilterText, gridFilterPlugin, rowHidden, tableFilter } from "./grid-filter-view";
import {
  type CellSpec,
  GRID_WHOLE,
  type GridValueText,
  cellUser,
  cellValueText,
  changeColumnType,
  cellControl,
  columnCount,
  columnRing,
  editOption,
  gridValuesPlugin,
  lockColumn,
  fillAutoNumbers,
  fillCells,
  findTable,
  pasteCellValue,
  pageIdHere,
  pastedValue,
  typedCellAt,
  unlockColumn,
} from "./grid-values";
import { convertGridToChildTable } from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { BUILTIN_COLUMNS } from "@/lib/page-property-types";
import { gridToChildTable } from "./grid-to-child-table";
import { clearColumn, columnPlugin, copyColumn, moveColumn, selectColumn, selectedColumn, styleColumn } from "./grid-columns";
import { type GridRange, rangeCells, rangePlugin } from "./grid-range";
import {
  GRID_TABLE_NODES,
  GRID_TABLE_PROPS,
  GRID_TABLE_TYPES,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  MAX_GRID_TITLE,
  gridWidths,
} from "./grid-table-config";
import {
  MAX_CRITERIA_LENGTH,
  SUMMARY_FUNCTIONS,
  type SummaryFunction,
  type SummarySpec,
  parseSummary,
  roundSummary,
  serializeSummary,
  shiftSummary,
  summaryValue,
} from "./grid-summary";

// The extended table in the editor (the nodes: grid-table-config.ts):
// - its name on the left of its header (editors type it in place);
// - for editors, a ⋯ menu on its header (header row, header column, summary
//   row, adding a row or a column, duplicating and deleting the table) and a
//   menu in each cell (inserting and
//   deleting the cell's row and column), and the columns' widths by dragging
//   a cell's right edge;
// - a filter on its header, for everyone who sees it (grid-filter-view.ts);
// - its structure kept whole: every row has as many cells as the widest one
//   and every node its own id (after any local change), and Backspace,
//   Delete and Shift+Tab at a cell's edge don't move blocks out of it.
// Rows and cells are divs with ARIA roles, not <table> (BlockNote's table
// extension takes any <td> under the mouse for its own table).

type GridText = {
  title: string;
  titleLabel: string;
  tableMenu: string;
  pasteCut: string;
  handle: string;
  duplicateTable: string;
  columnMenu: string;
  copyColumn: string;
  clearColumn: string;
  moveColumnLeft: string;
  moveColumnRight: string;
  alignment: string;
  headerRow: string;
  headerColumn: string;
  addRow: string;
  addColumn: string;
  addRowHere: string;
  addColumnHere: string;
  deleteTable: string;
  deleteTableConfirm: string;
  toChildTable: string;
  toChildTableTitle: string;
  toChildTableConfirm: string;
  toChildTableButton: string;
  toChildTableColumn: string;
  toChildTableEmpty: string;
  toChildTableSkipped: string;
  toChildTableReplaceFailed: string;
  cellMenu: string;
  insertRowAbove: string;
  insertRowBelow: string;
  insertColumnLeft: string;
  insertColumnRight: string;
  deleteRow: string;
  deleteColumn: string;
  resize: string;
  summaryRow: string;
  summaryLabel: string;
  summaryMenu: string;
  summaryNone: string;
  summaryFunctions: Record<SummaryFunction, string>;
  summaryCriteria: string;
  summaryCriteriaHint: string;
  summaryRange: string;
  summaryThisColumn: string;
  summaryColumn: string;
  summaryApply: string;
} & GridValueText &
  GridFilterText;

// The parts of BlockNote's own dictionary the column menu uses (its color and
// alignment names, as in its toolbar).
type BlockNoteText = {
  color_picker: { text_title: string; background_title: string; colors: Record<(typeof BLOCKNOTE_COLORS)[number], string> };
  formatting_toolbar: Record<"align_left" | "align_center" | "align_right", { tooltip: string }>;
};
const BLOCKNOTE_COLORS = ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;

type Editor = Pick<BlockNoteEditor, "dictionary" | "isEditable"> & { getExtension?: BlockNoteEditor["getExtension"] };

// Our text, put in BlockNote's dictionary by blockNoteDictionary().
const gridText = (editor: Editor) => (editor.dictionary as unknown as { knowlective_grid: GridText }).knowlective_grid;

const newId = (): string => UniqueID.options.generateID();

// A column can't be dragged narrower than this.
const MIN_COLUMN_PX = 60;

function emptyCell(schema: Schema): PMNode {
  return schema.nodes.gridCell.create(
    { id: newId() },
    schema.nodes.blockContainer.create({ id: newId() }, schema.nodes.paragraph.create()),
  );
}

// The positions before each child of `node`, which starts at `pos`.
function childPositions(node: PMNode, pos: number): number[] {
  const out: number[] = [];
  let at = pos + 1;
  node.forEach((child) => {
    out.push(at);
    at += child.nodeSize;
  });
  return out;
}

function columnsTemplate(widths: number[]): string {
  return widths.map((w) => `minmax(var(--kn-grid-min-width), ${w}fr)`).join(" ");
}

// Where a cell is: its table's position, its row and its column.
function cellPlace(state: EditorState, cellPos: number): { tablePos: number; row: number; col: number } | null {
  const $cell = state.doc.resolve(cellPos);
  const rowDepth = $cell.depth;
  if ($cell.parent.type.name !== "gridRow" || $cell.node(rowDepth - 1).type.name !== "gridTable") return null;
  return { tablePos: $cell.before(rowDepth - 1), row: $cell.index(rowDepth - 1), col: $cell.index(rowDepth) };
}

function tableAt(state: EditorState, tablePos: number): PMNode | null {
  const table = state.doc.nodeAt(tablePos);
  return table?.type.name === "gridTable" ? table : null;
}

function insertRow(view: EditorView, tablePos: number, at: number) {
  const { state } = view;
  const table = tableAt(state, tablePos);
  if (!table || table.childCount >= MAX_GRID_ROWS) return;
  const cells = Array.from({ length: columnCount(table) }, () => emptyCell(state.schema));
  const row = state.schema.nodes.gridRow.create({ id: newId() }, cells);
  const rows = childPositions(table, tablePos);
  const pos = at < rows.length ? rows[at] : tablePos + table.nodeSize - 1;
  const tr = state.tr.insert(pos, row);
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function insertColumn(view: EditorView, tablePos: number, at: number) {
  const { state } = view;
  const table = tableAt(state, tablePos);
  const columns = table ? columnCount(table) : 0;
  if (!table || columns >= MAX_GRID_COLUMNS) return;
  at = Math.min(at, columns);
  const tr = state.tr;
  const rows = childPositions(table, tablePos);
  // From the last row up: inserting moves only what comes after.
  for (let r = rows.length - 1; r >= 0; r--) {
    const row = table.child(r);
    const cells = childPositions(row, rows[r]);
    tr.insert(at < cells.length ? cells[at] : rows[r] + row.nodeSize - 1, emptyCell(state.schema));
  }
  const widths = gridWidths(table.attrs.widths, columns);
  // As wide as the others are on average.
  widths.splice(at, 0, widths.reduce((a, b) => a + b, 0) / widths.length);
  tr.setNodeAttribute(tablePos, "widths", JSON.stringify(widths.map((w) => Math.round(w * 100) / 100)));
  if (table.attrs.summary) tr.setNodeAttribute(tablePos, "summary", shiftSummary(table.attrs.summary, columns, at, 1));
  if (table.attrs.columns) tr.setNodeAttribute(tablePos, "columns", shiftColumns(table.attrs.columns, columns, at, 1));
  if (table.attrs.filter) tr.setNodeAttribute(tablePos, "filter", shiftGridFilter(table.attrs.filter, columns, at, 1));
  const firstCell = childPositions(tr.doc.nodeAt(tablePos)!.child(0), rows[0])[at];
  tr.setSelection(TextSelection.near(tr.doc.resolve(firstCell + 1)));
  view.dispatch(tr.setMeta(GRID_WHOLE, true).scrollIntoView());
  view.focus();
}

function deleteRow(view: EditorView, tablePos: number, at: number) {
  const { state } = view;
  const table = tableAt(state, tablePos);
  if (!table || table.childCount <= 1) return;
  const pos = childPositions(table, tablePos)[at];
  view.dispatch(state.tr.delete(pos, pos + table.child(at).nodeSize));
}

function deleteColumn(view: EditorView, tablePos: number, at: number) {
  const { state } = view;
  const table = tableAt(state, tablePos);
  const columns = table ? columnCount(table) : 0;
  if (!table || columns <= 1) return;
  const tr = state.tr;
  const rows = childPositions(table, tablePos);
  for (let r = rows.length - 1; r >= 0; r--) {
    const row = table.child(r);
    if (at >= row.childCount || row.childCount <= 1) continue;
    const pos = childPositions(row, rows[r])[at];
    tr.delete(pos, pos + row.child(at).nodeSize);
  }
  const widths = gridWidths(table.attrs.widths, columns);
  widths.splice(at, 1);
  tr.setNodeAttribute(tablePos, "widths", JSON.stringify(widths));
  if (table.attrs.summary) tr.setNodeAttribute(tablePos, "summary", shiftSummary(table.attrs.summary, columns, at, -1));
  if (table.attrs.columns) tr.setNodeAttribute(tablePos, "columns", shiftColumns(table.attrs.columns, columns, at, -1));
  if (table.attrs.filter) tr.setNodeAttribute(tablePos, "filter", shiftGridFilter(table.attrs.filter, columns, at, -1));
  view.dispatch(tr.setMeta(GRID_WHOLE, true));
}

// A cell holding `text`: a paragraph per line (an empty cell: one empty paragraph).
function cellWithText(schema: Schema, id: string, text: string): PMNode {
  const lines = text.split("\n");
  return schema.nodes.gridCell.create(
    { id },
    lines.map((line) =>
      schema.nodes.blockContainer.create({ id: newId() }, schema.nodes.paragraph.create(null, line ? schema.text(line) : null)),
    ),
  );
}

// Table data pasted with the caret in a cell (collaborative-editor.tsx's
// paste handler): its cells filled from that cell rightward and downward,
// their contents replaced, with the rows and columns added that it needs, up
// to the table's limits (what's beyond them is left out, and said so). One
// change, undone at once. False when the caret isn't in a cell, or there's
// no table data on the clipboard (the paste goes on as usual).
// Rows hidden by a filter are passed over: what's pasted goes into the rows
// seen, then into new ones.
export function pasteIntoGrid(editor: Editor & { prosemirrorView: EditorView | undefined }, data: DataTransfer | null): boolean {
  const view = editor.prosemirrorView;
  if (!view || !data || !editor.isEditable) return false;
  const { $from } = view.state.selection;
  for (let d = $from.depth; d > 2; d--) {
    if ($from.node(d).type.name === "gridCell") return pasteAtCell(view, editor, $from.before(d), data);
  }
  return false;
}

// Plain text pasted (Ctrl/⌘+Shift+V) with the caret in a typed column's
// cell: that cell's value, as a paste of text is (its blocks are hidden).
// False anywhere else (the text goes in as text).
export function pastePlainIntoGrid(editor: Editor & { prosemirrorView: EditorView | undefined }, text: string): boolean {
  const view = editor.prosemirrorView;
  if (!view || !editor.isEditable) return false;
  const { $from } = view.state.selection;
  for (let d = $from.depth; d > 2; d--) {
    if ($from.node(d).type.name !== "gridCell") continue;
    const typed = typedCellAt(view.state, $from.before(d) + 1);
    if (!typed) return false;
    pasteCellValue(view, $from.before(d), typed.column, text, gridText(editor));
    return true;
  }
  return false;
}

// A paste into the cell at `cellPos` (the caret in it, or its value's
// control focused). Into a typed column's cell (its blocks hidden), text that
// isn't a table of several cells is that cell's value (pasteCellValue():
// written when it's one of the column's values); anything else pasted there
// is dropped. True when it's been dealt with.
function pasteAtCell(view: EditorView, editor: Editor, cellPos: number, data: DataTransfer): boolean {
  const pasted = clipboardTable(data);
  const typed = typedCellAt(view.state, cellPos + 1);
  if (typed && (!pasted || (pasted.length === 1 && pasted[0].length === 1))) {
    pasteCellValue(view, cellPos, typed.column, pasted ? pasted[0][0] : data.getData("text/plain"), gridText(editor));
    return true;
  }
  if (!pasted) return false;

  const { state } = view;
  const $cell = state.doc.resolve(cellPos);
  if ($cell.parent.type.name !== "gridRow" || $cell.depth < 2) return false;
  const tablePos = $cell.before($cell.depth - 1);
  const table = $cell.node($cell.depth - 1);
  const row0 = $cell.index($cell.depth - 1);
  const col0 = $cell.index();
  const columns = columnCount(table);
  const width = Math.max(...pasted.map((r) => r.length));
  // Which row of the table each pasted one goes into.
  const target = new Map<number, number>();
  let row = row0;
  for (let i = 0; i < pasted.length && row < MAX_GRID_ROWS; i++) {
    while (row > row0 && rowHidden(state, table, row)) row++;
    if (row < MAX_GRID_ROWS) target.set(row++, i);
  }
  const lastRow = Math.max(...target.keys());
  const newRows = Math.max(table.childCount, lastRow + 1);
  const newColumns = Math.min(MAX_GRID_COLUMNS, Math.max(columns, col0 + width));
  const cut = target.size < pasted.length || col0 + width > newColumns;

  const { schema } = state;
  const rules = parseColumns(table.attrs.columns, columns);
  let skipped = false;
  const rows: PMNode[] = [];
  for (let r = 0; r < newRows; r++) {
    const old = r < table.childCount ? table.child(r) : null;
    const cells: PMNode[] = [];
    for (let c = 0; c < newColumns; c++) {
      const oldCell = old && c < old.childCount ? old.child(c) : null;
      const from = target.get(r);
      const raw = from !== undefined && c >= col0 ? pasted[from][c - col0] : undefined;
      // A typed column's body cells: its values (masked ones: not pasted).
      const text = raw === undefined || (r === 0 && table.attrs.headerRow === true) ? raw : pastedValue(rules[c] ?? null, raw);
      if (raw !== undefined && text === null) skipped = true;
      if (text !== undefined && text !== null) cells.push(cellWithText(schema, oldCell?.attrs.id ?? newId(), text));
      else cells.push(oldCell ?? emptyCell(schema));
    }
    rows.push(schema.nodes.gridRow.create({ id: old?.attrs.id ?? newId() }, cells));
  }
  const widths = gridWidths(table.attrs.widths, columns);
  const average = widths.reduce((a, b) => a + b, 0) / widths.length;
  while (widths.length < newColumns) widths.push(average);
  const next = schema.nodes.gridTable.create(
    { ...table.attrs, widths: JSON.stringify(widths.map((w) => Math.round(w * 100) / 100)) },
    rows,
  );
  const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, next);
  // The caret at the end of the last cell filled.
  const lastCol = Math.min(newColumns, col0 + width) - 1;
  const rowPos = childPositions(next, tablePos)[lastRow];
  const lastPos = childPositions(next.child(lastRow), rowPos)[lastCol];
  tr.setSelection(TextSelection.near(tr.doc.resolve(lastPos + next.child(lastRow).child(lastCol).nodeSize - 1), -1));
  view.dispatch(tr.setMeta(GRID_WHOLE, true).scrollIntoView());
  if (cut) showNotice(gridText(editor).pasteCut);
  else if (skipped) showNotice(gridText(editor).maskedPasteSkipped);
  return true;
}

// A paste with cells selected (grid-range.ts: a range, or a column's body
// cells), as into the child page table: one value (text, or a table of one
// cell) into every cell seen, as its column takes it (fillCells()); table
// data from the first of them rightward and downward, as into a cell.
function pasteIntoRange(view: EditorView, editor: Editor, range: GridRange, data: DataTransfer) {
  const cells = rangeCells(view.state, range);
  const table = tableAt(view.state, range.tablePos);
  if (!cells.length || !table) return;
  const pasted = clipboardTable(data);
  if (pasted && !(pasted.length === 1 && pasted[0].length === 1)) {
    pasteAtCell(view, editor, cells[0].pos, data);
    return;
  }
  const rules = parseColumns(table.attrs.columns, columnCount(table));
  fillCells(
    view,
    cells.map(({ pos, r, c }) => ({ pos, header: r === 0 && table.attrs.headerRow === true, column: rules[c] ?? null })),
    pasted ? pasted[0][0] : data.getData("text/plain"),
    gridText(editor),
  );
}

// A copy right after it (its ids made new by the structure plugin and
// BlockNote's, as for a pasted copy).
function duplicateTable(view: EditorView, tablePos: number) {
  const table = tableAt(view.state, tablePos);
  if (!table) return;
  const at = tablePos + table.nodeSize;
  const tr = view.state.tr.insert(at, table);
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

// In its place, an empty paragraph (the page keeps a block there).
function deleteTable(view: EditorView, tablePos: number) {
  const { state } = view;
  const table = tableAt(state, tablePos);
  if (!table) return;
  const paragraph = state.schema.nodes.blockContainer.create({ id: newId() }, state.schema.nodes.paragraph.create());
  const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, paragraph);
  tr.setSelection(TextSelection.near(tr.doc.resolve(tablePos + 1)));
  view.dispatch(tr);
  view.focus();
}

// The table made a child page table (grid-to-child-table.ts): its rows
// become child pages of this page and its columns the page's columns (made
// by the server), then a child page table takes the table's place, with the
// table's id (a lock and review threads stay with it) and only the new
// columns shown. Asked first; the change is tried before the pages are made
// (a lock refuses it), and again after.
async function convertToChildTable(view: EditorView, tablePos: () => number | undefined, text: GridText) {
  const pageId = pageIdHere();
  const pos = tablePos();
  const table = pos === undefined ? null : tableAt(view.state, pos);
  if (!pageId || pos === undefined || !table) return;
  const id = String(table.attrs.id ?? "");
  const rows: { text: string; user: string | null }[][] = [];
  table.forEach((row) => {
    const cells: { text: string; user: string | null }[] = [];
    row.forEach((cell) => cells.push({ text: cellValueText(cell), user: cellUser(cell) }));
    rows.push(cells);
  });
  const plan = gridToChildTable(
    { headerRow: table.attrs.headerRow === true, columns: parseColumns(table.attrs.columns, columnCount(table)), rows },
    (n) => text.toChildTableColumn.replace("{n}", String(n)),
  );
  if (plan.columns.length === 0) {
    showNotice(text.toChildTableEmpty);
    return;
  }
  const replace = (columnIds: string[]) => {
    const now = findTable(view.state, id);
    if (!now) return null;
    const { schema } = view.state;
    const block = schema.nodes.blockContainer.create(
      { id: id || newId() },
      // The table's name becomes the child page table's title.
      schema.nodes.childTable.create({
        title: String(now.node.attrs.title ?? ""),
        order: JSON.stringify(columnIds),
        hidden: JSON.stringify(BUILTIN_COLUMNS),
      }),
    );
    return view.state.tr.replaceWith(now.pos, now.pos + now.node.nodeSize, block).setMeta(GRID_WHOLE, true);
  };
  // Refused (a lock) before anything is made.
  const trial = replace([]);
  if (!trial || view.state.applyTransaction(trial).state === view.state) return;
  if (!(await showConfirm(text.toChildTableConfirm, { title: text.toChildTableTitle, confirmLabel: text.toChildTableButton }))) return;
  const result = await convertGridToChildTable(pageId, plan).catch(() => ({ error: text.toChildTableReplaceFailed }));
  if ("error" in result) {
    await showAlert(result.error);
    return;
  }
  const tr = replace(result.columnIds);
  if (!tr || view.state.applyTransaction(tr).state === view.state) {
    await showAlert(text.toChildTableReplaceFailed);
    return;
  }
  view.dispatch(tr);
  if (result.failed > 0) showNotice(text.toChildTableSkipped.replace("{n}", String(result.failed)));
}

function setTableAttr(view: EditorView, tablePos: number, name: string, value: unknown) {
  if (!tableAt(view.state, tablePos)) return;
  view.dispatch(view.state.tr.setNodeAttribute(tablePos, name, value));
}

// --- Keeping the structure whole -------------------------------------------

const gridKey = new PluginKey("knowlective-grid-table");
const GRID_TYPE_NAMES = new Set<string>(GRID_TABLE_TYPES);

// After local changes (remote ones were fixed where they were made): ids for
// table, row and cell nodes without one or with a copied one (pasting), and
// empty cells for rows shorter than the table's widest.
function gridStructurePlugin(): Plugin {
  return new Plugin({
    key: gridKey,
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((t) => t.docChanged)) return null;
      if (transactions.some((t) => t.getMeta("y-sync$") || t.getMeta(gridKey))) return null;
      const tr = state.tr;
      const seen = new Set<string>();
      let found = false;
      state.doc.descendants((node, pos) => {
        if (!GRID_TYPE_NAMES.has(node.type.name)) return true;
        found = true;
        const id = node.attrs.id as string | null;
        if (!id || seen.has(id)) tr.setNodeAttribute(tr.mapping.map(pos), "id", newId());
        else seen.add(id);
        if (node.type.name === "gridTable") {
          const columns = columnCount(node);
          const rows = childPositions(node, pos);
          node.forEach((row, _offset, r) => {
            const missing = columns - row.childCount;
            if (missing <= 0) return;
            const end = tr.mapping.map(rows[r] + row.nodeSize - 1);
            tr.insert(end, Array.from({ length: missing }, () => emptyCell(state.schema)));
          });
        }
        return true;
      });
      if (!found) return null;
      // New rows' cells in auto number columns (and a duplicated row's) get
      // their numbers.
      fillAutoNumbers(tr);
      if (!tr.docChanged) return null;
      return tr.setMeta(gridKey, true).setMeta(GRID_WHOLE, true);
    },
  });
}

// Backspace at the start of a cell's first block, or Delete at the end of its
// last: BlockNote would merge the block with the neighbouring cell's.
function atCellEdge(state: EditorState, edge: "start" | "end"): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  const depth = $from.depth;
  if (depth < 3 || $from.parent.type.spec.code) return false;
  if (edge === "start") {
    if ($from.parentOffset !== 0 || $from.parent.type.name !== "paragraph") return false;
    return $from.node(depth - 2).type.name === "gridCell" && $from.index(depth - 2) === 0;
  }
  if ($from.parentOffset !== $from.parent.content.size) return false;
  // Up through the blocks this text ends, to its cell.
  for (let d = depth - 1; d >= 0; d--) {
    const node = $from.node(d);
    if ($from.index(d) !== node.childCount - 1) return false;
    if (node.type.name === "gridCell") return true;
  }
  return false;
}

// Shift+Tab on a block right in a cell: there's nothing to unnest it from,
// and BlockNote would lift it out of the cell.
function directlyInCell(state: EditorState): boolean {
  const { $from } = state.selection;
  const depth = $from.depth;
  if (depth < 3 || $from.parent.type.spec.code) return false;
  return $from.node(depth - 2).type.name === "gridCell";
}

// ↓ on the last line of a cell goes to the cell below (↑ on the first line,
// to the cell above), in the same column: the browser would go on to the
// next cell in the document, the one to the right. From the last row it
// goes below the table, from the first row above it.
function moveVertically(view: EditorView | undefined, dir: "up" | "down"): boolean {
  if (!view) return false;
  const { state } = view;
  const { $from, empty } = state.selection;
  if (!empty) return false;
  let cellDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === "gridCell") {
      cellDepth = d;
      break;
    }
  }
  if (cellDepth < 2 || !view.endOfTextblock(dir)) return false;
  // Only from the cell's first (↑) or last (↓) textblock.
  const cell = $from.node(cellDepth);
  const cellStart = $from.start(cellDepth);
  let edge = -1;
  cell.descendants((node, pos) => {
    if (node.isTextblock && (dir === "down" || edge < 0)) edge = cellStart + pos;
    return !node.isTextblock;
  });
  if (edge !== $from.before($from.depth)) return false;

  const rowDepth = cellDepth - 1;
  const tableDepth = cellDepth - 2;
  const table = $from.node(tableDepth);
  const rowIndex = $from.index(tableDepth);
  const column = $from.index(rowDepth);
  let next = rowIndex + (dir === "down" ? 1 : -1);
  while (rowHidden(state, table, next)) next += dir === "down" ? 1 : -1;
  let selection;
  if (next < 0 || next >= table.childCount) {
    // Out of the table: the nearest line above or below it; a new empty one
    // when there's none (the table first or last on the page).
    const at = dir === "down" ? $from.after(tableDepth) : $from.before(tableDepth);
    const found = TextSelection.findFrom(state.doc.resolve(at), dir === "down" ? 1 : -1, true);
    if (found) {
      view.dispatch(state.tr.setSelection(found).scrollIntoView());
      return true;
    }
    const { schema } = state;
    const tr = state.tr.insert(at, schema.nodes.blockContainer.create({ id: newId() }, schema.nodes.paragraph.create()));
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))).scrollIntoView());
    return true;
  } else {
    let pos = $from.start(tableDepth);
    for (let r = 0; r < next; r++) pos += table.child(r).nodeSize;
    const row = table.child(next);
    pos += 1;
    const target = Math.min(column, row.childCount - 1);
    for (let c = 0; c < target; c++) pos += row.child(c).nodeSize;
    // Into the cell: its first line going down, its last going up.
    const into = dir === "down" ? pos + 1 : pos + row.child(target).nodeSize - 1;
    selection = TextSelection.near(state.doc.resolve(into), dir === "down" ? 1 : -1);
  }
  view.dispatch(state.tr.setSelection(selection).scrollIntoView());
  return true;
}

// Blocks whose Tab is their own in a cell too: a list item nests under the
// one above it (when there is one), a code block indents its line.
const LIST_ITEMS = new Set(["bulletListItem", "numberedListItem", "checkListItem", "todo", "toggleListItem"]);

// Tab and Shift+Tab in a cell, as in BlockNote's table: the next cell (the
// one to the right, else the first of the next row) or the previous one, its
// content selected. In the first or last cell they do nothing. Except where
// the block has a Tab of its own: a code block's indenting, a list item's
// nesting under the item above, and Shift+Tab taking a nested block back out.
function tabToCell(view: EditorView | undefined, dir: 1 | -1): boolean {
  if (!view) return false;
  const { state } = view;
  const { $from } = state.selection;
  let cellDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === "gridCell") {
      cellDepth = d;
      break;
    }
  }
  if (cellDepth < 2) return false;
  if ($from.parent.type.spec.code) return false;
  const inCell = directlyInCell(state);
  if (dir === -1 && !inCell) return false;
  if (dir === 1 && LIST_ITEMS.has($from.parent.type.name) && $from.depth >= 2 && $from.index($from.depth - 2) > 0) {
    return inCell ? nestInCell(view) : false;
  }

  const table = $from.node(cellDepth - 2);
  const rowIndex = $from.index(cellDepth - 2);
  const column = $from.index(cellDepth - 1);
  let target: { row: number; col: number } | null = null;
  // The next or previous row shown.
  let other = rowIndex + dir;
  while (rowHidden(state, table, other)) other += dir;
  if (dir === 1) {
    if (column + 1 < table.child(rowIndex).childCount) target = { row: rowIndex, col: column + 1 };
    else if (other < table.childCount && table.child(other).childCount > 0) target = { row: other, col: 0 };
  } else if (column > 0) {
    target = { row: rowIndex, col: column - 1 };
  } else if (other >= 0 && table.child(other).childCount > 0) {
    target = { row: other, col: table.child(other).childCount - 1 };
  }
  if (!target) return true;

  let pos = $from.start(cellDepth - 2);
  for (let r = 0; r < target.row; r++) pos += table.child(r).nodeSize;
  pos += 1;
  const targetRow = table.child(target.row);
  for (let c = 0; c < target.col; c++) pos += targetRow.child(c).nodeSize;
  const cell = targetRow.child(target.col);
  const first = TextSelection.near(state.doc.resolve(pos + 1), 1);
  const last = TextSelection.near(state.doc.resolve(pos + cell.nodeSize - 1), -1);
  view.dispatch(state.tr.setSelection(TextSelection.between(first.$from, last.$to)).scrollIntoView());
  return true;
}

// Tab on a block right in a cell nests it under the block above, as
// BlockNote does in the page and in columns (its nestBlock only looks for a
// blockGroup or a column around the block, not a cell). Deeper blocks, code
// blocks and the first block in a cell are left to BlockNote (which does
// nothing with them, or what it does elsewhere).
function nestInCell(view: EditorView): boolean {
  const { state } = view;
  const { $from, $to } = state.selection;
  if (!directlyInCell(state)) return false;
  const range = $from.blockRange($to, (node) => node.type.name === "gridCell");
  if (!range || range.startIndex === 0) return false;
  const { blockContainer, blockGroup } = state.schema.nodes;
  const before = range.parent.child(range.startIndex - 1);
  if (before.type !== blockContainer) return false;
  // Into the block above's children (its blockGroup, made when it has none).
  const hasGroup = before.lastChild?.type === blockGroup;
  const inner = Fragment.from(hasGroup ? blockContainer.create() : null);
  const slice = new Slice(Fragment.from(blockContainer.create(null, Fragment.from(blockGroup.create(null, inner)))), hasGroup ? 3 : 1, 0);
  const { start, end } = range;
  view.dispatch(state.tr.step(new ReplaceAroundStep(start - (hasGroup ? 3 : 1), end, start, end, slice, 1, true)).scrollIntoView());
  return true;
}

const gridExtension = createExtension(({ editor }) => ({
  key: "knowlective-grid-table",
  keyboardShortcuts: {
    Backspace: ({ editor }) => atCellEdge(editor.prosemirrorState, "start"),
    Delete: ({ editor }) => atCellEdge(editor.prosemirrorState, "end"),
    Tab: ({ editor }) => tabToCell(editor.prosemirrorView, 1),
    "Shift-Tab": ({ editor }) => tabToCell(editor.prosemirrorView, -1),
    ArrowDown: ({ editor }) => moveVertically(editor.prosemirrorView, "down"),
    ArrowUp: ({ editor }) => moveVertically(editor.prosemirrorView, "up"),
  },
  prosemirrorPlugins: [
    gridStructurePlugin(),
    gridFilterPlugin(() => gridText(editor)),
    columnPlugin(() => newId()),
    rangePlugin({ newId, paste: (view, range, data) => pasteIntoRange(view, editor as unknown as Editor, range, data) }),
    gridValuesPlugin(),
  ],
}));

// --- Controls ---------------------------------------------------------------

// Three dots (the "more" mark) for the cell's and the column's buttons: drawn,
// not the "⋯" character, which is too small to see or hit at the text's size.
// `vertical` stands them on end.
function dotsIcon(vertical = false): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  for (const at of [4, 10, 16]) {
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute(vertical ? "cy" : "cx", String(at));
    dot.setAttribute(vertical ? "cx" : "cy", "10");
    dot.setAttribute("r", "2.1");
    dot.setAttribute("fill", "currentColor");
    svg.append(dot);
  }
  return svg;
}

function button(label: string, ui: string, onClick: () => void, title?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.ui = ui;
  b.textContent = label;
  if (title) b.title = title;
  b.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return b;
}


let openMenu: { close: () => void } | null = null;

// A cell's menu, under its button (in the page's body: the table may scroll).
// An item with `checked` is a setting turned on or off (✓ when on).
// What a cell's menu item acts on, marked in the table while it's pointed at.
type TargetKind = "row" | "column" | "both";
// `remove`: a trash button on the item's right (a select column's option).
type MenuItem = {
  label: string;
  ui: string;
  run: () => void;
  disabled?: boolean;
  checked?: boolean;
  target?: TargetKind;
  remove?: { label: string; ui: string; run: () => void };
};

// The cells a cell's menu acts on, marked (markTarget()): one set at a time.
let targetCells: HTMLElement[] = [];
const TARGET_SIDES = ["top", "bottom", "left", "right"] as const;

// Marks `cell`'s row, column or both (null: nothing), each as one outlined
// band: the cells get the band's tint, and its edges where they are on them.
// Only the cells' own attributes change (GridCellView ignores those), never
// the rows' (ProseMirror would read that as an edit and draw them again).
function markTarget(cell: HTMLElement | null, kind: TargetKind | null) {
  for (const el of targetCells) {
    el.classList.remove("kn-grid-target");
    for (const side of TARGET_SIDES) el.style.removeProperty(`--kn-target-${side}`);
  }
  targetCells = [];
  const row = cell?.parentElement;
  const body = row?.parentElement;
  if (!cell || !kind || !row || !body) return;
  const cellsOf = (r: Element) => Array.from(r.children).filter((c): c is HTMLElement => c.classList.contains("kn-grid-cell"));
  const sides = new Map<HTMLElement, Set<(typeof TARGET_SIDES)[number]>>();
  const band = (cells: HTMLElement[], across: "row" | "column") => {
    cells.forEach((el, i) => {
      const set = sides.get(el) ?? new Set();
      sides.set(el, set);
      if (across === "row") {
        set.add("top").add("bottom");
        if (i === 0) set.add("left");
        if (i === cells.length - 1) set.add("right");
      } else {
        set.add("left").add("right");
        if (i === 0) set.add("top");
        if (i === cells.length - 1) set.add("bottom");
      }
    });
  };
  const rowCells = cellsOf(row);
  if (kind !== "column") band(rowCells, "row");
  if (kind !== "row") {
    const col = rowCells.indexOf(cell);
    const rows = Array.from(body.children).filter((r) => r.classList.contains("kn-grid-row") && !r.classList.contains("kn-grid-row-hidden"));
    band(rows.map((r) => cellsOf(r)[col]).filter((c): c is HTMLElement => !!c), "column");
  }
  for (const [el, set] of sides) {
    el.classList.add("kn-grid-target");
    for (const side of set) el.style.setProperty(`--kn-target-${side}`, "2px");
    targetCells.push(el);
  }
}

// `onTarget`: told what the menu acts on as it opens (`"both"`), as an item
// with a `target` is pointed at, and null when the menu closes.
function showCellMenu(anchor: HTMLElement, items: MenuItem[], onTarget?: (kind: TargetKind | null) => void) {
  openMenu?.close();
  const menu = document.createElement("div");
  menu.className = "kn-grid-menu";
  menu.dataset.ui = "GridTable.cellMenu";
  menu.setAttribute("role", "menu");
  for (const item of items) {
    const checkable = item.checked !== undefined;
    const b = button(checkable ? `${item.checked ? "✓" : " "} ${item.label}` : item.label, item.ui, () => {
      close();
      item.run();
    });
    b.setAttribute("role", checkable ? "menuitemcheckbox" : "menuitem");
    if (checkable) b.setAttribute("aria-checked", String(item.checked));
    b.disabled = !!item.disabled;
    if (onTarget && item.target) {
      const kind = item.target;
      b.addEventListener("pointerenter", () => onTarget(kind));
      b.addEventListener("pointerleave", () => onTarget("both"));
      // From the keyboard only: the first item is focused as the menu opens.
      b.addEventListener("focus", () => {
        if (b.matches(":focus-visible")) onTarget(kind);
      });
    }
    if (!item.remove) {
      menu.append(b);
      continue;
    }
    const remove = item.remove;
    const row = document.createElement("div");
    row.className = "kn-grid-menu-row";
    const trash = button("", remove.ui, () => {
      close();
      remove.run();
    });
    trash.className = "kn-grid-menu-remove";
    trash.title = remove.label;
    trash.setAttribute("aria-label", remove.label);
    trash.append(iconElement("delete"));
    row.append(b, trash);
    menu.append(row);
  }
  onTarget?.("both");
  const rect = anchor.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 240))}px`;
  document.body.append(menu);
  const onPointer = (event: PointerEvent) => {
    if (!menu.contains(event.target as globalThis.Node) && event.target !== anchor) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
      anchor.focus();
    }
  };
  function close() {
    menu.remove();
    onTarget?.(null);
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", close, true);
    if (openMenu?.close === close) openMenu = null;
  }
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", close, true);
  openMenu = { close };
  menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
}

// A column's summary menu (in the page's body, as the cell menu): what it
// shows, and the condition for COUNTIF / SUMIF.
function showSummaryMenu(
  anchor: HTMLElement,
  text: GridText,
  columns: number,
  col: number,
  current: SummarySpec,
  apply: (spec: SummarySpec) => void,
) {
  openMenu?.close();
  const menu = document.createElement("form");
  menu.className = "kn-grid-menu kn-grid-summary-menu";
  menu.dataset.ui = "GridTable.summaryMenu";
  menu.setAttribute("aria-label", text.summaryMenu);

  const fn = document.createElement("select");
  fn.dataset.ui = "GridTable.summaryFunctionSelect";
  fn.setAttribute("aria-label", text.summaryMenu);
  fn.append(new Option(text.summaryNone, ""));
  for (const f of SUMMARY_FUNCTIONS) fn.append(new Option(text.summaryFunctions[f], f));
  fn.value = current?.fn ?? "";

  const criteriaLabel = document.createElement("label");
  const criteria = document.createElement("input");
  criteria.dataset.ui = "GridTable.summaryCriteriaInput";
  criteria.maxLength = MAX_CRITERIA_LENGTH;
  criteria.value = current?.criteria ?? "";
  criteria.placeholder = text.summaryCriteriaHint;
  criteria.title = text.summaryCriteriaHint;
  criteriaLabel.append(document.createTextNode(text.summaryCriteria), criteria);

  const rangeLabel = document.createElement("label");
  const range = document.createElement("select");
  range.dataset.ui = "GridTable.summaryRangeSelect";
  for (let i = 0; i < columns; i++) {
    range.append(new Option(i === col ? text.summaryThisColumn : text.summaryColumn.replace("{n}", String(i + 1)), String(i)));
  }
  range.value = String(current?.range ?? col);
  rangeLabel.append(document.createTextNode(text.summaryRange), range);

  const sync = () => {
    criteriaLabel.hidden = fn.value !== "countif" && fn.value !== "sumif";
    rangeLabel.hidden = fn.value !== "sumif";
  };
  fn.addEventListener("change", sync);
  sync();

  const submit = document.createElement("button");
  submit.type = "submit";
  submit.dataset.ui = "GridTable.summaryApplyButton";
  submit.textContent = text.summaryApply;
  menu.append(fn, criteriaLabel, rangeLabel, submit);
  menu.addEventListener("submit", (event) => {
    event.preventDefault();
    const f = fn.value as SummaryFunction | "";
    const r = Number(range.value);
    apply(
      f === ""
        ? null
        : {
            fn: f,
            ...(f === "countif" || f === "sumif" ? { criteria: criteria.value.slice(0, MAX_CRITERIA_LENGTH) } : {}),
            ...(f === "sumif" && r !== col ? { range: r } : {}),
          },
    );
    close();
  });

  const rect = anchor.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 300))}px`;
  document.body.append(menu);
  const onPointer = (event: PointerEvent) => {
    if (!menu.contains(event.target as globalThis.Node) && event.target !== anchor) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
      anchor.focus();
    }
  };
  // Scrolling the page closes it (not scrolling inside it).
  const onScroll = (event: Event) => {
    if (!menu.contains(event.target as globalThis.Node)) close();
  };
  function close() {
    menu.remove();
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", onScroll, true);
    if (openMenu?.close === close) openMenu = null;
  }
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", onScroll, true);
  openMenu = { close };
  fn.focus();
}

class GridTableView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private scroll: HTMLElement;
  private header: HTMLElement;
  private filter: GridFilterControls;
  private handle: HTMLElement | null = null;
  // The name on the header's left: an input for editors, text otherwise.
  private title!: HTMLInputElement | HTMLElement;
  // The "+" on the borders, for editors (border-insert.ts).
  private insert: BorderInsert | null = null;
  // The summary row, under the rows (in the scrolling part, so its columns
  // line up with theirs); not part of the document.
  private summaryRow: HTMLElement;
  private text: GridText;
  private editable: boolean;
  private frame = 0;

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    editor: Editor,
  ) {
    this.dom = document.createElement("div");
    this.dom.className = "kn-grid-table";
    this.dom.dataset.nodeType = "gridTable";
    this.dom.dataset.ui = "GridTable";
    this.text = gridText(editor);
    this.editable = editor.isEditable;
    if (editor.isEditable) this.dom.append(this.makeHandle(editor));
    this.filter = new GridFilterControls(view, () => String(this.node.attrs.id ?? ""), this.text);
    this.header = this.makeHeader(this.text);
    this.dom.append(this.header, this.filter.bar);
    this.scroll = document.createElement("div");
    this.scroll.className = "kn-grid-scroll";
    this.contentDOM = document.createElement("div");
    this.contentDOM.className = "kn-grid-body";
    this.contentDOM.setAttribute("role", "table");
    this.summaryRow = document.createElement("div");
    this.summaryRow.className = "kn-grid-summary";
    this.summaryRow.contentEditable = "false";
    this.summaryRow.dataset.ui = "GridTable.summaryRow";
    this.summaryRow.setAttribute("role", "row");
    this.scroll.append(this.contentDOM, this.summaryRow);
    this.dom.append(this.scroll, this.filter.noMatch);
    if (editor.isEditable) this.insert = this.makeBorderInsert();
    this.apply(node);
  }

  // A row or column added where the pointer is on a border (the rows a
  // filter hides have no lines; a row added next to them goes in place).
  private makeBorderInsert(): BorderInsert {
    const rows = () => Array.from(this.contentDOM.children).filter((el): el is HTMLElement => el.classList.contains("kn-grid-row"));
    const table = () => {
      const pos = this.getPos();
      return pos === undefined ? null : tableAt(this.view.state, pos);
    };
    return new BorderInsert({
      host: this.dom,
      area: () => this.contentDOM,
      clip: () => this.scroll,
      rows: () => {
        const node = table();
        if (!node || node.childCount >= MAX_GRID_ROWS) return [];
        const all = rows();
        // Not above the heading row (the new row would become the headings).
        return rowLines(all, (row) => all.indexOf(row)).filter((line) => line.at > 0 || !node.attrs.headerRow);
      },
      columns: () => {
        const node = table();
        if (!node || columnCount(node) >= MAX_GRID_COLUMNS) return [];
        const first = rows().find((row) => row.getBoundingClientRect().height > 0);
        const cells = first ? Array.from(first.children).filter((el) => el.classList.contains("kn-grid-cell")) : [];
        if (!cells.length) return [];
        return [
          // Not left of the row titles (the new column would become them).
          ...(node.attrs.headerColumn ? [] : [{ at: 0, pos: cells[0].getBoundingClientRect().left }]),
          ...cells.map((cell, i) => ({ at: i + 1, pos: cell.getBoundingClientRect().right })),
        ];
      },
      labels: { row: this.text.addRowHere, column: this.text.addColumnHere },
      uiName: "GridTable",
      onInsert: (target) => {
        const pos = this.getPos();
        if (pos === undefined) return;
        if (target.kind === "row") insertRow(this.view, pos, target.at);
        else insertColumn(this.view, pos, target.at);
      },
    });
  }

  // The table's ⋮⋮, in the margin on its left like other blocks' (BlockNote's
  // own is only for its block containers): dragged, it moves the table as
  // BlockNote moves a block (its side menu's drag start); clicked, a menu to
  // duplicate or delete it.
  private makeHandle(editor: Editor): HTMLElement {
    const text = this.text;
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "kn-grid-handle";
    handle.contentEditable = "false";
    handle.draggable = true;
    handle.dataset.ui = "GridTable.handle";
    handle.textContent = "⠿";
    handle.title = text.handle;
    handle.setAttribute("aria-label", text.handle);
    handle.setAttribute("aria-haspopup", "menu");
    const sideMenu = () => editor.getExtension?.(SideMenuExtension);
    handle.addEventListener("dragstart", (event) => {
      const id = this.node.attrs.id;
      if (!id) return;
      sideMenu()?.blockDragStart(event, { id } as never);
    });
    handle.addEventListener("dragend", () => sideMenu()?.blockDragEnd());
    handle.addEventListener("click", (event) => {
      event.preventDefault();
      const pos = this.getPos();
      if (pos === undefined) return;
      showCellMenu(handle, [
        { label: text.duplicateTable, ui: "GridTable.duplicateItem", run: () => duplicateTable(this.view, pos) },
        { label: text.toChildTable, ui: "GridTable.toChildTableItem", run: () => void convertToChildTable(this.view, this.getPos, text) },
        {
          label: text.deleteTable,
          ui: "GridTable.deleteItem",
          run: async () => {
            if (!(await showConfirm(text.deleteTableConfirm, { danger: true }))) return;
            const now = this.getPos();
            if (now !== undefined) deleteTable(this.view, now);
          },
        },
      ]);
    });
    this.handle = handle;
    return handle;
  }

  // The header above the table (as a child page table's): its name on the
  // left; on the right its filter, and for editors a ⋯ opening its menu.
  // Under it, the filter's bar.
  private makeHeader(text: GridText): HTMLElement {
    const header = document.createElement("div");
    header.className = "kn-grid-header";
    header.contentEditable = "false";
    this.title = this.editable ? this.makeTitleInput(text) : document.createElement("span");
    if (!this.editable) {
      this.title.className = "kn-grid-title";
      this.title.dataset.ui = "GridTable.title";
    }
    header.append(this.title, this.filter.menu);
    if (!this.editable) return header;
    const menuButton = button("⋯", "GridTable.menuButton", () => this.openTableMenu(menuButton, text));
    menuButton.className = "kn-grid-menu-button";
    menuButton.title = text.tableMenu;
    menuButton.setAttribute("aria-label", text.tableMenu);
    menuButton.setAttribute("aria-haspopup", "menu");
    header.append(menuButton);
    return header;
  }

  // The name, typed in place and saved on Enter or leaving the field (one
  // change, not one per key); Esc puts back what was there.
  private makeTitleInput(text: GridText): HTMLInputElement {
    const input = document.createElement("input");
    input.className = "kn-grid-title-input";
    input.dataset.ui = "GridTable.titleInput";
    input.placeholder = text.title;
    input.maxLength = MAX_GRID_TITLE;
    input.setAttribute("aria-label", text.titleLabel);
    let cancelled = false;
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelled = true;
        input.blur();
      }
    });
    input.addEventListener("blur", () => {
      const saved = String(this.node.attrs.title ?? "");
      const next = input.value.replace(/\s+/g, " ").trim();
      if (cancelled || next === saved) {
        input.value = saved;
      } else {
        const pos = this.getPos();
        if (pos !== undefined) setTableAttr(this.view, pos, "title", next);
      }
      cancelled = false;
    });
    return input;
  }

  private openTableMenu(anchor: HTMLElement, text: GridText) {
    const pos = this.getPos();
    const table = pos === undefined ? null : tableAt(this.view.state, pos);
    if (pos === undefined || !table) return;
    // Each runs on the table where it is then.
    const at = (run: (pos: number) => void) => () => {
      const now = this.getPos();
      if (now !== undefined) run(now);
    };
    const headerRow = table.attrs.headerRow === true;
    const headerColumn = table.attrs.headerColumn === true;
    const summary = !!table.attrs.summary;
    showCellMenu(anchor, [
      {
        label: text.headerRow,
        ui: "GridTable.headerRowItem",
        checked: headerRow,
        run: at((p) => setTableAttr(this.view, p, "headerRow", !headerRow)),
      },
      {
        label: text.headerColumn,
        ui: "GridTable.headerColumnItem",
        checked: headerColumn,
        run: at((p) => setTableAttr(this.view, p, "headerColumn", !headerColumn)),
      },
      {
        label: text.summaryRow,
        ui: "GridTable.summaryRowItem",
        checked: summary,
        run: at((p) => {
          const latest = tableAt(this.view.state, p);
          if (!latest) return;
          setTableAttr(this.view, p, "summary", summary ? "" : serializeSummary(Array.from({ length: columnCount(latest) }, () => null)));
        }),
      },
      {
        label: text.addRow,
        ui: "GridTable.addRowItem",
        run: at((p) => insertRow(this.view, p, Infinity)),
        disabled: table.childCount >= MAX_GRID_ROWS,
      },
      {
        label: text.addColumn,
        ui: "GridTable.addColumnItem",
        run: at((p) => insertColumn(this.view, p, MAX_GRID_COLUMNS)),
        disabled: columnCount(table) >= MAX_GRID_COLUMNS,
      },
      { label: text.duplicateTable, ui: "GridTable.duplicateItem", run: at((p) => duplicateTable(this.view, p)) },
      { label: text.toChildTable, ui: "GridTable.toChildTableItem", run: () => void convertToChildTable(this.view, this.getPos, text) },
      {
        label: text.deleteTable,
        ui: "GridTable.deleteItem",
        run: async () => {
          if (!(await showConfirm(text.deleteTableConfirm, { danger: true }))) return;
          const now = this.getPos();
          if (now !== undefined) deleteTable(this.view, now);
        },
      },
    ]);
  }

  private apply(node: PMNode) {
    this.dom.dataset.id = String(node.attrs.id ?? "");
    this.dom.dataset.headerRow = String(node.attrs.headerRow === true);
    this.dom.dataset.headerColumn = String(node.attrs.headerColumn === true);
    // The name (not over what's being typed in it).
    const title = String(node.attrs.title ?? "");
    if (this.title instanceof HTMLInputElement) {
      if (document.activeElement !== this.title) this.title.value = title;
    } else {
      this.title.textContent = title;
      this.title.hidden = !title;
    }
    const widths = gridWidths(node.attrs.widths, columnCount(node));
    this.contentDOM.style.setProperty("--kn-grid-columns", columnsTemplate(widths));
    this.summaryRow.style.setProperty("--kn-grid-columns", columnsTemplate(widths));
    this.drawSummary(node);
    this.filter.draw();
    // Once ProseMirror has drawn the rows and cells.
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.roles());
  }

  // Header cells read as headers (to screen readers too).
  private roles() {
    const headerRow = this.node.attrs.headerRow === true;
    const headerColumn = this.node.attrs.headerColumn === true;
    Array.from(this.contentDOM.children).forEach((row, r) => {
      Array.from(row.children)
        .filter((cell) => cell.classList.contains("kn-grid-cell"))
        .forEach((cell, c) => {
          const role = headerRow && r === 0 ? "columnheader" : headerColumn && c === 0 ? "rowheader" : "cell";
          if (cell.getAttribute("role") !== role) cell.setAttribute("role", role);
        });
    });
  }

  // The summary row: each column's value, worked out from the text of the
  // body's cells (the header row and the rows a filter hides left out). An
  // editor clicks a column's cell to choose what it shows.
  private drawSummary(node: PMNode) {
    const columns = columnCount(node);
    const specs = parseSummary(node.attrs.summary, columns);
    this.summaryRow.hidden = !specs;
    this.dom.dataset.summary = String(!!specs);
    if (!specs) {
      this.summaryRow.replaceChildren();
      return;
    }
    const rows: string[][] = [];
    const hidden = tableFilter(this.view.state, String(node.attrs.id ?? ""))?.hidden;
    node.forEach((row, _offset, r) => {
      if ((r === 0 && node.attrs.headerRow === true) || hidden?.has(r)) return;
      const cells: string[] = [];
      row.forEach((cell) => cells.push(cell.textBetween(0, cell.content.size, " ", " ")));
      rows.push(cells);
    });
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
    const cells = specs.map((spec, col) => {
      const cell = document.createElement(this.editable ? "button" : "div");
      cell.className = "kn-grid-summary-cell";
      cell.dataset.ui = "GridTable.summaryCell";
      cell.dataset.col = String(col);
      cell.setAttribute("role", "cell");
      const value = summaryValue(spec, rows, col);
      const label = document.createElement("span");
      label.className = "kn-grid-summary-fn";
      const shown = document.createElement("span");
      shown.className = "kn-grid-summary-value";
      shown.dataset.ui = "GridTable.summaryValue";
      if (spec) {
        label.textContent = this.text.summaryFunctions[spec.fn] + (spec.criteria ? ` ${spec.criteria}` : "");
        shown.textContent = value === null ? "–" : number.format(roundSummary(value));
      } else if (col === 0) {
        label.textContent = this.text.summaryLabel;
      }
      cell.append(label, shown);
      if (cell instanceof HTMLButtonElement) {
        cell.type = "button";
        cell.title = this.text.summaryMenu;
        cell.addEventListener("click", (event) => {
          event.preventDefault();
          this.chooseSummary(cell, col);
        });
      }
      return cell;
    });
    this.summaryRow.replaceChildren(...cells);
  }

  // A column's summary: the function, and for COUNTIF / SUMIF the condition
  // (and SUMIF's column to test it on).
  private chooseSummary(anchor: HTMLElement, col: number) {
    const pos = this.getPos();
    const table = pos === undefined ? null : tableAt(this.view.state, pos);
    if (pos === undefined || !table) return;
    const columns = columnCount(table);
    const specs = parseSummary(table.attrs.summary, columns) ?? Array.from({ length: columns }, () => null);
    showSummaryMenu(anchor, this.text, columns, col, specs[col], (spec) => {
      const now = this.getPos();
      const latest = now === undefined ? null : tableAt(this.view.state, now);
      if (now === undefined || !latest) return;
      const next = parseSummary(latest.attrs.summary, columnCount(latest)) ?? Array.from({ length: columnCount(latest) }, () => null);
      if (col >= next.length) return;
      next[col] = spec;
      setTableAttr(this.view, now, "summary", serializeSummary(next));
    });
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.apply(node);
    return true;
  }

  stopEvent(event: Event): boolean {
    const target = event.target as globalThis.Node;
    return (
      this.header.contains(target) ||
      this.filter.contains(target) ||
      !!this.handle?.contains(target) ||
      this.summaryRow.contains(target) ||
      !!this.insert?.contains(target)
    );
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection") return false;
    if (this.header.contains(mutation.target) || this.filter.contains(mutation.target)) return true;
    if (this.handle?.contains(mutation.target)) return true;
    if (this.summaryRow.contains(mutation.target)) return true;
    if (this.insert?.contains(mutation.target)) return true;
    return (
      mutation.type === "attributes" &&
      (mutation.target === this.dom || mutation.target === this.scroll || mutation.target === this.contentDOM)
    );
  }

  destroy() {
    this.filter.destroy();
    this.insert?.destroy();
    cancelAnimationFrame(this.frame);
  }
}

class GridCellView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private controls: HTMLElement | null = null;
  // A typed column's cell: its value's control (grid-values.ts), and what it
  // was drawn for.
  private valueBox: HTMLElement | null = null;
  private drawnFor = "";
  private text: GridText;
  private editable: boolean;

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    private editor: Editor,
    decorations: readonly Decoration[],
  ) {
    this.dom = document.createElement("div");
    this.dom.className = "kn-grid-cell";
    this.dom.dataset.nodeType = "gridCell";
    this.dom.dataset.ui = "GridTable.cell";
    this.dom.dataset.id = String(node.attrs.id ?? "");
    this.dom.setAttribute("role", "cell");
    this.contentDOM = document.createElement("div");
    this.contentDOM.className = "kn-grid-cell-content";
    this.dom.append(this.contentDOM);
    this.text = gridText(editor);
    this.editable = editor.isEditable;
    if (editor.isEditable) this.dom.append(this.makeControls(this.text, editor.dictionary as unknown as BlockNoteText));
    this.drawValue(decorations);
  }

  // The control of a typed column's cell (its blocks hidden behind it, a
  // user cell's mention aside), drawn again when its value or rule changes.
  // Not while it's being typed into (it would lose the caret).
  private drawValue(decorations: readonly Decoration[]) {
    const spec = decorations.map((d) => (d as unknown as { spec: Partial<CellSpec> }).spec).find((s) => s?.knGrid) as CellSpec | undefined;
    const drawFor = spec ? `${spec.knGrid}\u0000${JSON.stringify(this.node.toJSON())}` : "";
    if (drawFor === this.drawnFor) return;
    const typing = !!this.valueBox?.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type !== "checkbox";
    if (typing && spec && this.drawnFor.startsWith(`${spec.knGrid}\u0000`)) return;
    this.drawnFor = drawFor;
    this.valueBox?.remove();
    this.valueBox = null;
    if (!spec) {
      this.contentDOM.removeAttribute("contenteditable");
      return;
    }
    this.contentDOM.contentEditable = "false";
    this.valueBox = cellControl({
      view: this.view,
      cellPos: this.getPos,
      cell: this.node,
      spec,
      editable: this.editable,
      text: this.text,
      menu: showCellMenu,
    });
    // A paste with the control focused (an option's button, a checkbox…;
    // ProseMirror leaves the control's events alone): as into the cell. A
    // number field takes text as typed.
    if (this.editable) {
      this.valueBox.addEventListener("paste", (event) => {
        const target = event.target as HTMLElement;
        if (target instanceof HTMLInputElement && target.type === "text") return;
        event.preventDefault();
        event.stopPropagation();
        const pos = this.getPos();
        if (pos !== undefined && event.clipboardData) pasteAtCell(this.view, this.editor, pos, event.clipboardData);
      });
    }
    this.dom.insertBefore(this.valueBox, this.contentDOM);
  }

  private place() {
    const pos = this.getPos();
    return pos === undefined ? null : cellPlace(this.view.state, pos);
  }

  private makeControls(text: GridText, bn: BlockNoteText): HTMLElement {
    const controls = document.createElement("div");
    controls.className = "kn-grid-cell-controls";
    controls.contentEditable = "false";
    controls.append(this.makeColumnButton(text, bn));
    const menuButton = button("⋯", "GridTable.cellMenuButton", () => {
      const place = this.place();
      if (!place) return;
      const table = tableAt(this.view.state, place.tablePos);
      if (!table) return;
      const { tablePos, row, col } = place;
      const view = this.view;
      menuOpen = true;
      showCellMenu(
        menuButton,
        [
          { label: text.insertRowAbove, ui: "GridTable.insertRowAboveItem", run: () => insertRow(view, tablePos, row), disabled: table.childCount >= MAX_GRID_ROWS, target: "row" },
          { label: text.insertRowBelow, ui: "GridTable.insertRowBelowItem", run: () => insertRow(view, tablePos, row + 1), disabled: table.childCount >= MAX_GRID_ROWS, target: "row" },
          { label: text.insertColumnLeft, ui: "GridTable.insertColumnLeftItem", run: () => insertColumn(view, tablePos, col), disabled: columnCount(table) >= MAX_GRID_COLUMNS, target: "column" },
          { label: text.insertColumnRight, ui: "GridTable.insertColumnRightItem", run: () => insertColumn(view, tablePos, col + 1), disabled: columnCount(table) >= MAX_GRID_COLUMNS, target: "column" },
          { label: text.deleteRow, ui: "GridTable.deleteRowItem", run: () => deleteRow(view, tablePos, row), disabled: table.childCount <= 1, target: "row" },
          { label: text.deleteColumn, ui: "GridTable.deleteColumnItem", run: () => deleteColumn(view, tablePos, col), disabled: columnCount(table) <= 1, target: "column" },
        ],
        (kind) => {
          if (kind === null) menuOpen = false;
          markTarget(this.dom, kind);
        },
      );
    });
    menuButton.className = "kn-grid-cell-menu-button";
    menuButton.replaceChildren(dotsIcon(true));
    // Pointed at (or focused), it shows the row and column its menu acts on;
    // the open menu keeps them shown, narrowed to what an item acts on.
    let menuOpen = false;
    const preview = (kind: TargetKind | null) => {
      if (!menuOpen) markTarget(this.dom, kind);
    };
    menuButton.addEventListener("pointerenter", () => preview("both"));
    menuButton.addEventListener("pointerleave", () => preview(null));
    menuButton.addEventListener("focus", () => {
      if (menuButton.matches(":focus-visible")) preview("both");
    });
    menuButton.addEventListener("blur", () => preview(null));
    menuButton.title = text.cellMenu;
    menuButton.setAttribute("aria-label", text.cellMenu);
    menuButton.setAttribute("aria-haspopup", "menu");

    const handle = document.createElement("div");
    handle.className = "kn-grid-resize";
    handle.dataset.ui = "GridTable.resizeHandle";
    handle.title = text.resize;
    handle.addEventListener("pointerdown", (event) => this.resize(event, handle));
    controls.append(menuButton, handle);
    this.controls = controls;
    return controls;
  }

  // The column's button, at the top of its first row's cell (shown there
  // only, by CSS): clicked, it selects the column (grid-columns.ts) and opens
  // its menu; dragged sideways, it moves the column where it's let go.
  private makeColumnButton(text: GridText, bn: BlockNoteText): HTMLElement {
    const colButton = document.createElement("button");
    colButton.type = "button";
    colButton.className = "kn-grid-col-button";
    colButton.dataset.ui = "GridTable.columnButton";
    colButton.append(dotsIcon());
    colButton.title = text.columnMenu;
    colButton.setAttribute("aria-label", text.columnMenu);
    colButton.setAttribute("aria-haspopup", "menu");
    // Pointed at, it shows its column (its menu selects the column).
    colButton.addEventListener("pointerenter", () => markTarget(this.dom, "column"));
    colButton.addEventListener("pointerleave", () => markTarget(null, null));
    colButton.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const place = this.place();
      if (!place) return;
      const startX = event.clientX;
      let target: number | null = null;
      const headCells = () =>
        Array.from(this.dom.parentElement?.children ?? []).filter((c): c is HTMLElement => c.classList.contains("kn-grid-cell"));
      const mark = (index: number | null) =>
        headCells().forEach((cell, i) => {
          if (i === index && index !== place.col) cell.dataset.colDrop = index < place.col ? "before" : "after";
          else delete cell.dataset.colDrop;
        });
      colButton.setPointerCapture(event.pointerId);
      const move = (e: PointerEvent) => {
        if (target === null && Math.abs(e.clientX - startX) < 6) return;
        // The column the pointer is over.
        const cells = headCells();
        const over = cells.findIndex((cell) => {
          const r = cell.getBoundingClientRect();
          return e.clientX >= r.left && e.clientX < r.right;
        });
        target = over >= 0 ? over : e.clientX < startX ? 0 : cells.length - 1;
        mark(target);
      };
      const up = () => {
        colButton.removeEventListener("pointermove", move);
        colButton.removeEventListener("pointerup", up);
        colButton.removeEventListener("pointercancel", up);
        mark(null);
        if (target !== null) {
          if (target !== place.col) moveColumn(this.view, place.tablePos, place.col, target);
          return;
        }
        this.openColumnMenu(colButton, text, bn);
      };
      colButton.addEventListener("pointermove", move);
      colButton.addEventListener("pointerup", up);
      colButton.addEventListener("pointercancel", up);
    });
    return colButton;
  }

  private openColumnMenu(anchor: HTMLElement, text: GridText, bn: BlockNoteText) {
    const place = this.place();
    const table = place && tableAt(this.view.state, place.tablePos);
    if (!place || !table) return;
    const view = this.view;
    const column = { tablePos: place.tablePos, col: place.col };
    selectColumn(view, column);
    // Each runs on the column as it is then (the table may have changed).
    const current = () => selectedColumn(view.state) ?? column;
    const colors = (attr: "textColor" | "backgroundColor") => () =>
      showCellMenu(
        anchor,
        BLOCKNOTE_COLORS.map((color) => ({
          label: bn.color_picker.colors[color],
          ui: "GridTable.columnColorItem",
          run: () => styleColumn(view, current(), attr, color),
        })),
      );
    const columns = columnCount(table);
    showCellMenu(anchor, [
      { label: text.copyColumn, ui: "GridTable.copyColumnItem", run: () => void copyColumn(view, current()) },
      { label: text.clearColumn, ui: "GridTable.clearColumnItem", run: () => clearColumn(view, current(), newId) },
      { label: text.moveColumnLeft, ui: "GridTable.moveColumnLeftItem", run: () => moveColumn(view, current().tablePos, current().col, current().col - 1), disabled: place.col === 0 },
      { label: text.moveColumnRight, ui: "GridTable.moveColumnRightItem", run: () => moveColumn(view, current().tablePos, current().col, current().col + 1), disabled: place.col >= columns - 1 },
      { label: `${bn.color_picker.text_title}…`, ui: "GridTable.columnTextColorItem", run: colors("textColor") },
      { label: `${bn.color_picker.background_title}…`, ui: "GridTable.columnBackgroundItem", run: colors("backgroundColor") },
      {
        label: `${text.alignment}…`,
        ui: "GridTable.columnAlignmentItem",
        run: () =>
          showCellMenu(
            anchor,
            (["left", "center", "right"] as const).map((align) => ({
              label: bn.formatting_toolbar[`align_${align}`].tooltip,
              ui: "GridTable.columnAlignItem",
              run: () => styleColumn(view, current(), "textAlignment", align),
            })),
          ),
      },
      { label: `${text.columnType}…`, ui: "GridTable.columnTypeItem", run: () => this.chooseType(anchor, text, table, current) },
      ...this.typeItems(text, table, place.col, current),
      { label: text.deleteColumn, ui: "GridTable.deleteColumnItem", run: () => deleteColumn(view, current().tablePos, current().col), disabled: columns <= 1 },
    ]);
  }

  // The kinds a column can be (grid-types.ts), its own marked.
  private chooseType(anchor: HTMLElement, text: GridText, table: PMNode, current: () => { tablePos: number; col: number }) {
    const tableId = String(table.attrs.id ?? "");
    const now = parseColumns(table.attrs.columns, columnCount(table))[current().col];
    const kinds: { key: keyof GridText["types"]; column: GridColumn | null }[] = [
      { key: "text", column: null },
      { key: "number", column: { type: "number", grouping: now?.type === "number" ? now.grouping : true, decimals: now?.type === "number" ? now.decimals : null } },
      { key: "date", column: { type: "date" } },
      { key: "select", column: { type: "select", multiple: false, options: now?.type === "select" ? now.options : [] } },
      { key: "multiSelect", column: { type: "select", multiple: true, options: now?.type === "select" ? now.options : [] } },
      { key: "checkbox", column: { type: "checkbox" } },
      { key: "user", column: { type: "user" } },
      { key: "masked", column: { type: "masked" } },
      { key: "autoNumber", column: { type: "autoNumber", last: now?.type === "autoNumber" ? now.last : 0 } },
    ];
    const same = (column: GridColumn | null) =>
      column?.type === now?.type && (column?.type !== "select" || (now?.type === "select" && column.multiple === now.multiple));
    showCellMenu(
      anchor,
      kinds.map((k) => ({
        label: `${same(k.column) ? "✓ " : "   "}${text.types[k.key]}`,
        ui: "GridTable.columnTypeOption",
        run: () => void changeColumnType(this.view, tableId, current().col, k.column, text, text.types[k.key]),
      })),
    );
  }

  // Menu items for the column's type: a select column's options, a masked
  // column's passphrase (hiding it again).
  private typeItems(text: GridText, table: PMNode, col: number, current: () => { tablePos: number; col: number }) {
    const tableId = String(table.attrs.id ?? "");
    const column = parseColumns(table.attrs.columns, columnCount(table))[col];
    if (column?.type === "select" && this.editable) {
      return [
        { label: text.renameOption, ui: "GridTable.renameOptionItem", run: () => void editOption(this.view, tableId, current().col, text, "rename"), disabled: column.options.length === 0 },
        { label: text.deleteOption, ui: "GridTable.deleteOptionItem", run: () => void editOption(this.view, tableId, current().col, text, "delete"), disabled: column.options.length === 0 },
      ];
    }
    if (column?.type === "number" && this.editable) {
      const set = (next: GridColumn) => {
        const t = tableAt(this.view.state, current().tablePos);
        if (!t) return;
        const list = parseColumns(t.attrs.columns, columnCount(t));
        list[current().col] = next;
        setTableAttr(this.view, current().tablePos, "columns", serializeColumns(list));
      };
      return [
        {
          label: `${column.grouping ? "✓ " : "   "}${text.numberGrouping}`,
          ui: "GridTable.numberGroupingItem",
          run: () => set({ ...column, grouping: !column.grouping }),
        },
        {
          label: `${text.numberDecimals}…`,
          ui: "GridTable.numberDecimalsItem",
          run: () =>
            void showChoice(
              text.numberDecimals,
              [{ value: "", label: text.numberDecimalsAsTyped }, ...[0, 1, 2, 3].map((d) => ({ value: String(d), label: String(d) }))],
            ).then((choice) => {
              if (choice !== null) set({ ...column, decimals: choice === "" ? null : Number(choice) });
            }),
        },
      ];
    }
    if (column?.type === "masked") {
      const open = !!columnRing(this.view.state, tableId, col);
      return [
        open
          ? { label: text.maskedHide, ui: "GridTable.maskedHideItem", run: () => lockColumn(this.view, tableId, current().col) }
          : { label: text.maskedShow, ui: "GridTable.maskedShowItem", run: () => void unlockColumn(this.view, tableId, current().col, text) },
      ];
    }
    return [];
  }

  // Dragging the cell's right edge: this column and the next one share
  // their width differently; saved when let go.
  private resize(event: PointerEvent, handle: HTMLElement) {
    const place = this.place();
    const body = this.dom.parentElement?.parentElement;
    if (!place || !body?.classList.contains("kn-grid-body")) return;
    // Its own row's: the first one may be hidden by a filter.
    const cells = Array.from(this.dom.parentElement?.children ?? []).filter((c) => c.classList.contains("kn-grid-cell"));
    const { col, tablePos } = place;
    if (col >= cells.length - 1) return;
    event.preventDefault();
    const px = cells.map((c) => c.getBoundingClientRect().width);
    const pair = px[col] + px[col + 1];
    const startX = event.clientX;
    handle.setPointerCapture(event.pointerId);
    const widths = [...px];
    const move = (e: PointerEvent) => {
      const left = Math.min(pair - MIN_COLUMN_PX, Math.max(MIN_COLUMN_PX, px[col] + e.clientX - startX));
      widths[col] = left;
      widths[col + 1] = pair - left;
      body.style.setProperty("--kn-grid-columns", columnsTemplate(widths));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      setTableAttr(this.view, tablePos, "widths", JSON.stringify(widths.map((w) => Math.round(w))));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type.name !== "gridCell") return false;
    this.node = node;
    this.dom.dataset.id = String(node.attrs.id ?? "");
    this.drawValue(decorations);
    return true;
  }

  stopEvent(event: Event): boolean {
    const target = event.target as globalThis.Node;
    return !!this.controls?.contains(target) || !!this.valueBox?.contains(target);
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection") return false;
    if (this.controls?.contains(mutation.target)) return true;
    if (this.valueBox?.contains(mutation.target)) return true;
    if (mutation.type === "attributes" && mutation.target === this.contentDOM) return true;
    return mutation.type === "attributes" && mutation.target === this.dom;
  }
}

type NodeConfig = Parameters<typeof Node.create>[0];

const GridTableNode = Node.create(GRID_TABLE_NODES.gridTable as NodeConfig).extend({
  addNodeView() {
    const editor = (this.options as { editor: Editor }).editor;
    return ({ node, view, getPos }) => new GridTableView(node, view, getPos, editor);
  },
});

const GridRowNode = Node.create(GRID_TABLE_NODES.gridRow as NodeConfig);

const GridCellNode = Node.create(GRID_TABLE_NODES.gridCell as NodeConfig).extend({
  addNodeView() {
    const editor = (this.options as { editor: Editor }).editor;
    return ({ node, view, getPos, decorations }) => new GridCellView(node, view, getPos, editor, decorations);
  },
});

export const gridTableBlock = createBlockSpecFromTiptapNode(
  { node: GridTableNode, type: "gridTable", content: "none" },
  GRID_TABLE_PROPS,
  [gridExtension()],
);
export const gridRowBlock = createBlockSpecFromTiptapNode({ node: GridRowNode, type: "gridRow", content: "none" }, {});
export const gridCellBlock = createBlockSpecFromTiptapNode({ node: GridCellNode, type: "gridCell", content: "none" }, {});

// A new table: 3 × 3, the first row as headings.
export function newGridTable() {
  const cell = () => ({ type: "gridCell", children: [{ type: "paragraph" }] });
  const row = () => ({ type: "gridRow", children: [cell(), cell(), cell()] });
  return { type: "gridTable", props: { headerRow: true }, children: [row(), row(), row()] };
}
