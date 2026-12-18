"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { loadChildTable } from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { createChildPageInPlace } from "@/app/(app)/actions";
import { showAlert } from "@/components/dialog";
import { useDisplayTitle } from "@/i18n/use-display-title";
import { dateText } from "@/lib/date-values";
import { BUILTIN_COLUMNS, type ChildTableData, type ChildTableRow } from "@/lib/page-property-types";
import { BlockTitle } from "./block-title";
import { type ColumnView, FilterMenu, type Format, Popover, ViewBar, useChildFilter } from "./child-filter";
import { SortPicker } from "./child-sort";
import { parseSort, sortRows } from "./child-table-block";
import { LinkedSource, LinkedUnsetNote, useLinkedPlaceholder, useLinkedView } from "./linked-view";
import { PageLink } from "./page-link";
import { useChildrenData, usePageEditor } from "./page-context";
import blockStyles from "./child-blocks.module.css";
import styles from "./child-cards.module.css";

// The list and gallery views of a child page table (child-views.tsx): the
// child pages one per line, or as cards in a grid, each with the values of
// the columns shown — the same pages, columns and values as the table. The
// values are read here, and set in the table, a board or a page's
// properties. The view keeps which columns show (`hidden`, as the table's),
// their order, its sort and filter for everyone; each viewer can filter and
// sort for themselves over them (child-filter.tsx).

export type CardsLayout = "list" | "gallery";

export function ChildCards({
  blockId,
  viewKey,
  tabs,
  layout,
  title,
  order,
  hidden,
  sort,
  filter: savedFilter,
  source,
  editable,
  onChange,
  onFilter,
}: {
  blockId: string;
  viewKey: string;
  tabs: ReactNode;
  layout: CardsLayout;
  title: string;
  order: string[];
  hidden: string[];
  sort: string;
  filter: string;
  source: string;
  editable: boolean;
  onChange: (props: { title?: string; hidden?: string; sort?: string; source?: string }) => void;
  onFilter: (filter: string) => boolean;
}) {
  const router = useRouter();
  const { pageId } = usePageEditor();
  const { linked, sourceId } = useLinkedView(source);
  const parentId = sourceId || pageId;
  const { data, reload } = useChildrenData(loadChildTable, sourceId, true);
  const linkedPlaceholder = useLinkedPlaceholder("childTable", data?.page);
  const t = useTranslations("editor");
  const formatter = useFormatter();
  const locale = useLocale();
  const displayTitle = useDisplayTitle();
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const format = useMemo<Format>(
    () => ({
      dateTime: (iso) => formatter.dateTime(new Date(iso), { dateStyle: "short", timeStyle: "short" }),
      displayTitle,
      collator: new Intl.Collator(locale),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- displayTitle and formatter follow the locale
    [locale],
  );

  // Every column in the view's order (the custom ones, then the built-in).
  const allColumns = useMemo<ColumnView[]>(() => {
    const custom = (data?.columns ?? []).map((c) => ({ key: c.id, label: c.name, custom: c }));
    const builtin = BUILTIN_COLUMNS.map((k) => ({ key: k, label: t(`childTable.builtin.${k}`), custom: null }));
    const byKey = new Map([...custom, ...builtin].map((c) => [c.key, c]));
    const known = order.filter((k) => byKey.has(k));
    return [...known, ...[...byKey.keys()].filter((k) => !known.includes(k))].map((k) => byKey.get(k)!);
  }, [data, order, t]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  // Masked values are never shown here (their passphrase is the table's).
  const shown = allColumns.filter((c) => !hiddenSet.has(c.key) && c.custom?.type !== "MASKED");
  const filterable = useMemo<ColumnView[]>(
    () => [{ key: "title", label: t("childTable.title"), custom: null }, ...allColumns.filter((c) => c.custom?.type !== "MASKED")],
    [allColumns, t],
  );
  const filter = useChildFilter({ pageId, blockId: viewKey, shared: savedFilter, onShared: onFilter, columns: filterable, data, format });
  const { view, setView, filterRows } = filter;
  const rows = useMemo(
    () => (data ? filterRows(sortRows(data, parseSort(view.sort ?? sort), format)) : []),
    [data, filterRows, view.sort, sort, format],
  );

  const uiName = layout === "list" ? "ChildListView" : "ChildGalleryView";
  const placeholder = linked ? linkedPlaceholder : t("childTable.placeholder");
  const header = (
    <div className={blockStyles.header}>
      <BlockTitle value={title} placeholder={placeholder} editable={editable} onSave={(next) => onChange({ title: next })} uiName={uiName} />
      {linked && (
        <LinkedSource blockId={blockId} source={source} page={data?.page} editable={editable} onChoose={(next) => onChange({ source: next })} />
      )}
      {data && <FilterMenu uiName={uiName} filter={filter} columns={filterable} data={data} />}
      {data && (
        <SortPicker
          uiName={uiName}
          keys={filterable}
          blockSort={sort}
          personalSort={view.sort}
          editable={editable}
          onPersonal={(next) => setView({ ...view, sort: next })}
          onBlock={(next) => onChange({ sort: next })}
        />
      )}
      {editable && data && (
        <Popover open={menu} onOpenChange={setMenu} trigger={t("childViews.properties")} dataUi={`${uiName}.propertiesMenu`}>
          {allColumns
            .filter((c) => c.custom?.type !== "MASKED")
            .map(({ key, label }) => (
              <label key={key} className={blockStyles.check}>
                <input
                  type="checkbox"
                  checked={!hiddenSet.has(key)}
                  onChange={() => {
                    const next = new Set(hiddenSet);
                    if (next.has(key)) next.delete(key);
                    else next.add(key);
                    onChange({ hidden: JSON.stringify([...next]) });
                  }}
                  data-ui={`${uiName}.propertyCheckbox`}
                  data-id={key}
                />
                {label}
              </label>
            ))}
        </Popover>
      )}
    </div>
  );

  if (sourceId === "" || data === undefined || data === null) {
    return (
      <div className={blockStyles.block} contentEditable={false} data-ui={uiName}>
        {header}
        {tabs}
        {sourceId === "" ? (
          <LinkedUnsetNote />
        ) : data === undefined ? (
          <p className={blockStyles.muted}>{t("loading")}</p>
        ) : (
          <p className={blockStyles.muted} data-ui={`${uiName}.status`}>
            {linked ? t("linkedView.cannotShow") : t("childTable.cannotShow")}
          </p>
        )}
      </div>
    );
  }

  const canCreate = editable && data.canEditColumns;
  const create = async (pageTitle: string) => {
    const result = await createChildPageInPlace(parentId, pageTitle).catch(() => ({ error: t("childTable.createFailed") }));
    if ("error" in result) {
      await showAlert(result.error, { title: t("childTable.cannotCreate") });
      return;
    }
    filter.keep(result.id);
    await reload();
    // The new page also belongs in the sidebar.
    router.refresh();
  };

  const values = (row: ChildTableRow) =>
    shown.flatMap((c) => {
      const value = cellValue(row, c, data, format);
      return value ? [{ key: c.key, label: c.label, value }] : [];
    });

  return (
    <div className={blockStyles.block} contentEditable={false} data-ui={uiName}>
      {header}
      {tabs}
      <ViewBar uiName={uiName} filter={filter} shown={rows.length} total={data.rows.length} editable={editable} />
      {filter.count > 0 && rows.length === 0 && data.rows.length > 0 ? (
        <p className={blockStyles.muted} data-ui={`${uiName}.noMatch`}>
          {t("childTable.noMatch")}
        </p>
      ) : rows.length === 0 && !canCreate ? (
        <p className={blockStyles.muted}>{t("childPages.none")}</p>
      ) : (
        // Not ul / li: the editor styles those as its own lists.
        <div className={layout === "list" ? styles.list : styles.gallery} role="list" data-ui={`${uiName}.items`}>
          {rows.map((row) => (
            <div key={row.id} role="listitem" className={layout === "list" ? styles.listRow : styles.card} data-ui={`${uiName}.itemRow`} data-id={row.id}>
              <PageLink href={`/pages/${row.id}`} className={styles.titleLink} data-ui={`${uiName}.pageLink`}>
                {row.icon && <span aria-hidden="true">{row.icon}</span>}
                <span className={styles.title}>{displayTitle(row.title)}</span>
              </PageLink>
              <div className={styles.values}>
                {values(row).map((v) => (
                  <span key={v.key} className={styles.value} title={v.label}>
                    {v.value}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {canCreate &&
        (adding ? (
          <input
            className={blockStyles.newRowInput}
            autoFocus
            placeholder={t("childBoard.newPagePlaceholder")}
            maxLength={200}
            data-ui={`${uiName}.newPageInput`}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") setAdding(false);
              if (e.key !== "Enter") return;
              e.preventDefault();
              const text = e.currentTarget.value.trim();
              setAdding(false);
              void create(text);
            }}
            onBlur={(e) => {
              const text = e.currentTarget.value.trim();
              setAdding(false);
              if (text) void create(text);
            }}
          />
        ) : (
          <button type="button" className={blockStyles.newRowButton} onClick={() => setAdding(true)} data-ui={`${uiName}.newPageButton`}>
            {t("childBoard.newPage")}
          </button>
        ))}
    </div>
  );
}

// What a card shows for a column: an option as a colored chip, a person's
// name, a date (and time), the text; null for nothing.
function cellValue(row: ChildTableRow, column: ColumnView, data: ChildTableData, format: Format): ReactNode {
  switch (column.key) {
    case "createdAt":
    case "updatedAt":
      return format.dateTime(row[column.key]);
    case "createdBy":
      return data.userNames[row.createdById] ?? null;
    case "updatedBy":
      return row.updatedById ? (data.userNames[row.updatedById] ?? null) : null;
  }
  const c = column.custom;
  const value = row.values[column.key] ?? "";
  if (!c || !value) return null;
  switch (c.type) {
    case "SELECT": {
      const option = c.options.find((o) => o.id === value);
      return option ? (
        <span className={blockStyles.chip} style={{ background: option.color }}>
          {option.name}
        </span>
      ) : null;
    }
    case "USER":
      return data.userNames[value] ?? null;
    case "DATE":
    case "DATETIME":
      return dateText(value);
    case "MASKED":
      return null;
    default:
      return value;
  }
}
