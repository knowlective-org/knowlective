import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { loadGridView, saveGridView } from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { beginSaving } from "@/lib/saving-status";
import { showAlert } from "../dialog";
import { showNotice } from "../notice";
import {
  type GridCondition,
  type GridConditions,
  type GridView,
  MAX_FILTER_TEXT,
  applicable,
  cleanCondition,
  columnAnchors,
  columnOf,
  conditionKind,
  gridViewOf,
  matchesGridRow,
  parseGridFilter,
  serializeGridFilter,
  viewConditions,
} from "./grid-filter";
import { type GridColumn, normalizeNumber, parseColumns } from "./grid-types";
import { GRID_WHOLE, columnCount, cellUser, cellValueText, findTable, pageIdHere } from "./grid-values";
import { pagePeople } from "./page-people";
import styles from "./child-blocks.module.css";

// The extended table's filters in the editor (what they are: grid-filter.ts).
// This plugin keeps each person's own filters for the page's tables, works
// out the rows hidden, and hides them with decorations: the document isn't
// touched. A row changed or added on this screen stays shown until the filter
// changes, even when it doesn't match any more: it would go away while it's
// being written. So does the row the caret is in.

export type GridFilterText = {
  filter: string;
  filterCount: string;
  personalView: string;
  screenView: string;
  defaultFilter: string;
  shownRows: string;
  makeDefaultFilter: string;
  madeDefaultFilter: string;
  resetView: string;
  noMatch: string;
  filterContains: string;
  filterMin: string;
  filterMax: string;
  filterFrom: string;
  filterTo: string;
  filterEmpty: string;
  filterChecked: string;
  filterUnchecked: string;
  filterClear: string;
  filterSaveFailed: string;
  filterHiddenInSelection: string;
  filterNoColumns: string;
  summaryColumn: string;
};

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

// --- The plugin's state --------------------------------------------------------

type TableState = {
  // The conditions that apply, by column, and whether they're one's own.
  conditions: GridConditions;
  own: boolean;
  // What they say, whatever the columns' order: rows kept shown are let go
  // when it changes.
  signature: string;
  // Body rows: how many there are, and the ids of them all (with a filter).
  total: number;
  rows: Set<string>;
  // The hidden rows' indexes and ids.
  hidden: Set<number>;
  hiddenIds: Set<string>;
};

type FilterState = {
  // Each table's own filter (by the table's id); none: everyone's applies.
  views: ReadonlyMap<string, GridView>;
  // Rows kept shown though they don't match (by the table's id).
  kept: ReadonlyMap<string, ReadonlySet<string>>;
  // The names of the people mentioned in cells.
  names: ReadonlyMap<string, string>;
  tables: ReadonlyMap<string, TableState>;
};

type Meta = { view?: { id: string; view: GridView | null }; names?: ReadonlyMap<string, string> };

const filterKey = new PluginKey<FilterState>("knowlective-grid-filter");

const cellIds = (table: PMNode): string[][] => {
  const rows: string[][] = [];
  table.forEach((row) => {
    const ids: string[] = [];
    row.forEach((cell) => ids.push(String(cell.attrs.id ?? "")));
    rows.push(ids);
  });
  return rows;
};

// A text column's cell as the filter reads it: its text, the people it
// mentions by name, and the titles and file names of its blocks.
function filterText(cell: PMNode, names: ReadonlyMap<string, string>): string {
  let out = "";
  cell.descendants((node) => {
    if (node.isText) out += node.text;
    else if (node.type.name === "mention") out += `@${names.get(String(node.attrs.userId)) ?? ""}`;
    else if (node.isBlock || node.type.name === "hardBreak") {
      out += "\n";
      for (const attr of ["name", "title", "caption"]) if (typeof node.attrs[attr] === "string") out += `${node.attrs[attr]}\n`;
    }
    return true;
  });
  return out;
}

const signatureOf = (conditions: GridConditions) =>
  conditions
    .filter(Boolean)
    .map((c) => JSON.stringify(c))
    .sort()
    .join("\n");

// The table's conditions: one's own, else everyone's.
function conditionsOf(table: PMNode, view: GridView | undefined, rules: (GridColumn | null)[]): GridConditions {
  return applicable(view ? viewConditions(view, cellIds(table), rules.length) : parseGridFilter(table.attrs.filter, rules.length), rules);
}

// The row (its id) of table `id` the caret is in.
function caretRow(state: EditorState, id: string): string | null {
  const { $head, empty } = state.selection;
  if (!empty) return null;
  for (let d = $head.depth; d > 0; d--) {
    if ($head.node(d).type.name === "gridRow" && $head.node(d - 1).attrs.id === id) return String($head.node(d).attrs.id ?? "");
  }
  return null;
}

// The state after `tr` (null: from the start).
function next(state: EditorState, old: FilterState, tr: Transaction | null): FilterState {
  const meta = tr?.getMeta(filterKey) as Meta | undefined;
  const views = new Map(old.views);
  const kept = new Map(old.kept);
  if (meta?.view) {
    if (meta.view.view) views.set(meta.view.id, meta.view.view);
    else views.delete(meta.view.id);
    kept.delete(meta.view.id);
  }
  const names = meta?.names ?? old.names;
  const local = !!tr?.docChanged && !tr.getMeta("y-sync$");
  const tables = new Map<string, TableState>();

  state.doc.descendants((table) => {
    if (table.type.name !== "gridTable") return !table.isTextblock;
    const id = String(table.attrs.id ?? "");
    if (tables.has(id)) return true;
    const rules = parseColumns(table.attrs.columns, columnCount(table));
    const view = views.get(id);
    const conditions = conditionsOf(table, view, rules);
    const signature = signatureOf(conditions);
    const before = old.tables.get(id);
    if (before?.signature !== signature) kept.delete(id);
    const rows = new Set<string>();
    const hidden = new Set<number>();
    const hiddenIds = new Set<string>();
    const first = table.attrs.headerRow === true ? 1 : 0;
    if (signature) {
      const same = before?.signature === signature && !meta?.view ? before : null;
      const caret = caretRow(state, id);
      const keep = new Set(kept.get(id));
      table.forEach((row, _offset, r) => {
        if (r < first) return;
        const rowId = String(row.attrs.id ?? "");
        rows.add(rowId);
        const matches = matchesGridRow(conditions, rules, (col) => {
          const cell = col < row.childCount ? row.child(col) : null;
          if (!cell) return { text: "", person: "" };
          if (rules[col]) return { text: cellValueText(cell), person: rules[col]?.type === "user" ? cellUser(cell) : null };
          return { text: filterText(cell, names), person: null };
        });
        if (matches || keep.has(rowId)) return;
        const isNew = !!same && !same.rows.has(rowId);
        const wasShown = !!same && same.rows.has(rowId) && !same.hiddenIds.has(rowId);
        // Changed or added here, the one being written, or one the caret was
        // moved into (with a key, from outside the table).
        const reached = rowId === caret && !!same && !!tr?.selectionSet && !tr.getMeta("y-sync$");
        if ((local && (isNew || wasShown)) || (wasShown && rowId === caret) || reached) {
          keep.add(rowId);
          return;
        }
        hidden.add(r);
        hiddenIds.add(rowId);
      });
      if (keep.size > 0) kept.set(id, keep);
    }
    tables.set(id, { conditions, own: !!view, signature, total: Math.max(0, table.childCount - first), rows, hidden, hiddenIds });
    return true;
  });
  return { views, kept, names, tables };
}

const START: FilterState = { views: new Map(), kept: new Map(), names: new Map(), tables: new Map() };

export function tableFilter(state: EditorState, tableId: string): TableState | undefined {
  return filterKey.getState(state)?.tables.get(tableId);
}

// Whether the table's row is hidden now (an index the table doesn't have isn't).
export function rowHidden(state: EditorState, table: PMNode, row: number): boolean {
  return !!tableFilter(state, String(table.attrs.id ?? ""))?.hidden.has(row);
}

function decorations(state: EditorState): DecorationSet | null {
  const tables = filterKey.getState(state)?.tables;
  if (!tables || ![...tables.values()].some((t) => t.signature || t.own)) return null;
  const decos: Decoration[] = [];
  state.doc.descendants((table, pos) => {
    if (table.type.name !== "gridTable") return !table.isTextblock;
    const filter = tables.get(String(table.attrs.id ?? ""));
    if (!filter || (!filter.signature && !filter.own)) return true;
    // The table's view draws its header and summary row from this plugin's
    // state: again when any of it changes.
    const spec = { knGridFilter: `${filter.own}|${filter.signature}|${filter.total}|${[...filter.hidden].join()}` };
    decos.push(Decoration.node(pos, pos + table.nodeSize, { "data-filtered": String(!!filter.signature) }, spec));
    let top = true;
    table.forEach((row, offset, r) => {
      const from = pos + 1 + offset;
      if (filter.hidden.has(r)) decos.push(Decoration.node(from, from + row.nodeSize, { class: "kn-grid-row-hidden" }));
      // The first row shown has the columns' buttons.
      else if (top && r > 0) decos.push(Decoration.node(from, from + row.nodeSize, { class: "kn-grid-row-top" }));
      if (!filter.hidden.has(r)) top = false;
    });
    return true;
  });
  return DecorationSet.create(state.doc, decos);
}

// A selection across rows of one table takes in the hidden ones between
// them: typing over it, deleting or restyling it would change rows nobody
// sees. (What's meant for the whole table is marked with GRID_WHOLE.)
function changesHiddenInSelection(tr: Transaction, state: EditorState): boolean {
  const { $from, $to, empty } = state.selection;
  if (empty) return false;
  const depth = $from.sharedDepth($to.pos);
  const table = $from.node(depth);
  if (table.type.name !== "gridTable") return false;
  const between: PMNode[] = [];
  for (let r = $from.index(depth) + 1; r < $to.index(depth); r++) if (rowHidden(state, table, r)) between.push(table.child(r));
  if (between.length === 0) return false;
  const after = findTable({ doc: tr.doc }, String(table.attrs.id ?? ""))?.node;
  if (!after) return false;
  const rows = new Map<string, PMNode>();
  after.forEach((row) => rows.set(String(row.attrs.id ?? ""), row));
  return between.some((row) => !rows.get(String(row.attrs.id ?? ""))?.eq(row));
}

const SAVE_DELAY_MS = 500;

export function gridFilterPlugin(text: () => GridFilterText): Plugin<FilterState> {
  return new Plugin<FilterState>({
    key: filterKey,
    state: {
      init: (_config, state) => next(state, START, null),
      apply: (tr, old, _before, state) => {
        if (tr.docChanged || tr.getMeta(filterKey)) return next(state, old, tr);
        // The caret moved: into a hidden row?
        if (!tr.selectionSet || ![...old.tables].some(([id, t]) => t.hidden.size > 0 && t.hiddenIds.has(caretRow(state, id) ?? ""))) return old;
        return next(state, old, tr);
      },
    },
    props: { decorations },
    filterTransaction(tr, state) {
      if (!tr.docChanged || tr.getMeta("y-sync$") || tr.getMeta(GRID_WHOLE)) return true;
      if (!changesHiddenInSelection(tr, state)) return true;
      showNotice(text().filterHiddenInSelection);
      return false;
    },
    view(view) {
      const store = new ViewStore(view, text);
      stores.set(view, store);
      store.look();
      return {
        update: () => store.look(),
        destroy: () => {
          store.destroy();
          stores.delete(view);
        },
      };
    },
  });
}

// --- One's own filters, kept on the account --------------------------------------

const stores = new WeakMap<EditorView, ViewStore>();

// The page open on this screen (not its history or other screens, where an
// older version of it shows): its tables' filters are loaded and saved.
const openPageId = () => /\/pages\/([^/]+)\/?$/.exec(window.location.pathname)?.[1] ?? null;

// Loads the page's tables' own filters as they come, and saves each a moment
// after it changes. Someone not logged in has theirs while the page is open.
class ViewStore {
  private pageId = openPageId();
  private asked = new Set<string>();
  // Those kept on the account, and those changed here before they came.
  private loaded = new Set<string>();
  private touched = new Set<string>();
  private pending = new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => void; done: () => void }>();
  private askedNames = false;
  private destroyed = false;

  constructor(
    private view: EditorView,
    private text: () => GridFilterText,
  ) {}

  look() {
    const state = filterKey.getState(this.view.state);
    if (!state) return;
    if (this.pageId) for (const id of state.tables.keys()) if (id && !this.asked.has(id)) this.load(this.pageId, id);
    // The names of the people mentioned, once a filter compares text.
    if (!this.askedNames && [...state.tables.values()].some((t) => t.conditions.some((c) => c?.kind === "text"))) {
      this.askedNames = true;
      const pageId = pageIdHere();
      if (!pageId) return;
      void pagePeople(pageId).then((people) => {
        if (people?.length) this.dispatch({ names: new Map(people.map((p) => [p.id, p.name])) });
      });
    }
  }

  private dispatch(meta: Meta) {
    if (this.destroyed || this.view.isDestroyed) return;
    this.view.dispatch(this.view.state.tr.setMeta(filterKey, meta).setMeta("addToHistory", false));
  }

  private load(pageId: string, id: string) {
    this.asked.add(id);
    loadGridView(pageId, id)
      .then((found) => {
        if (!found) return;
        this.loaded.add(id);
        if (this.touched.has(id)) this.save(id);
        else if (found.view) this.dispatch({ view: { id, view: found.view } });
      })
      .catch(() => {});
  }

  // Whether the table's own filter is kept on the account.
  keeps(id: string): boolean {
    return this.loaded.has(id);
  }

  set(id: string, view: GridView | null) {
    this.touched.add(id);
    this.dispatch({ view: { id, view } });
    this.save(id);
  }

  // Saves what the table's own filter is now (also after `set` as part of
  // another transaction).
  save(id: string) {
    this.touched.add(id);
    const pageId = this.pageId;
    if (!pageId || !this.loaded.has(id)) return;
    // The change it replaces won't be saved by itself: this one covers it.
    const replaced = this.pending.get(id);
    if (replaced) {
      clearTimeout(replaced.timer);
      replaced.done();
    }
    const view = filterKey.getState(this.view.state)?.views.get(id) ?? null;
    const done = beginSaving();
    const save = () => {
      this.pending.delete(id);
      saveGridView(pageId, id, view)
        .then((result) => {
          if (result.error) void showAlert(result.error);
        })
        .catch(() => void showAlert(this.text().filterSaveFailed))
        .finally(done);
    };
    this.pending.set(id, { timer: setTimeout(save, SAVE_DELAY_MS), save, done });
  }

  destroy() {
    this.destroyed = true;
    for (const { timer, save } of [...this.pending.values()]) {
      clearTimeout(timer);
      save();
    }
  }
}

// The conditions chosen here, as one's own filter: none when they're
// everyone's.
function setConditions(view: EditorView, tableId: string, conditions: GridConditions) {
  const table = findTable(view.state, tableId)?.node;
  if (!table) return;
  const shared = parseGridFilter(table.attrs.filter, columnCount(table));
  const same = serializeGridFilter(conditions) === serializeGridFilter(shared);
  stores.get(view)?.set(tableId, same ? null : gridViewOf(conditions, cellIds(table)));
}

// What's shown now made everyone's filter, and one's own let go (in one
// change of the document: undone at once).
function makeShared(view: EditorView, tableId: string, text: GridFilterText) {
  const found = findTable(view.state, tableId);
  const filter = tableFilter(view.state, tableId);
  if (!found || !filter || !view.editable) return;
  const value = serializeGridFilter(filter.conditions);
  const meta: Meta = { view: { id: tableId, view: null } };
  view.dispatch(view.state.tr.setNodeAttribute(found.pos, "filter", value).setMeta(filterKey, meta).setMeta(GRID_WHOLE, true));
  // Refused (a locked block around it, which says so): nothing changed.
  if (findTable(view.state, tableId)?.node.attrs.filter !== value) return;
  stores.get(view)?.save(tableId);
  showNotice(text.madeDefaultFilter);
}

// --- The table's header and the bar under it ---------------------------------------

// As the child page table's (child-filter.tsx: FilterMenu, FilterPanel and
// ViewBar), with its styles: keep the two alike.

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ui?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (ui) node.dataset.ui = ui;
  return node;
}

function toolButton(ui: string, label: string, run: () => void): HTMLButtonElement {
  const b = el("button", styles.toolButton, ui);
  b.type = "button";
  b.textContent = label;
  b.addEventListener("click", (event) => {
    event.preventDefault();
    run();
  });
  return b;
}

// A column in the panel: some of its cells say where it goes meanwhile.
type PanelColumn = { anchors: string[]; col: number; label: string };

export class GridFilterControls {
  // The button (and, under it, the panel), for the table's header.
  readonly menu = el("span", styles.popoverAnchor);
  // Under the header: whose filter it is, how many rows it shows, and what
  // can be done with it.
  readonly bar = el("div", styles.viewBar, "GridTable.viewStatus");
  // Under the table, when no row matches.
  readonly noMatch = el("p", styles.muted, "GridTable.noMatch");
  private button: HTMLButtonElement;
  private panel: HTMLElement | null = null;
  private closePanel: (() => void) | null = null;
  private opening = false;
  private barDrawnFor = "";

  constructor(
    private view: EditorView,
    private tableId: () => string,
    private text: GridFilterText,
  ) {
    this.button = toolButton("GridTable.filterMenu", text.filter, () => {
      if (this.closePanel) this.closePanel();
      else void this.open();
    });
    this.button.setAttribute("aria-expanded", "false");
    this.menu.append(this.button);
    this.bar.contentEditable = "false";
    this.bar.setAttribute("role", "status");
    this.noMatch.contentEditable = "false";
    this.noMatch.textContent = text.noMatch;
    this.draw();
  }

  contains(target: globalThis.Node): boolean {
    return this.menu.contains(target) || this.bar.contains(target) || this.noMatch.contains(target);
  }

  destroy() {
    this.closePanel?.();
  }

  draw() {
    const { text, view } = this;
    const id = this.tableId();
    const filter = tableFilter(view.state, id);
    const count = filter?.conditions.filter(Boolean).length ?? 0;
    const own = !!filter?.own;
    const label = count > 0 ? fill(text.filterCount, { n: count }) : text.filter;
    if (this.button.textContent !== label) this.button.textContent = label;

    const shown = filter ? filter.total - filter.hidden.size : 0;
    this.noMatch.hidden = !filter || count === 0 || shown > 0 || filter.total === 0;
    this.bar.hidden = !own && count === 0;
    const status = [
      own && (stores.get(view)?.keeps(id) ? text.personalView : text.screenView),
      !own && count > 0 && text.defaultFilter,
      count > 0 && fill(text.shownRows, { shown, total: filter?.total ?? 0 }),
    ]
      .filter(Boolean)
      .join(" · ");
    const drawFor = `${status}|${own}|${view.editable}`;
    if (drawFor === this.barDrawnFor) return;
    this.barDrawnFor = drawFor;
    const said = document.createElement("span");
    said.textContent = status;
    this.bar.replaceChildren(said);
    if (!own) return;
    if (view.editable) {
      this.bar.append(toolButton("GridTable.setDefaultFilterButton", text.makeDefaultFilter, () => makeShared(view, this.tableId(), text)));
    }
    this.bar.append(toolButton("GridTable.resetViewButton", text.resetView, () => stores.get(view)?.set(this.tableId(), null)));
  }

  // A row for each column that can be filtered (by what its type compares),
  // applied as it's changed.
  private async open() {
    const { view } = this;
    const table = findTable(view.state, this.tableId())?.node;
    if (!table || this.opening) return;
    const pageId = pageIdHere();
    const hasUsers = parseColumns(table.attrs.columns, columnCount(table)).some((c) => c?.type === "user");
    this.opening = true;
    const people = hasUsers && pageId ? ((await pagePeople(pageId)) ?? []) : [];
    this.opening = false;
    if (view.isDestroyed || !this.menu.isConnected) return;

    const popover = el("div", styles.popover);
    this.panel = el("div", styles.filterPanel, "GridTable.filterPanel");
    popover.append(this.panel);
    this.menu.append(popover);
    this.button.setAttribute("aria-expanded", "true");
    const place = () => {
      const rect = this.menu.getBoundingClientRect();
      popover.style.top = `${rect.bottom + 4}px`;
      // Right-aligned under the button, unless that would run off the left edge.
      popover.style.left = rect.right < 280 ? `${rect.left}px` : "";
      popover.style.right = rect.right < 280 ? "" : `${window.innerWidth - rect.right}px`;
    };
    const onDown = (event: MouseEvent) => {
      if (!this.menu.contains(event.target as globalThis.Node)) this.closePanel?.();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) this.closePanel?.();
    };
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    this.closePanel = () => {
      popover.remove();
      this.panel = null;
      this.closePanel = null;
      this.button.setAttribute("aria-expanded", "false");
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
    place();
    this.drawPanel(people.map((p) => ({ id: p.id, name: p.name })));
  }

  // Changes one column's condition, where the column is now.
  private set(column: PanelColumn, condition: GridCondition | null) {
    const id = this.tableId();
    const table = findTable(this.view.state, id)?.node;
    const filter = tableFilter(this.view.state, id);
    if (!table || !filter) return;
    const col = columnOf(column.anchors, cellIds(table));
    if (col < 0 || col >= filter.conditions.length) return;
    const conditions = [...filter.conditions];
    conditions[col] = cleanCondition(condition);
    setConditions(this.view, id, conditions);
  }

  private drawPanel(people: { id: string; name: string }[]) {
    const { view, text, panel } = this;
    const id = this.tableId();
    const table = findTable(view.state, id)?.node;
    const filter = tableFilter(view.state, id);
    if (!panel || !table || !filter) return this.closePanel?.();

    const clear = el("div", styles.row);
    clear.append(
      toolButton("GridTable.filterClearButton", text.filterClear, () => {
        setConditions(view, id, filter.conditions.map(() => null));
        this.drawPanel(people);
      }),
    );
    const drawClear = () => {
      clear.hidden = !tableFilter(view.state, id)?.conditions.some(Boolean);
      clear.style.display = clear.hidden ? "none" : "";
    };
    const set = (column: PanelColumn, condition: GridCondition | null) => {
      this.set(column, condition);
      drawClear();
    };

    const rules = parseColumns(table.attrs.columns, columnCount(table));
    const ids = cellIds(table);
    const rows = rules.flatMap((rule, col) => {
      const head = table.attrs.headerRow === true && col < table.child(0).childCount ? cellValueText(table.child(0).child(col)) : "";
      const column: PanelColumn = {
        anchors: columnAnchors(ids.map((row) => row[col] ?? "")),
        col,
        label: head.replace(/\s+/g, " ").trim() || fill(text.summaryColumn, { n: col + 1 }),
      };
      const controls = panelControls(rule, column.label, filter.conditions[col], people, text, (condition) => set(column, condition));
      if (!controls) return [];
      const row = el("div", styles.filterRow, "GridTable.filterRow");
      row.dataset.col = String(col);
      const label = el("span", styles.filterLabel);
      label.textContent = column.label;
      row.append(label, controls);
      return [row];
    });
    if (rows.length === 0) panel.textContent = text.filterNoColumns;
    else panel.replaceChildren(...rows, clear);
    drawClear();
  }
}

// The controls for one column's condition (null: none for it).
function panelControls(
  rule: GridColumn | null,
  label: string,
  now: GridCondition | null,
  people: { id: string; name: string }[],
  text: GridFilterText,
  set: (condition: GridCondition | null) => void,
): HTMLElement | null {
  const input = (ui: string, name: string, value: string, type = "text") => {
    const field = el("input", `${styles.input} kn-grid-filter-input`, ui);
    field.type = type;
    field.value = value;
    field.setAttribute("aria-label", name);
    return field;
  };
  // As it's typed (once composed).
  const onInput = (field: HTMLInputElement, run: () => void) => {
    field.addEventListener("input", (event) => {
      if (!(event as InputEvent).isComposing) run();
    });
    field.addEventListener("compositionend", run);
  };
  const range = (from: HTMLInputElement, to: HTMLInputElement) => {
    const box = el("span", styles.row);
    box.append(from, "〜", to);
    return box;
  };
  const choices = (list: { id: string; name: string }[], chosen: string[], apply: (ids: string[]) => void) => {
    const box = el("span", styles.filterChoices);
    const picked = new Set(chosen);
    for (const choice of list) {
      const option = el("label", styles.check);
      const check = el("input", "", "GridTable.filterChoiceCheckbox");
      check.type = "checkbox";
      check.dataset.id = choice.id;
      check.checked = picked.has(choice.id);
      check.addEventListener("change", () => {
        if (check.checked) picked.add(choice.id);
        else picked.delete(choice.id);
        apply([...picked]);
      });
      option.append(check, choice.name);
      box.append(option);
    }
    return box;
  };

  switch (conditionKind(rule)) {
    case null:
      return null;
    case "text": {
      const field = input("GridTable.filterTextInput", label, now?.kind === "text" ? now.q : "");
      field.maxLength = MAX_FILTER_TEXT;
      field.placeholder = text.filterContains;
      onInput(field, () => set({ kind: "text", q: field.value }));
      return field;
    }
    case "numbers": {
      const value = now?.kind === "numbers" ? now : { min: "", max: "" };
      const min = input("GridTable.filterMinInput", fill(text.filterMin, { name: label }), value.min);
      const max = input("GridTable.filterMaxInput", fill(text.filterMax, { name: label }), value.max);
      for (const field of [min, max]) {
        field.inputMode = "decimal";
        onInput(field, () => {
          if (normalizeNumber(field.value) === null) field.setAttribute("aria-invalid", "true");
          else field.removeAttribute("aria-invalid");
          set({ kind: "numbers", min: min.value, max: max.value });
        });
      }
      return range(min, max);
    }
    case "dates": {
      const value = now?.kind === "dates" ? now : { from: "", to: "" };
      const from = input("GridTable.filterFromInput", fill(text.filterFrom, { name: label }), value.from, "date");
      const to = input("GridTable.filterToInput", fill(text.filterTo, { name: label }), value.to, "date");
      for (const field of [from, to]) {
        field.max = "9999-12-31";
        field.addEventListener("input", () => set({ kind: "dates", from: from.value, to: to.value }));
      }
      return range(from, to);
    }
    case "options": {
      const options = rule?.type === "select" ? rule.options.map((o) => ({ id: o.name, name: o.name })) : [];
      return choices([...options, { id: "", name: text.filterEmpty }], now?.kind === "options" ? now.names : [], (names) =>
        set({ kind: "options", names }),
      );
    }
    case "checkbox": {
      const list = [
        { id: "on", name: text.filterChecked },
        { id: "off", name: text.filterUnchecked },
      ];
      // Both ticked, like neither, is every row.
      return choices(list, now?.kind === "checkbox" ? [now.checked ? "on" : "off"] : [], (picked) =>
        set(picked.length === 1 ? { kind: "checkbox", checked: picked[0] === "on" } : null),
      );
    }
    case "people":
      // No names (someone not logged in): nothing to choose from.
      if (people.length === 0) return null;
      return choices([...people, { id: "", name: text.filterEmpty }], now?.kind === "people" ? now.ids : [], (chosen) =>
        set({ kind: "people", ids: chosen }),
      );
  }
}
