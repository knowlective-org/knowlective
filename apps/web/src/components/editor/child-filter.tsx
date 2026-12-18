"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { loadTableView, saveTableView } from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { showAlert } from "@/components/dialog";
import { showNotice } from "@/components/notice";
import type { ChildTableData, ChildTableRow, PropertyColumn } from "@/lib/page-property-types";
import { beginSaving } from "@/lib/saving-status";
import { dateText, dayOf, isDateType } from "@/lib/date-values";
import {
  type CellReader,
  EMPTY_VIEW,
  type FilterCondition,
  type Filters,
  type TableView,
  currentFilters,
  hasOwnFilters,
  isEmptyView,
  matchesFilters,
  parseFilters,
  serializeFilters,
  withFilters,
} from "@/lib/table-view";
import styles from "./child-blocks.module.css";

// What the child page table, board and calendar share to show a part of the
// pages (the rules: lib/table-view.ts): each viewer's own view, saved to their
// account, over the block's filter for everyone; the filter's panel; and the
// bar saying what's shown. (The extended table's filter looks and works the
// same: grid-filter-view.ts, with these styles.)

// The latest date a date field takes: with a 4-digit year, typing 20261116
// goes on to the month (without a max, Chrome takes up to 6 digits of year).
export const DATE_MAX = "9999-12-31";

// How cells show and sort in the viewer's language.
export type Format = {
  dateTime: (iso: string) => string;
  displayTitle: (title: string) => string;
  collator: Intl.Collator;
};

export type ColumnView = { key: string; label: string; custom: PropertyColumn | null };

// The viewer's own view of this table: loaded from their account, saved back
// a moment after each change. `personal`: it's kept on the account (false
// for someone not logged in, whose view lasts while the page is open).
export function usePersonalView(pageId: string, blockId: string) {
  const [view, setViewState] = useState<TableView>(EMPTY_VIEW);
  const [personal, setPersonal] = useState(false);
  const failed = useTranslations("editor.save")("failed");
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void; done: () => void } | null>(null);
  // Changed here before the saved view arrived: keep what was chosen.
  const touched = useRef(false);

  useEffect(() => {
    let stale = false;
    loadTableView(pageId, blockId)
      .then((saved) => {
        if (stale) return;
        setPersonal(saved !== null);
        if (saved && !touched.current) setViewState(saved);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [pageId, blockId]);

  // A change still waiting is saved at once when the table goes away.
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.save();
    },
    [],
  );

  const setView = (next: TableView) => {
    touched.current = true;
    setViewState(next);
    if (!personal) return;
    // The change it replaces won't be saved by itself: this one covers it.
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current.done();
    }
    const done = beginSaving();
    const save = () => {
      pending.current = null;
      saveTableView(pageId, blockId, isEmptyView(next) ? null : next)
        .then((result) => {
          if (result.error) void showAlert(result.error);
        })
        .catch(() => void showAlert(failed))
        .finally(done);
    };
    pending.current = { timer: setTimeout(save, 500), save, done };
  };

  return { view, setView, personal };
}

// A local date (YYYY-MM-DD) from an ISO time, to compare with the filter's.
function localDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// How the filters read a row's cells (lib/table-view.ts).
export function cellReader(row: ChildTableRow, data: ChildTableData, format: Format): CellReader {
  const column = (key: string) => data.columns.find((c) => c.id === key);
  return {
    text(key) {
      if (key === "title") return format.displayTitle(row.title);
      const c = column(key);
      const value = row.values[key] ?? "";
      if (!c) return "";
      if (c.type === "SELECT") return c.options.find((o) => o.id === value)?.name ?? "";
      if (c.type === "USER") return value ? (data.userNames[value] ?? "") : "";
      if (c.type === "MASKED") return "";
      if (c.type === "DATETIME") return dateText(value);
      return value;
    },
    value(key) {
      if (key === "createdBy") return row.createdById;
      if (key === "updatedBy") return row.updatedById ?? "";
      const c = column(key);
      const value = row.values[key] ?? "";
      // An option that has since been removed counts as empty.
      if (c?.type === "SELECT" && !c.options.some((o) => o.id === value)) return "";
      return value;
    },
    date(key) {
      if (key === "createdAt" || key === "updatedAt") return localDate(row[key]);
      // A DATETIME by its day (filters choose days).
      return dayOf(row.values[key] ?? "");
    },
  };
}

// The filter of one of these blocks: the viewer's own, else the block's
// (`shared`, its `filter` prop). `onShared` sets the block's, and says
// whether it was (a locked block refuses).
// A page changed or added here (keep()) stays shown until the filter changes,
// even when it doesn't match any more: it would go away while it's being
// worked on.
export function useChildFilter({
  pageId,
  blockId,
  shared: raw,
  onShared,
  columns,
  data,
  format,
}: {
  pageId: string;
  blockId: string;
  shared: string;
  onShared: (filter: string) => boolean;
  // Every column that can be filtered.
  columns: ColumnView[];
  data: ChildTableData | null | undefined;
  format: Format;
}) {
  const { view, setView, personal } = usePersonalView(pageId, blockId);
  const t = useTranslations("editor.childTable");
  const own = hasOwnFilters(view);
  const { filters, shared } = useMemo(() => {
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const current = (all: Filters) =>
      currentFilters(all, (key) => {
        const column = byKey.get(key);
        return column && (column.custom?.type === "SELECT" ? column.custom.options.map((o) => o.id) : null);
      });
    const shared = current(parseFilters(raw));
    return { shared, filters: own ? current(view.filters) : shared };
  }, [columns, raw, own, view.filters]);
  const count = Object.keys(filters).length;

  const signature = serializeFilters(filters);
  const [kept, setKept] = useState<{ signature: string; ids: ReadonlySet<string> }>({ signature, ids: new Set() });
  if (kept.signature !== signature) setKept({ signature, ids: new Set() });
  const keep = useCallback((...ids: string[]) => setKept((k) => ({ ...k, ids: new Set([...k.ids, ...ids]) })), []);

  const filterRows = useCallback(
    (rows: ChildTableRow[]): ChildTableRow[] => {
      if (!data || count === 0) return rows;
      const known = new Set(columns.map((c) => c.key));
      return rows.filter((row) => kept.ids.has(row.id) || matchesFilters(filters, known, cellReader(row, data, format)));
    },
    [data, count, columns, filters, kept.ids, format],
  );

  return {
    view,
    setView,
    personal,
    own,
    filters,
    count,
    keep,
    filterRows,
    setFilters: (next: Filters) => setView(withFilters(view, next, shared)),
    // Back to the block's.
    reset: () => setView({ sort: view.sort, filters: {} }),
    // The viewer's own made the block's.
    makeShared: () => {
      if (!onShared(signature)) return;
      setView({ sort: view.sort, filters: {} });
      showNotice(t("madeDefaultFilter"));
    },
  };
}

export type ChildFilter = ReturnType<typeof useChildFilter>;

// The filter's button and panel, in a block's header.
export function FilterMenu({
  uiName,
  filter,
  columns,
  data,
}: {
  // The block's data-ui name (ChildTableBlock → ChildTableBlock.filterMenu).
  uiName: string;
  filter: ChildFilter;
  // Those to show, in order.
  columns: ColumnView[];
  data: ChildTableData;
}) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("editor.childTable");
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger={filter.count > 0 ? t("filterCount", { count: filter.count }) : t("filter")}
      dataUi={`${uiName}.filterMenu`}
    >
      <FilterPanel columns={columns} data={data} filters={filter.filters} onChange={filter.setFilters} />
    </Popover>
  );
}

// Under the header: that not everything is shown as it is for everyone (the
// viewer's own view), or not everything is (a filter); making their filter
// everyone's (for editors), and going back to the block's.
export function ViewBar({
  uiName,
  filter,
  shown,
  total,
  editable,
  sorted = false,
  onReset = filter.reset,
  children,
}: {
  uiName: string;
  filter: ChildFilter;
  shown: number;
  total: number;
  editable: boolean;
  // The viewer's own sort is said here too (and `onReset` drops it).
  sorted?: boolean;
  onReset?: () => void;
  children?: ReactNode;
}) {
  const t = useTranslations("editor.childTable");
  const own = filter.own || sorted;
  if (!own && filter.count === 0) return null;
  const parts = [
    own && (filter.personal ? t("personalView") : t("screenView")),
    !filter.own && filter.count > 0 && t("defaultFilter"),
    filter.count > 0 && t("shownRows", { shown, total }),
  ];
  return (
    <div className={styles.viewBar} role="status" data-ui={`${uiName}.viewStatus`}>
      <span>{parts.filter(Boolean).join(" · ")}</span>
      {editable && filter.own && (
        <button type="button" className={styles.toolButton} data-ui={`${uiName}.setDefaultFilterButton`} onClick={filter.makeShared}>
          {t("makeDefaultFilter")}
        </button>
      )}
      {children}
      {own && (
        <button type="button" className={styles.toolButton} data-ui={`${uiName}.resetViewButton`} onClick={onReset}>
          {t("resetView")}
        </button>
      )}
    </div>
  );
}

type FilterKind = "text" | "values" | "people" | "dates";

function filterKindOf(column: ColumnView): FilterKind {
  if (!column.custom) {
    if (column.key === "title") return "text";
    return column.key === "createdAt" || column.key === "updatedAt" ? "dates" : "people";
  }
  const type = column.custom.type;
  return type === "SELECT" ? "values" : type === "USER" ? "people" : isDateType(type) ? "dates" : "text";
}

// One row per column: words for text,
// ticks for options and people, a from–to range for dates.
export function FilterPanel({
  columns,
  data,
  filters,
  onChange,
}: {
  columns: ColumnView[];
  data: ChildTableData;
  filters: TableView["filters"];
  onChange: (filters: TableView["filters"]) => void;
}) {
  const t = useTranslations("editor.childTable");
  const set = (key: string, condition: FilterCondition | null) => {
    const next = { ...filters };
    if (condition) next[key] = condition;
    else delete next[key];
    onChange(next);
  };
  // Choices for a "values" column: its options, or the people in it (and,
  // for a user column, everyone who can be chosen).
  const choicesOf = (column: ColumnView): { id: string; name: string }[] => {
    if (column.custom?.type === "SELECT") return column.custom.options.map((o) => ({ id: o.id, name: o.name }));
    const ids = new Set<string>();
    for (const r of data.rows) {
      const id = column.key === "createdBy" ? r.createdById : column.key === "updatedBy" ? r.updatedById : r.values[column.key];
      if (id) ids.add(id);
    }
    if (column.custom?.type === "USER") for (const u of data.assignees) ids.add(u.id);
    // No names (someone not logged in): nothing to choose from.
    return [...ids].filter((id) => data.userNames[id]).map((id) => ({ id, name: data.userNames[id] }));
  };

  return (
    <div className={styles.filterPanel} data-ui="FilterPanel">
      {columns.map((column) => {
        const kind = filterKindOf(column);
        const condition = filters[column.key];
        if (kind === "text") {
          const q = condition?.kind === "text" ? condition.q : "";
          return (
            <label key={column.key} className={styles.filterRow}>
              <span className={styles.filterLabel}>{column.label}</span>
              <input
                className={styles.input}
                value={q}
                maxLength={200}
                placeholder={t("filterContains")}
                onChange={(e) => set(column.key, e.target.value.trim() ? { kind: "text", q: e.target.value } : null)}
                data-ui="FilterPanel.textInput"
                data-key={column.key}
              />
            </label>
          );
        }
        if (kind === "dates") {
          const range = condition?.kind === "dates" ? condition : { from: "", to: "" };
          const update = (patch: Partial<{ from: string; to: string }>) => {
            const next = { ...range, ...patch };
            set(column.key, next.from || next.to ? { kind: "dates", from: next.from, to: next.to } : null);
          };
          return (
            <div key={column.key} className={styles.filterRow}>
              <span className={styles.filterLabel}>{column.label}</span>
              <span className={styles.row}>
                <input
                  type="date"
                  max={DATE_MAX}
                  className={styles.input}
                  value={range.from}
                  aria-label={t("filterFrom", { name: column.label })}
                  onChange={(e) => update({ from: e.target.value })}
                  data-ui="FilterPanel.fromInput"
                  data-key={column.key}
                />
                〜
                <input
                  type="date"
                  max={DATE_MAX}
                  className={styles.input}
                  value={range.to}
                  aria-label={t("filterTo", { name: column.label })}
                  onChange={(e) => update({ to: e.target.value })}
                  data-ui="FilterPanel.toInput"
                  data-key={column.key}
                />
              </span>
            </div>
          );
        }
        const choices = choicesOf(column);
        if (choices.length === 0 && column.custom?.type !== "SELECT") return null;
        const ids = condition?.kind === "values" || condition?.kind === "people" ? condition.ids : [];
        const toggle = (id: string) => {
          const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
          set(column.key, next.length ? { kind, ids: next } : null);
        };
        return (
          <div key={column.key} className={styles.filterRow}>
            <span className={styles.filterLabel}>{column.label}</span>
            <span className={styles.filterChoices}>
              {[...choices, { id: "", name: t("filterEmpty") }].map((choice) => (
                <label key={choice.id || "(empty)"} className={styles.check}>
                  <input
                    type="checkbox"
                    checked={ids.includes(choice.id)}
                    onChange={() => toggle(choice.id)}
                    data-ui="FilterPanel.choiceCheckbox"
                    data-key={column.key}
                    data-id={choice.id}
                  />
                  {choice.name}
                </label>
              ))}
            </span>
          </div>
        );
      })}
      {Object.keys(filters).length > 0 && (
        <div className={styles.row}>
          <button type="button" className={styles.toolButton} onClick={() => onChange({})} data-ui="FilterPanel.clearButton">
            {t("filterClear")}
          </button>
        </div>
      )}
    </div>
  );
}

export function Popover({
  open,
  onOpenChange,
  trigger,
  label,
  dataUi,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  label?: string;
  dataUi: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return;
      // Right-aligned under the button, unless that would run off the left edge.
      setPosition(
        rect.right < 280
          ? { top: rect.bottom + 4, left: rect.left }
          : { top: rect.bottom + 4, right: window.innerWidth - rect.right },
      );
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, onOpenChange]);
  return (
    <span className={styles.popoverAnchor} ref={ref}>
      <button
        type="button"
        className={styles.toolButton}
        data-ui={dataUi}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div className={styles.popover} style={position}>
          {children}
        </div>
      )}
    </span>
  );
}
