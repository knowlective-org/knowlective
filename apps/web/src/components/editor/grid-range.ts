import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { copyTable } from "@/lib/clipboard-table";
import { columnKey, selectedColumn } from "./grid-columns";
import { rowHidden } from "./grid-filter-view";
import { columnCount } from "./grid-values";

// Cells of an extended table selected like a spreadsheet's (as the child page
// table's: cell-range.ts): dragging from one cell into another, or
// Shift+clicking a cell, selects the rectangle between them. Text selection
// runs along the rows, so it can't take one. Kept in this plugin's state, its
// cells marked; while there's one, Ctrl/⌘+C copies it, Delete or Backspace
// empties its cells, a paste goes into it (grid-table-block.ts: one value
// into every cell, table data from its first cell) and Esc lets it go. It
// goes with a press anywhere, or a key that isn't one of those.
// A selected column (grid-columns.ts) takes a paste the same way: as the
// range of its body cells.

type Cell = { r: number; c: number };
export type GridRange = { tablePos: number; anchor: Cell; focus: Cell };

export const rangeKey = new PluginKey<GridRange | null>("knowlective-grid-range");

export function selectedRange(state: EditorState): GridRange | null {
  return rangeKey.getState(state) ?? null;
}

function tableAt(state: EditorState, tablePos: number): PMNode | null {
  const table = state.doc.nodeAt(tablePos);
  return table?.type.name === "gridTable" ? table : null;
}

export function rangeBounds(range: GridRange) {
  return {
    top: Math.min(range.anchor.r, range.focus.r),
    bottom: Math.max(range.anchor.r, range.focus.r),
    left: Math.min(range.anchor.c, range.focus.c),
    right: Math.max(range.anchor.c, range.focus.c),
  };
}

// The range's cells, row by row: their positions and nodes. Not those in rows
// hidden by a filter (what's done to a range is to what's seen of it).
export function rangeCells(state: EditorState, range: GridRange): { pos: number; cell: PMNode; r: number; c: number }[] {
  const table = tableAt(state, range.tablePos);
  if (!table) return [];
  const { top, bottom, left, right } = rangeBounds(range);
  const out: { pos: number; cell: PMNode; r: number; c: number }[] = [];
  let rowPos = range.tablePos + 1;
  table.forEach((row, _rowOffset, r) => {
    if (r >= top && r <= bottom && !rowHidden(state, table, r)) {
      let cellPos = rowPos + 1;
      row.forEach((cell, _offset, c) => {
        if (c >= left && c <= right) out.push({ pos: cellPos, cell, r, c });
        cellPos += cell.nodeSize;
      });
    }
    rowPos += row.nodeSize;
  });
  return out;
}

// The selected column's body cells as a range (for a paste into it).
export function columnRange(state: EditorState): GridRange | null {
  const column = selectedColumn(state);
  const table = column && tableAt(state, column.tablePos);
  if (!column || !table) return null;
  const top = table.attrs.headerRow === true ? 1 : 0;
  if (top >= table.childCount) return null;
  return { tablePos: column.tablePos, anchor: { r: top, c: column.col }, focus: { r: table.childCount - 1, c: column.col } };
}

// The cell an element is in: its table's position, row and column.
function cellOf(view: EditorView, el: Element | null): (Cell & { tablePos: number }) | null {
  const cellEl = el?.closest<HTMLElement>(".kn-grid-cell");
  const content = cellEl?.querySelector(":scope > .kn-grid-cell-content");
  if (!cellEl || !content || !view.dom.contains(cellEl)) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(content, 0);
  } catch {
    return null;
  }
  const $pos = view.state.doc.resolve(pos);
  for (let d = $pos.depth; d >= 3; d--) {
    if ($pos.node(d).type.name === "gridCell") return { tablePos: $pos.before(d - 2), r: $pos.index(d - 2), c: $pos.index(d - 1) };
  }
  return null;
}

// The cell the caret is in (where a Shift+click starts from).
function caretCell(state: EditorState): (Cell & { tablePos: number }) | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d >= 3; d--) {
    if ($from.node(d).type.name === "gridCell") return { tablePos: $from.before(d - 2), r: $from.index(d - 2), c: $from.index(d - 1) };
  }
  return null;
}

const same = (a: Cell, b: Cell) => a.r === b.r && a.c === b.c;

export function selectRange(view: EditorView, range: GridRange | null) {
  const tr = view.state.tr.setMeta(rangeKey, range);
  // One selection at a time: a range lets a selected column go.
  if (range && selectedColumn(view.state)) tr.setMeta(columnKey, null);
  view.dispatch(tr);
}

// To the clipboard: the cells' texts as a table (lib/clipboard-table.ts),
// as a column's copy does.
async function copyRange(view: EditorView, range: GridRange) {
  const rows = new Map<number, string[]>();
  for (const { cell, r } of rangeCells(view.state, range)) {
    const texts = rows.get(r) ?? [];
    texts.push(cell.textBetween(0, cell.content.size, "\n", "\n"));
    rows.set(r, texts);
  }
  if (rows.size) await copyTable([...rows.values()]);
}

// The cells emptied (each keeps one empty paragraph).
function clearRange(view: EditorView, range: GridRange, newId: () => string) {
  const { state } = view;
  const { schema } = state;
  const tr = state.tr;
  for (const { pos, cell } of rangeCells(state, range).reverse()) {
    tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, schema.nodes.blockContainer.create({ id: newId() }, schema.nodes.paragraph.create()));
  }
  if (tr.docChanged) view.dispatch(tr);
}

export function rangePlugin(options: {
  newId: () => string;
  // A paste into the range (or the selected column's cells).
  paste: (view: EditorView, range: GridRange, data: DataTransfer) => void;
}): Plugin<GridRange | null> {
  return new Plugin<GridRange | null>({
    key: rangeKey,
    state: {
      init: () => null,
      apply: (tr, value, _old, state) => {
        const meta = tr.getMeta(rangeKey) as GridRange | null | undefined;
        if (meta !== undefined) return meta;
        if (!value || !tr.docChanged) return value;
        // Kept through changes while the table still has its cells.
        const mapped = tr.mapping.mapResult(value.tablePos, -1);
        const table = mapped.deleted ? null : tableAt(state, mapped.pos);
        if (!table) return null;
        const { bottom, right } = rangeBounds(value);
        return bottom < table.childCount && right < columnCount(table) ? { ...value, tablePos: mapped.pos } : null;
      },
    },
    props: {
      decorations(state) {
        const range = selectedRange(state);
        if (!range) return null;
        return DecorationSet.create(
          state.doc,
          rangeCells(state, range).map(({ pos, cell }) => Decoration.node(pos, pos + cell.nodeSize, { class: "kn-grid-range-selected" })),
        );
      },
    },
    view(view) {
      // The cell a drag started in.
      let anchor: (Cell & { tablePos: number }) | null = null;
      // The table being dragged over (its text not selectable meanwhile).
      let dragTable: HTMLElement | null = null;
      const endDrag = () => {
        anchor = null;
        dragTable?.classList.remove("kn-grid-ranging");
        dragTable = null;
      };

      // On the document, before ProseMirror (a Shift+click is a range's,
      // not the text selection's).
      const onDown = (event: MouseEvent) => {
        endDrag();
        const target = event.target as Element | null;
        const range = selectedRange(view.state);
        const inControls = !!target?.closest?.(".kn-grid-cell-controls, .kn-grid-menu");
        const cell = event.button === 0 && !inControls && target && view.dom.contains(target) ? cellOf(view, target) : null;
        if (cell && event.shiftKey) {
          const from = range ? { tablePos: range.tablePos, ...range.anchor } : caretCell(view.state);
          if (from && from.tablePos === cell.tablePos && !same(from, cell)) {
            event.preventDefault();
            event.stopPropagation();
            window.getSelection()?.removeAllRanges();
            selectRange(view, { tablePos: cell.tablePos, anchor: { r: from.r, c: from.c }, focus: { r: cell.r, c: cell.c } });
            return;
          }
        }
        if (range) selectRange(view, null);
        anchor = cell;
      };
      const onMove = (event: MouseEvent) => {
        if (!anchor) return;
        if ((event.buttons & 1) === 0) return endDrag();
        const over = document.elementFromPoint(event.clientX, event.clientY);
        const cell = over && view.dom.contains(over) ? cellOf(view, over) : null;
        const range = selectedRange(view.state);
        if (range || (cell && cell.tablePos === anchor.tablePos && !same(cell, anchor))) {
          // In range mode: no text selected meanwhile.
          event.preventDefault();
          window.getSelection()?.removeAllRanges();
          if (!dragTable) {
            dragTable = (view.nodeDOM(anchor.tablePos) as HTMLElement | null) ?? null;
            dragTable?.classList.add("kn-grid-ranging");
          }
        }
        if (!cell || cell.tablePos !== anchor.tablePos) return;
        if (range ? same(range.focus, cell) : same(anchor, cell)) return;
        selectRange(view, { tablePos: anchor.tablePos, anchor: { r: anchor.r, c: anchor.c }, focus: { r: cell.r, c: cell.c } });
      };
      const onUp = () => endDrag();

      // Keys while there's a range: on the document, as the focus may be on
      // a cell's control rather than in the text. Not in a menu or a field.
      const onKey = (event: KeyboardEvent) => {
        const range = selectedRange(view.state);
        if (!range || event.defaultPrevented) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest(".kn-grid-menu") || (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
        if (target && target !== document.body && !view.dom.contains(target)) return;
        const mod = event.ctrlKey || event.metaKey;
        if (event.key === "Escape") {
          event.preventDefault();
          selectRange(view, null);
        } else if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c") {
          event.preventDefault();
          event.stopPropagation();
          void copyRange(view, range);
        } else if ((event.key === "Delete" || event.key === "Backspace") && view.editable) {
          event.preventDefault();
          event.stopPropagation();
          clearRange(view, range, options.newId);
        } else if (!mod && !["Shift", "Control", "Meta", "Alt"].includes(event.key)) {
          // Typing or moving: back to the text (Ctrl/⌘+V stays for the paste).
          selectRange(view, null);
        }
      };

      const onPaste = (event: ClipboardEvent) => {
        const target = event.target as HTMLElement | null;
        // A selected column's cells, unless a cell's control has the focus
        // (the paste is that cell's then).
        const inCell = !!target?.closest?.(".kn-grid-cell") && !target.closest(".kn-grid-col-button");
        const range = selectedRange(view.state) ?? (inCell ? null : columnRange(view.state));
        if (!range || !event.clipboardData || event.defaultPrevented) return;
        if (target && target !== document.body && !view.dom.contains(target)) return;
        if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== "checkbox")) return;
        event.preventDefault();
        event.stopPropagation();
        if (view.editable) options.paste(view, range, event.clipboardData);
      };

      document.addEventListener("mousedown", onDown, true);
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
      document.addEventListener("keydown", onKey, true);
      document.addEventListener("paste", onPaste, true);
      return {
        destroy: () => {
          endDrag();
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("mousemove", onMove, true);
          document.removeEventListener("mouseup", onUp, true);
          document.removeEventListener("keydown", onKey, true);
          document.removeEventListener("paste", onPaste, true);
        },
      };
    },
  });
}
