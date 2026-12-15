"use client";

import { PageLink } from "./page-link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createReactBlockSpec } from "@blocknote/react";
import {
  addColumn,
  deleteColumn,
  loadChildTable,
  renameColumn,
  setCellValue,
  setCellValues,
  setColumnOptions,
} from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { EMPTY_VIEW } from "@/lib/table-view";

// lib/page-properties.ts's MAX_COLUMNS (that module is the server's).
const MAX_TABLE_COLUMNS = 30;
import { createChildPageInPlace } from "@/app/(app)/actions";
import { movePage } from "@/app/(app)/page-move-actions";
import { BorderInsert, rowLines } from "./border-insert";
import { useDisplayTitle } from "@/i18n/use-display-title";
import {
  BUILTIN_COLUMNS,
  OPTION_COLORS,
  PROPERTY_TYPES,
  type BuiltinColumn,
  type ChildTableData,
  type ChildTableRow,
  type PropertyColumn,
  type PropertyType,
  type SelectOption,
} from "@/lib/page-property-types";
import { BlockTitle } from "./block-title";
import { type ColumnView, DATE_MAX, FilterMenu, type Format, Popover, ViewBar, cellReader, useChildFilter } from "./child-filter";
import { inRange, rangeBounds, useCellRange } from "./cell-range";
import { clipboardTable } from "./grid-paste";
import { optionForText, planTablePaste } from "@/lib/child-table-paste";
import { copyTable } from "@/lib/clipboard-table";
import { showNotice } from "@/components/notice";
import { MaskProvider, MaskedCell, MaskedColumnToggle } from "./masked-cell";
import { useChildrenData, usePageEditor } from "./page-context";
import styles from "./child-blocks.module.css";
import { showAlert, showConfirm } from "@/components/dialog";
import { BLOCK_CONFIGS } from "./block-configs";
import { beginSaving } from "@/lib/saving-status";
import { useFontScale } from "@/lib/use-font-scale";
import { LinkedSource, LinkedUnsetNote, useLinkedPlaceholder, useLinkedView } from "./linked-view";
import { SummaryRow } from "./child-table-summary-row";
import { parseChildSummary, serializeChildSummary } from "@/lib/child-table-summary";

// Child page table: one row per child page. Columns (and their values) live
// in the database, shared by every table on the same page; this block only
// stores how it's shown: its title, column order, hidden columns, sort and
// filter.
// On top of that, everyone can filter and sort for themselves; that view is
// saved to their account (child-filter.tsx), not to the block; an editor can
// then make it the block's, for everyone.
//
// Laid out with divs (CSS display: table), not <table>: BlockNote's table
// extension treats any <td>/<th> under the mouse as part of a BlockNote
// table block and throws on ours.

export type Sort = { key: string; dir: "asc" | "desc" } | null;

export const childTableBlock = createReactBlockSpec(
  BLOCK_CONFIGS.childTable,
  {
    render: ({ block, editor }) => (
      <ChildTable
        blockId={block.id}
        title={block.props.title}
        order={parseKeys(block.props.order)}
        hidden={parseKeys(block.props.hidden)}
        sort={parseSort(block.props.sort)}
        filter={block.props.filter}
        source={block.props.source}
        summary={block.props.summary}
        editable={editor.isEditable}
        onChange={(props) => editor.updateBlock(block, { props })}
        onFilter={(filter) => {
          editor.updateBlock(block, { props: { filter } });
          return (editor.getBlock(block.id)?.props as { filter?: string } | undefined)?.filter === filter;
        }}
      />
    ),
  },
);

function parseKeys(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function parseSort(raw: string): Sort {
  const [key, dir] = raw.split(":");
  return key && (dir === "asc" || dir === "desc") ? { key, dir } : null;
}

// Runs a Server Action and shows its error (or a failure to reach it).
function useRun() {
  const failed = useTranslations("editor.save")("failed");
  return async (action: Promise<{ error?: string }>) => {
    const result = await action.catch(() => ({ error: failed }));
    if (result.error) await showAlert(result.error);
    return !result.error;
  };
}

// Saved order first (known keys only), then any other available keys.
function resolveOrder(saved: string[], available: string[]): string[] {
  const known = new Set(available);
  const ordered = saved.filter((k, i) => known.has(k) && saved.indexOf(k) === i);
  return [...ordered, ...available.filter((k) => !ordered.includes(k))];
}

function ChildTable({
  blockId,
  title,
  order,
  hidden,
  sort: savedSort,
  filter: savedFilter,
  source,
  summary,
  editable,
  onChange,
  onFilter,
}: {
  blockId: string;
  title: string;
  order: string[];
  hidden: string[];
  sort: Sort;
  filter: string;
  source: string;
  summary: string;
  editable: boolean;
  onChange: (props: { title?: string; order?: string; hidden?: string; sort?: string; source?: string; summary?: string }) => void;
  onFilter: (filter: string) => boolean;
}) {
  const router = useRouter();
  const { pageId } = usePageEditor();
  // A linked view (lib/linked-views.ts) shows another page's child pages and
  // leaves its columns alone.
  const { linked, sourceId } = useLinkedView(source);
  const parentId = sourceId || pageId;
  const { data, reload } = useChildrenData(loadChildTable, sourceId);
  const linkedPlaceholder = useLinkedPlaceholder("childTable", data?.page);
  const [menu, setMenu] = useState<string | null>(null);
  // Column being dragged by its grip, and where it would land (index into
  // the visible columns, 0 = right after the title).
  const [drag, setDrag] = useState<{ key: string; dropIndex: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const t = useTranslations("editor");
  const placeholder = linked ? linkedPlaceholder : t("childTable.placeholder");
  const run = useRun();
  const formatter = useFormatter();
  const locale = useLocale();
  const displayTitle = useDisplayTitle();
  const format = useMemo<Format>(
    () => ({
      dateTime: (iso) => formatter.dateTime(new Date(iso), { dateStyle: "short", timeStyle: "short" }),
      displayTitle,
      collator: new Intl.Collator(locale),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- displayTitle and formatter follow the locale
    [locale],
  );

  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const allColumns = useMemo<ColumnView[]>(() => {
    const custom = (data?.columns ?? []).map((c) => ({ key: c.id, label: c.name, custom: c }));
    const builtin = BUILTIN_COLUMNS.map((k) => ({ key: k, label: t(`childTable.builtin.${k}`), custom: null }));
    const byKey = new Map([...custom, ...builtin].map((c) => [c.key, c]));
    return resolveOrder(order, [...byKey.keys()]).map((k) => byKey.get(k)!);
  }, [data, order, t]);
  const visible = allColumns.filter((c) => !hiddenSet.has(c.key));
  // Any column but masked ones can be filtered; offered are those shown, and
  // those with a condition (a hidden column's applies too).
  const filterable = useMemo<ColumnView[]>(
    () => [{ key: "title", label: t("childTable.title"), custom: null }, ...allColumns.filter((c) => c.custom?.type !== "MASKED")],
    [allColumns, t],
  );
  // The viewer's own filters and sort, over the table's. Sorting by a header
  // is always their own; an editor can then make it the table's sort.
  const filter = useChildFilter({ pageId, blockId, shared: savedFilter, onShared: onFilter, columns: filterable, data, format });
  const { view, setView, filterRows } = filter;
  const sort = view.sort === null ? savedSort : parseSort(view.sort);
  const setSort = (next: Sort) => setView({ ...view, sort: next ? `${next.key}:${next.dir}` : "" });
  // A masked column's values, to check a passphrase against (masked-cell.tsx).
  const maskValues = useCallback((columnId: string) => (data?.rows ?? []).map((r) => r.values[columnId] ?? ""), [data]);

  const sorted = useMemo(() => (data ? sortRows(data, sort, format) : []), [data, sort, format]);
  const rows = useMemo(() => filterRows(sorted), [filterRows, sorted]);
  // The summary row's specs (null: none), worked out from the rows shown.
  const summarySpecs = useMemo(() => parseChildSummary(summary), [summary]);
  const rowText = useCallback(
    (row: ChildTableRow, key: string): string =>
      !data ? "" : (BUILTIN_COLUMNS as readonly string[]).includes(key) ? builtinText(row, key as BuiltinColumn, data, format) : cellReader(row, data, format).text(key),
    [data, format],
  );

  // Cells selected like a spreadsheet (cell-range.ts), copied as a table of
  // what they show: an option's or a person's name, a date as YYYY-MM-DD, a
  // masked value only while its column is shown (read from the screen: its
  // text is only opened there).
  const [tableEl, setTableEl] = useState<HTMLDivElement | null>(null);
  // The "+" on the borders (border-insert.ts): a new page's title field at
  // that row (`newAt`, among the rows shown), or the add-column form for a
  // column at that place (`columnAt`, among the visible columns after the
  // title). What it offers depends on this render: read through a ref.
  const [newAt, setNewAt] = useState<number | null>(null);
  const [columnAt, setColumnAt] = useState<number | null>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const borders = useRef({ rows: false, columns: false });
  // A page added at a row is moved there among its siblings, which is only
  // where it shows while the rows are in that order (not sorted).
  const offerRows = !!data && editable && data.canEditColumns && sort === null && !drag;
  const offerColumns = !!data && editable && data.canEditColumns && !linked && data.columns.length < MAX_TABLE_COLUMNS && !drag;
  useLayoutEffect(() => {
    borders.current = { rows: offerRows, columns: offerColumns };
  }, [offerRows, offerColumns]);
  const editorT = useTranslations("editor.childTable");
  useEffect(() => {
    const host = blockRef.current;
    if (!host || !tableEl || !editable) return;
    const insert = new BorderInsert({
      host,
      area: () => tableEl,
      clip: () => tableEl.parentElement,
      rows: () =>
        borders.current.rows ? rowLines([...tableEl.querySelectorAll<HTMLElement>(':scope > [data-ui="ChildTableBlock.row"]')], (_, i) => i) : [],
      columns: () => {
        if (!borders.current.columns) return [];
        const header = tableEl.querySelector<HTMLElement>(':scope > [role="row"]');
        return [...(header?.children ?? [])].map((cell, i) => ({ at: i, pos: cell.getBoundingClientRect().right }));
      },
      labels: { row: editorT("addPageHere"), column: editorT("addColumnHere") },
      uiName: "ChildTableBlock",
      onInsert: (target) => {
        if (target.kind === "row") {
          setColumnAt(null);
          setMenu(null);
          setNewAt(target.at);
        } else {
          setNewAt(null);
          setColumnAt(target.at);
          setMenu("add");
        }
      },
    });
    return () => insert.destroy();
  }, [tableEl, editable, editorT]);
  const cellText = (rowIndex: number, col: number): string => {
    const row = rows[rowIndex];
    if (!row || !data) return "";
    if (col === 0) return displayTitle(row.title);
    const column = visible[col - 1];
    if (!column) return "";
    if (!column.custom) return builtinText(row, column.key as BuiltinColumn, data, format);
    if (column.custom.type === "MASKED") {
      const open = tableEl?.querySelector(`[data-r="${rowIndex}"][data-c="${col}"] [data-ui="MaskedCell"]`);
      const field = open?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      return field ? field.value : (open?.querySelector(`.${styles.text}`)?.textContent ?? "");
    }
    return cellReader(row, data, format).text(column.custom.id);
  };
  const { range: cellRange } = useCellRange(tableEl, (range) => {
    const b = rangeBounds(range);
    const out: string[][] = [];
    for (let r = b.top; r <= b.bottom; r++) {
      const line: string[] = [];
      for (let c = b.left; c <= b.right; c++) line.push(cellText(r, c));
      out.push(line);
    }
    void copyTable(out).then(() => showNotice(t("childTable.copied", { count: out.length * (out[0]?.length ?? 0) })));
  });

  // A paste into the table (lib/child-table-paste.ts): a table of cells (a
  // spreadsheet's, or tab-separated text) fills the cells from the one
  // pasted into (the selected cells' top left) rightward and downward; one
  // value fills every selected cell. Each cell gets its value only where it's
  // one of its column's. Text pasted into a text field, alone, is the
  // field's. A listener on the table, before the cells' own (SelectCell) and
  // ProseMirror (which would paste into the page).
  const pasteRef = useRef<(event: ClipboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    pasteRef.current = (event) => {
      if (!editable || !data || !tableEl || !event.clipboardData) return;
      const target = event.target as HTMLElement;
      const b = cellRange ? rangeBounds(cellRange) : null;
      const cell = target.closest<HTMLElement>("[data-r][data-c]");
      const at = b ? { r: b.top, c: b.left } : cell && tableEl.contains(cell) ? { r: Number(cell.dataset.r), c: Number(cell.dataset.c) } : null;
      if (!at) return;
      const fill = b ? { rows: b.bottom - b.top + 1, columns: b.right - b.left + 1 } : undefined;
      const many = !!fill && fill.rows * fill.columns > 1;
      let pasted = clipboardTable(event.clipboardData);
      const field = target.tagName === "TEXTAREA" || (target instanceof HTMLInputElement && target.type === "text");
      if (!many && field && (!pasted || (pasted.length === 1 && pasted[0].length === 1))) return;
      if (!pasted) {
        const text = event.clipboardData.getData("text/plain");
        if (!text.trim() && !many) return;
        pasted = [[text]];
      }
      event.preventDefault();
      event.stopPropagation();
      if (field) target.blur();
      const columns = [null, ...visible.map((c) => c.custom)];
      const plan = planTablePaste({ pasted, at, fill, rows, columns, people: data.assignees });
      const single = !many && pasted.length === 1 && pasted[0].length === 1;
      if (single && plan.skipped === 1) {
        const text = pasted[0][0].trim();
        const shown = (text.length > 40 ? `${text.slice(0, 40)}…` : text).replace(/\s+/g, " ");
        const column = columns[at.c];
        showNotice(t(column?.type === "SELECT" ? "childTable.pasteNotOption" : "childTable.pasteNotValue", { text: shown }));
      } else if (plan.skipped > 0 || plan.cut) {
        showNotice(
          [plan.skipped > 0 && t("childTable.pasteSkipped", { count: plan.skipped }), plan.cut && t("childTable.pasteCut")]
            .filter(Boolean)
            .join(" "),
        );
      }
      if (plan.changes.length === 0) return;
      filter.keep(...plan.changes.map((c) => c.pageId));
      const done = beginSaving();
      void run(
        setCellValues(plan.changes).then((result) => {
          if (result.failed) showNotice(t("childTable.pasteSkipped", { count: result.failed }));
          return result;
        }),
      )
        .then(() => reload())
        .finally(done);
    };
  });
  useEffect(() => {
    if (!tableEl) return;
    const onPaste = (event: ClipboardEvent) => pasteRef.current(event);
    tableEl.addEventListener("paste", onPaste, true);
    return () => tableEl.removeEventListener("paste", onPaste, true);
  }, [tableEl]);

  const linkedSource = linked && (
    <LinkedSource
      blockId={blockId}
      source={source}
      page={data?.page}
      editable={editable}
      onChoose={(next) => onChange({ source: next })}
    />
  );
  if (sourceId === "") {
    return (
      <Frame title={title} placeholder={placeholder} header={linkedSource}>
        <LinkedUnsetNote />
      </Frame>
    );
  }
  if (data === undefined) {
    return (
      <Frame title={title} placeholder={placeholder} header={linkedSource}>
        <p className={styles.muted}>{t("loading")}</p>
      </Frame>
    );
  }
  if (data === null) {
    return (
      <Frame title={title} placeholder={placeholder} header={linkedSource}>
        <p className={styles.muted} data-ui="ChildTableBlock.status">
          {linked ? t("linkedView.cannotShow") : t("childTable.cannotShow")}
        </p>
      </Frame>
    );
  }

  const toggleHidden = (key: string) => {
    const next = new Set(hiddenSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange({ hidden: JSON.stringify([...next]) });
  };
  const after = async (action: Promise<{ error?: string }>) => {
    const ok = await run(action);
    if (ok) void reload();
    return ok;
  };
  // EDIT on the page whose child pages these are: may add child pages, and
  // columns unless this is a linked view (they're changed on that page).
  const canCreate = editable && data.canEditColumns;
  const canEditColumns = data.canEditColumns && !linked;
  const createPage = async (pageTitle: string, at: number | null) => {
    const result = await createChildPageInPlace(parentId, pageTitle).catch(() => ({
      error: t("childTable.createFailed"),
    }));
    if ("error" in result) {
      void showAlert(result.error, { title: t("childTable.cannotCreate") });
      return false;
    }
    filter.keep(result.id);
    if (at !== null) {
      // Before the row shown there; after the last one shown, before the
      // sibling that follows it (the rows shown may be filtered).
      const before = rows[at]?.id ?? (at > 0 ? sorted[sorted.findIndex((r) => r.id === rows[at - 1]?.id) + 1]?.id : rows[0]?.id) ?? null;
      const moved = await movePage(result.id, parentId, before).catch(() => ({ error: t("childTable.movePageFailed") }));
      if (moved.error) void showAlert(t("childTable.movePageFailed"));
    }
    void reload();
    // The sidebar lists the new page too.
    router.refresh();
    return true;
  };
  // Where a column added at `columnAt` goes in the saved order: after the
  // visible column before it (or before the first visible one).
  const placeColumn = (id: string, at: number) => {
    const keys = allColumns.map((c) => c.key).filter((k) => k !== id);
    const anchor = at > 0 ? visible[at - 1]?.key : visible[0]?.key;
    const index = anchor ? keys.indexOf(anchor) : -1;
    if (index < 0) return;
    keys.splice(at > 0 ? index + 1 : index, 0, id);
    onChange({ order: JSON.stringify(keys) });
  };

  // Moves a visible column to `toIndex` among the visible ones; hidden
  // columns keep their place in the saved order.
  const moveTo = (key: string, toIndex: number) => {
    const keys = visible.map((c) => c.key);
    const from = keys.indexOf(key);
    if (from < 0) return;
    keys.splice(from, 1);
    keys.splice(toIndex > from ? toIndex - 1 : toIndex, 0, key);
    const queue = [...keys];
    const full = allColumns.map((c) => (hiddenSet.has(c.key) ? c.key : queue.shift()!));
    onChange({ order: JSON.stringify(full) });
  };
  // Insertion index for the pointer's x: before the first visible column
  // whose middle is right of it.
  const dropIndexAt = (clientX: number) => {
    const cells = [...(headerRef.current?.querySelectorAll<HTMLElement>("[data-col-key]") ?? [])];
    const index = cells.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return clientX < r.left + r.width / 2;
    });
    return index < 0 ? cells.length : index;
  };
  const gripHandlers = (key: string) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ key, dropIndex: visible.findIndex((c) => c.key === key) });
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (drag?.key === key) setDrag({ key, dropIndex: dropIndexAt(e.clientX) });
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      if (drag?.key !== key) return;
      const to = dropIndexAt(e.clientX);
      const from = visible.findIndex((c) => c.key === key);
      setDrag(null);
      if (to !== from && to !== from + 1) moveTo(key, to);
    },
    onPointerCancel: () => setDrag(null),
  });

  return (
    <MaskProvider values={maskValues}>
      <div className={styles.block} contentEditable={false} data-ui="ChildTableBlock" ref={blockRef}>
        <div className={styles.header}>
          <BlockTitle
            value={title}
            placeholder={placeholder}
            editable={editable}
            onSave={(next) => onChange({ title: next })}
            uiName="ChildTableBlock"
          />
          {linkedSource}
          <FilterMenu
            uiName="ChildTableBlock"
            filter={filter}
            columns={filterable.filter((c) => !hiddenSet.has(c.key) || filter.filters[c.key])}
            data={data}
          />
          {editable && (
            <Popover
              open={menu === "columns"}
              onOpenChange={(o) => setMenu(o ? "columns" : null)}
              trigger={t("childTable.columns")}
              dataUi="ChildTableBlock.columnsMenu"
            >
              {allColumns.map(({ key, label }) => (
                <label key={key} className={styles.check}>
                  <input type="checkbox" checked={!hiddenSet.has(key)} onChange={() => toggleHidden(key)} />
                  {label}
                </label>
              ))}
              <hr className={styles.menuSeparator} />
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={summarySpecs !== null}
                  onChange={() => onChange({ summary: summarySpecs ? "" : serializeChildSummary({}) })}
                  data-ui="ChildTableBlock.summaryRowCheckbox"
                />
                {t("gridTable.summaryRow")}
              </label>
            </Popover>
          )}
          {editable && canEditColumns && (
            <Popover
              open={menu === "add"}
              onOpenChange={(o) => {
                setMenu(o ? "add" : null);
                if (!o) setColumnAt(null);
              }}
              trigger={t("childTable.addColumn")}
              dataUi="ChildTableBlock.addColumn"
            >
              <AddColumnForm
                onSubmit={async (name, type) => {
                  const result = await addColumn(parentId, name, type).catch(() => ({ error: t("save.failed") }) as { error?: string; id?: string });
                  if (result.error) {
                    await showAlert(result.error);
                    return;
                  }
                  if (result.id && columnAt !== null) placeColumn(result.id, columnAt);
                  setMenu(null);
                  setColumnAt(null);
                  void reload();
                }}
              />
            </Popover>
          )}
        </div>

        <ViewBar
          uiName="ChildTableBlock"
          filter={filter}
          shown={rows.length}
          total={data.rows.length}
          editable={editable}
          sorted={view.sort !== null}
          onReset={() => setView(EMPTY_VIEW)}
        >
          {editable && view.sort !== null && view.sort !== (savedSort ? `${savedSort.key}:${savedSort.dir}` : "") && (
            <button
              type="button"
              className={styles.toolButton}
              data-ui="ChildTableBlock.setDefaultSortButton"
              onClick={() => {
                onChange({ sort: view.sort ?? "" });
                setView({ ...view, sort: null });
              }}
            >
              {t("childTable.makeDefaultSort")}
            </button>
          )}
        </ViewBar>

        {filter.count > 0 && rows.length === 0 && data.rows.length > 0 ? (
          <p className={styles.muted} data-ui="ChildTableBlock.noMatch">
            {t("childTable.noMatch")}
          </p>
        ) : rows.length === 0 && !canCreate ? (
          <p className={styles.muted}>{t("childPages.none")}</p>
        ) : (
          <div className={styles.tableScroll}>
            <div
              className={drag ? styles.tableDragging : styles.table}
              role="table"
              ref={setTableEl}
              // Takes the keys while cells are selected (Ctrl/⌘+C, Esc).
              tabIndex={-1}
              data-ui="ChildTableBlock.table"
              data-cell-range={cellRange ? "" : undefined}
            >
              <div className={styles.tr} role="row" ref={headerRef}>
                <HeaderCell label={t("childTable.title")} sortKey="title" sort={sort} onSort={setSort} />
                {visible.map((c, i) => (
                  <HeaderCell
                    key={c.key}
                    colKey={c.key}
                    label={c.label}
                    sortKey={c.key}
                    sort={sort}
                    onSort={setSort}
                    grip={editable ? gripHandlers(c.key) : undefined}
                    dragging={drag?.key === c.key}
                    dropBefore={drag !== null && drag.dropIndex === i}
                    dropAfter={drag !== null && drag.dropIndex === visible.length && i === visible.length - 1}
                    menuOpen={menu === `col:${c.key}`}
                    onMenuOpenChange={editable ? (o) => setMenu(o ? `col:${c.key}` : null) : undefined}
                    addon={c.custom?.type === "MASKED" ? <MaskedColumnToggle columnId={c.custom.id} /> : undefined}
                  >
                    <ColumnMenu
                      column={c.custom}
                      label={c.label}
                      canEditColumn={canEditColumns}
                      first={i === 0}
                      last={i === visible.length - 1}
                      onRename={(name) => c.custom && after(renameColumn(c.custom.id, name))}
                      onOptions={async (options) => !!c.custom && after(setColumnOptions(c.custom.id, options))}
                      onMove={(dir) => moveTo(c.key, dir < 0 ? i - 1 : i + 2)}
                      onHide={() => {
                        setMenu(null);
                        toggleHidden(c.key);
                      }}
                      onDelete={() => {
                        const custom = c.custom;
                        if (!custom) return;
                        void showConfirm(t("childTable.deleteColumn", { name: c.label }), {
                          title: t("childTable.deleteColumnTitle"),
                          confirmLabel: t("childTable.remove"),
                          danger: true,
                        }).then((ok) => {
                          if (!ok) return;
                          setMenu(null);
                          void after(deleteColumn(custom.id));
                        });
                      }}
                    />
                  </HeaderCell>
                ))}
              </div>
              {rows.map((row, r) => (
                <Fragment key={row.id}>
                {newAt === r && (
                  <InsertPageRow columns={visible.length} onCreate={(pageTitle) => createPage(pageTitle, r)} onClose={() => setNewAt(null)} />
                )}
                <div className={styles.tr} role="row" data-ui="ChildTableBlock.row" data-id={row.id}>
                  <div
                    className={styles.titleCell}
                    role="cell"
                    data-r={r}
                    data-c={0}
                    data-selected={inRange(cellRange, r, 0) || undefined}
                    data-ui="ChildTableBlock.cell"
                  >
                    <PageLink href={`/pages/${row.id}`} className={styles.pageLink} data-ui="ChildTableBlock.pageLink" data-id={row.id}>
                      <span aria-hidden>{row.icon ?? "📄"}</span>
                      <span>{displayTitle(row.title)}</span>
                    </PageLink>
                  </div>
                  {visible.map((c, i) => (
                    <div
                      key={c.key}
                      role="cell"
                      className={c.custom ? styles.cell : styles.metaCell}
                      data-dragging={drag?.key === c.key || undefined}
                      data-r={r}
                      data-c={i + 1}
                      data-selected={inRange(cellRange, r, i + 1) || undefined}
                      data-ui="ChildTableBlock.cell"
                    >
                      {c.custom ? (
                        <Cell
                          column={c.custom}
                          value={row.values[c.custom.id] ?? ""}
                          editable={editable && row.canEdit}
                          data={data}
                          onSave={(value) => {
                            filter.keep(row.id);
                            return after(setCellValue(row.id, c.custom!.id, value));
                          }}
                        />
                      ) : (
                        builtinText(row, c.key as BuiltinColumn, data, format)
                      )}
                    </div>
                  ))}
                </div>
                </Fragment>
              ))}
              {newAt !== null && newAt >= rows.length && (
                <InsertPageRow columns={visible.length} onCreate={(pageTitle) => createPage(pageTitle, rows.length)} onClose={() => setNewAt(null)} />
              )}
              {summarySpecs && (
                <SummaryRow
                  columns={[{ key: "title", label: t("childTable.title"), custom: null }, ...visible]}
                  rangeColumns={filterable}
                  specs={summarySpecs}
                  rows={rows}
                  text={rowText}
                  editable={editable}
                  onChange={(next) => onChange({ summary: serializeChildSummary(next) })}
                />
              )}
            </div>
            {canCreate && (
              <div className={styles.newRow}>
                <NewPageRow onCreate={(pageTitle) => createPage(pageTitle, null)} />
              </div>
            )}
          </div>
        )}
      </div>
    </MaskProvider>
  );
}

function Frame({ title, placeholder, header, children }: { title: string; placeholder: string; header: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.block} contentEditable={false} data-ui="ChildTableBlock">
      <div className={styles.header}>
        <BlockTitle value={title} placeholder={placeholder} editable={false} onSave={() => {}} uiName="ChildTableBlock" />
        {header}
      </div>
      {children}
    </div>
  );
}

function builtinText(row: ChildTableRow, key: BuiltinColumn, data: ChildTableData, format: Format): string {
  switch (key) {
    case "createdAt":
      return format.dateTime(row.createdAt);
    case "updatedAt":
      return format.dateTime(row.updatedAt);
    case "createdBy":
      return data.userNames[row.createdById] ?? "";
    case "updatedBy":
      return row.updatedById ? (data.userNames[row.updatedById] ?? "") : "";
  }
}

// Sort key of one cell; empty cells always go last.
function sortValue(row: ChildTableRow, key: string, data: ChildTableData, format: Format): string | number | null {
  if (key === "title") return format.displayTitle(row.title);
  if (key === "createdAt" || key === "updatedAt") return Date.parse(row[key]);
  if (key === "createdBy" || key === "updatedBy") return builtinText(row, key, data, format) || null;
  const column = data.columns.find((c) => c.id === key);
  const value = row.values[key];
  if (!column || !value || column.type === "MASKED") return null;
  if (column.type === "USER") return data.userNames[value] ?? null;
  if (column.type === "SELECT") {
    const index = column.options.findIndex((o) => o.id === value);
    return index < 0 ? null : index;
  }
  if (column.type === "AUTO_NUMBER") return Number(value);
  return value;
}

export function sortRows(data: ChildTableData, sort: Sort, format: Format): ChildTableRow[] {
  if (!sort) return data.rows;
  const { collator } = format;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...data.rows].sort((a, b) => {
    const x = sortValue(a, sort.key, data, format);
    const y = sortValue(b, sort.key, data, format);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
    return cmp * sign;
  });
}

function HeaderCell({
  colKey,
  label,
  sortKey,
  sort,
  onSort,
  grip,
  dragging,
  dropBefore,
  dropAfter,
  menuOpen,
  onMenuOpenChange,
  addon,
  children,
}: {
  // Set on movable columns (the title column has none); used to find drop positions.
  colKey?: string;
  label: string;
  sortKey: string;
  sort: Sort;
  onSort: (sort: Sort) => void;
  // Pointer handlers for the drag grip; absent when not editable.
  grip?: Partial<Record<"onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel", (e: ReactPointerEvent<HTMLElement>) => void>>;
  dragging?: boolean;
  dropBefore?: boolean;
  dropAfter?: boolean;
  menuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  // After the label (a masked column's Show / Hide).
  addon?: ReactNode;
  children?: ReactNode;
}) {
  const active = sort?.key === sortKey ? sort.dir : null;
  const t = useTranslations("editor.childTable");
  // Click cycles: ascending → descending → creation order.
  const next: Sort = active === null ? { key: sortKey, dir: "asc" } : active === "asc" ? { key: sortKey, dir: "desc" } : null;
  return (
    <div
      role="columnheader"
      className={styles.headCell}
      data-col-key={colKey}
      data-dragging={dragging || undefined}
      data-drop={dropBefore ? "before" : dropAfter ? "after" : undefined}
    >
      <div className={styles.th}>
        {grip && (
          <span
            className={styles.grip}
            title={t("dragColumn")}
            aria-hidden
            data-ui="ChildTableBlock.columnGrip"
            data-key={colKey}
            {...grip}
          >
            ⋮⋮
          </span>
        )}
        <button type="button" className={styles.thButton} onClick={() => onSort(next)} title={t("sort")}>
          {label}
          {active && <span aria-hidden>{active === "asc" ? " ↑" : " ↓"}</span>}
        </button>
        {addon}
        {onMenuOpenChange && (
          <Popover open={!!menuOpen} onOpenChange={onMenuOpenChange} trigger="⋯" label={t("columnSettings")} dataUi="ChildTableBlock.columnMenu">
            {children}
          </Popover>
        )}
      </div>
    </div>
  );
}

// A button that opens a small panel below it; closes on outside click / Esc.
// The panel is position: fixed so the table's scroll container can't clip it.
function AddColumnForm({ onSubmit }: { onSubmit: (name: string, type: PropertyType) => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<PropertyType>("TEXT");
  const t = useTranslations("editor.childTable");
  return (
    <form
      className={styles.form}
      data-ui="AddColumnForm"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(name, type);
      }}
    >
      <input
        className={styles.input}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("columnNamePlaceholder")}
        data-ui="AddColumnForm.nameInput"
        maxLength={50}
        autoFocus
        required
      />
      <select
        className={styles.input}
        value={type}
        onChange={(e) => setType(e.target.value as PropertyType)}
        data-ui="AddColumnForm.typeSelect"
      >
        {PROPERTY_TYPES.map((p) => (
          <option key={p} value={p}>
            {t(`types.${p}`)}
          </option>
        ))}
      </select>
      <button type="submit" className={styles.primaryButton} data-ui="AddColumnForm.submitButton">
        {t("add")}
      </button>
    </form>
  );
}

function ColumnMenu({
  column,
  label,
  canEditColumn,
  first,
  last,
  onRename,
  onOptions,
  onMove,
  onHide,
  onDelete,
}: {
  // Null for built-in columns (created at, etc.): only moving and hiding apply.
  column: PropertyColumn | null;
  label: string;
  // EDIT on the page: may rename / delete the column itself.
  canEditColumn: boolean;
  first: boolean;
  last: boolean;
  onRename: (name: string) => void;
  onOptions: (options: SelectOption[]) => Promise<boolean>;
  onMove: (dir: -1 | 1) => void;
  onHide: () => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(label);
  const t = useTranslations("editor.childTable");
  return (
    <div className={styles.form}>
      <div className={styles.muted}>{t("type", { type: column ? t(`types.${column.type}`) : t("automatic") })}</div>
      {column && canEditColumn && (
        <form
          className={styles.row}
          onSubmit={(e) => {
            e.preventDefault();
            onRename(name);
          }}
        >
          <input className={styles.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required />
          <button type="submit" className={styles.toolButton}>
            {t("rename")}
          </button>
        </form>
      )}
      {column?.type === "SELECT" && canEditColumn && <OptionsEditor options={column.options} onSave={onOptions} />}
      <div className={styles.row}>
        <button type="button" className={styles.toolButton} disabled={first} onClick={() => onMove(-1)}>
          {t("left")}
        </button>
        <button type="button" className={styles.toolButton} disabled={last} onClick={() => onMove(1)}>
          {t("right")}
        </button>
        <button type="button" className={styles.toolButton} onClick={onHide}>
          {t("hide")}
        </button>
        {column && canEditColumn && (
          <button type="button" className={styles.dangerButton} onClick={onDelete}>
            {t("remove")}
          </button>
        )}
      </div>
    </div>
  );
}

function newOptionId(): string {
  return Math.random().toString(36).slice(2, 10);
}

// The options as they'd be saved (blank names dropped), to compare with the
// saved ones.
const cleanOptions = (options: SelectOption[]) => options.filter((o) => o.name.trim());
const sameOptions = (a: SelectOption[], b: SelectOption[]) =>
  JSON.stringify(cleanOptions(a).map((o) => [o.id, o.name.trim(), o.color])) ===
  JSON.stringify(cleanOptions(b).map((o) => [o.id, o.name.trim(), o.color]));

// Says what became of the edits: not saved yet, saving, saved (until the next
// edit). The panel stays open, so this is the only sign a save went through.
function OptionsEditor({ options, onSave }: { options: SelectOption[]; onSave: (options: SelectOption[]) => Promise<boolean> }) {
  const [draft, setDraft] = useState(options);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const t = useTranslations("editor.childTable");
  const dirty = !sameOptions(draft, options);
  const edit = (next: (d: SelectOption[]) => SelectOption[]) => {
    setStatus("idle");
    setDraft(next);
  };
  const update = (i: number, patch: Partial<SelectOption>) => edit((d) => d.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const save = async () => {
    setStatus("saving");
    const done = beginSaving();
    const ok = await onSave(cleanOptions(draft)).finally(done);
    setStatus(ok ? "saved" : "idle");
  };
  const statusText =
    status === "saving" ? t("optionsSaving") : status === "saved" && !dirty ? `✓ ${t("optionsSaved")}` : dirty ? t("optionsUnsaved") : "";
  return (
    <div className={styles.form} data-ui="OptionsEditor">
      <div className={styles.muted}>{t("options")}</div>
      {draft.map((o, i) => (
        <div key={o.id} className={styles.row}>
          <button
            type="button"
            className={styles.swatch}
            style={{ background: o.color }}
            title={t("changeColor")}
            data-ui="OptionsEditor.colorButton"
            onClick={() => update(i, { color: OPTION_COLORS[(OPTION_COLORS.indexOf(o.color) + 1) % OPTION_COLORS.length] })}
          />
          <input
            className={styles.input}
            value={o.name}
            onChange={(e) => update(i, { name: e.target.value })}
            maxLength={50}
            data-ui="OptionsEditor.nameInput"
          />
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("removeOption")}
            data-ui="OptionsEditor.removeButton"
            onClick={() => edit((d) => d.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <div className={styles.row}>
        <button
          type="button"
          className={styles.toolButton}
          data-ui="OptionsEditor.addButton"
          onClick={() =>
            edit((d) => [...d, { id: newOptionId(), name: "", color: OPTION_COLORS[d.length % OPTION_COLORS.length] }])
          }
        >
          {t("addOption")}
        </button>
        <button
          type="button"
          className={styles.primaryButton}
          data-ui="OptionsEditor.saveButton"
          disabled={status === "saving" || !dirty}
          onClick={() => void save()}
        >
          {t("saveOptions")}
        </button>
      </div>
      {statusText && (
        <div
          className={status === "saved" && !dirty ? styles.savedStatus : styles.muted}
          role="status"
          data-ui="OptionsEditor.status"
        >
          {statusText}
        </div>
      )}
    </div>
  );
}

// One custom column's value; also the page's properties under its title
// (page-properties.tsx).
export function Cell({
  column,
  value,
  editable,
  data,
  onSave,
}: {
  column: PropertyColumn;
  value: string;
  editable: boolean;
  data: Pick<ChildTableData, "assignees" | "userNames">;
  onSave: (value: string) => void;
}) {
  const t = useTranslations("editor.childTable");
  if (column.type === "SELECT") {
    const option = column.options.find((o) => o.id === value);
    if (!editable) return option ? <span className={styles.chip} style={{ background: option.color }}>{option.name}</span> : null;
    return <SelectCell options={column.options} value={value} onSave={onSave} />;
  }

  if (column.type === "USER") {
    const name = value ? (data.userNames[value] ?? t("unknownUser")) : "";
    if (!editable) return <>{name}</>;
    const known = !value || data.assignees.some((u) => u.id === value);
    return (
      <select className={styles.cellSelect} value={value} onChange={(e) => onSave(e.target.value)}>
        <option value="">—</option>
        {!known && <option value={value}>{name}</option>}
        {data.assignees.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
    );
  }

  if (column.type === "DATE") {
    if (!editable) return <>{value}</>;
    return <input type="date" max={DATE_MAX} className={styles.cellInput} value={value} onChange={(e) => onSave(e.target.value)} />;
  }

  if (column.type === "MASKED") {
    return (
      <MaskedCell
        columnId={column.id}
        value={value}
        editable={editable}
        onSave={onSave}
        editor={(text, save) => <TextCell value={text} onSave={save} />}
      />
    );
  }

  // Given by the server (lib/auto-number.ts): never typed in.
  if (column.type === "AUTO_NUMBER")
    return (
      <span className={styles.autoNumber} data-auto-number data-ui="Cell.autoNumber">
        {value}
      </span>
    );

  if (column.type === "LONG_TEXT") {
    return editable ? <LongTextCell value={value} onSave={onSave} /> : <span className={styles.longText}>{value}</span>;
  }
  if (!editable) return <span className={styles.text}>{value}</span>;
  return <TextCell value={value} onSave={onSave} />;
}

// A select column's cell. A paste into it (focused) chooses the option the
// text names; text that names none changes nothing, and that's said. A
// listener on the element: inside the editor, ProseMirror would take the
// paste (into the page) before React's handler.
function SelectCell({ options, value, onSave }: { options: SelectOption[]; value: string; onSave: (value: string) => void }) {
  const t = useTranslations("editor.childTable");
  const ref = useRef<HTMLSelectElement>(null);
  const latest = useRef({ options, value, onSave, t });
  useLayoutEffect(() => {
    latest.current = { options, value, onSave, t };
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const text = (event.clipboardData?.getData("text/plain") ?? "").trim();
      if (!text) return;
      const { options, value, onSave, t } = latest.current;
      const option = optionForText(options, text);
      if (!option) {
        const shown = text.length > 40 ? `${text.slice(0, 40)}…` : text;
        return void showNotice(t("pasteNotOption", { text: shown.replace(/\s+/g, " ") }));
      }
      if (option.id !== value) onSave(option.id);
    };
    el.addEventListener("paste", onPaste);
    return () => el.removeEventListener("paste", onPaste);
  }, []);
  const option = options.find((o) => o.id === value);
  return (
    <select
      ref={ref}
      className={styles.cellSelect}
      data-ui="SelectCell"
      style={option ? { background: option.color } : undefined}
      value={option ? value : ""}
      onChange={(e) => onSave(e.target.value)}
    >
      <option value="">—</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

// How much of a long text a cell shows in full; a longer one scrolls inside
// the cell (or the cell is dragged taller).
const LONG_TEXT_SHOWN = 200;

// Tall enough for the first LONG_TEXT_SHOWN characters of the text, measured
// on a hidden copy of the textarea (same width and font) holding only those.
function fitLongText(el: HTMLTextAreaElement) {
  const probe = el.cloneNode() as HTMLTextAreaElement;
  probe.value = el.value.slice(0, LONG_TEXT_SHOWN);
  Object.assign(probe.style, { position: "absolute", visibility: "hidden", height: "auto", width: `${el.offsetWidth}px` });
  probe.rows = 1;
  el.parentElement?.appendChild(probe);
  const border = el.offsetHeight - el.clientHeight;
  el.style.height = `${probe.scrollHeight + border}px`;
  probe.remove();
}

// Like TextCell, over several lines: Enter starts a new line, Ctrl/Cmd+Enter
// or leaving the cell saves, Esc restores. Grows with its text, up to
// LONG_TEXT_SHOWN characters.
function LongTextCell({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const shown = editing ? draft : value;
  const fontScale = useFontScale();
  useLayoutEffect(() => {
    if (ref.current) fitLongText(ref.current);
  }, [shown, fontScale]);
  return (
    <textarea
      ref={ref}
      className={`${styles.cellInput} ${styles.cellTextarea}`}
      data-ui="LongTextCell"
      value={shown}
      rows={1}
      maxLength={10000}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (!cancelled.current && draft.trim() !== value) onSave(draft);
        cancelled.current = false;
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// Saves on blur / Enter; Esc restores. A remote change replaces the text
// unless this cell is being edited.
function TextCell({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  const shown = editing ? draft : value;
  return (
    <input
      className={styles.cellInput}
      value={shown}
      maxLength={2000}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (!cancelled.current && draft.trim() !== value) onSave(draft);
        cancelled.current = false;
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// A new page's title field in a row of its own, where the "+" on a row's
// border was clicked (the page goes there). Enter creates it and closes the
// row; Esc, or leaving it empty, closes it.
function InsertPageRow({ columns, onCreate, onClose }: { columns: number; onCreate: (title: string) => Promise<boolean>; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const t = useTranslations("editor.childTable");
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await onCreate(title);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <div className={styles.tr} role="row" data-ui="ChildTableBlock.insertRow">
      <div className={styles.titleCell} role="cell">
        <input
          className={styles.newRowInput}
          data-ui="ChildTableBlock.insertPageInput"
          value={title}
          placeholder={t("newPagePlaceholder")}
          maxLength={200}
          autoFocus
          readOnly={busy}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (!title.trim() && !busy) onClose();
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
            if (e.key === "Escape") onClose();
          }}
        />
      </div>
      {Array.from({ length: columns }, (_, i) => (
        <div key={i} className={styles.metaCell} role="cell" />
      ))}
    </div>
  );
}

// "+ New page": becomes a title field. Enter creates the page and keeps
// the field open for the next one; Esc, or leaving it empty, closes it.
function NewPageRow({ onCreate }: { onCreate: (title: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const t = useTranslations("editor.childTable");
  if (!open) {
    return (
      <button
        type="button"
        className={styles.newRowButton}
        data-ui="ChildTableBlock.newPageButton"
        onClick={() => setOpen(true)}
      >
        {t("newPage")}
      </button>
    );
  }
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await onCreate(title);
    setBusy(false);
    if (ok) setTitle("");
  };
  return (
    <input
      className={styles.newRowInput}
      data-ui="ChildTableBlock.newPageInput"
      value={title}
      placeholder={t("newPagePlaceholder")}
      maxLength={200}
      autoFocus
      readOnly={busy}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => {
        if (!title.trim() && !busy) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") void submit();
        if (e.key === "Escape") {
          setTitle("");
          setOpen(false);
        }
      }}
    />
  );
}
