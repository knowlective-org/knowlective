"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { createReactBlockSpec } from "@blocknote/react";
import { addDateColumn, loadChildTable } from "@/app/(app)/pages/[pageId]/child-pages-actions";
import { showAlert, showChoice, showConfirm, showPrompt } from "@/components/dialog";
import {
  type ChildView,
  DATED_LAYOUTS,
  MAIN_VIEW,
  MAX_VIEWS,
  MAX_VIEW_NAME,
  VIEW_LAYOUTS,
  type ViewLayout,
  moveView,
  newViewId,
  parseViews,
  serializeViews,
  updateView,
  viewKey,
} from "@/lib/child-views";
import { type DateType, isDateType } from "@/lib/date-values";
import { BLOCK_CONFIGS } from "./block-configs";
import { ChildBoard } from "./child-board-block";
import { ChildCalendar } from "./child-calendar-block";
import { ChildCards } from "./child-cards";
import { Popover } from "./child-filter";
import { ChildTable, parseKeys, parseSort } from "./child-table-block";
import { isGanttRange } from "./gantt";
import { useLinkedView } from "./linked-view";
import { usePageEditor } from "./page-context";
import styles from "./child-blocks.module.css";

// The child page table block, with its views (lib/child-views.ts): tabs under
// its title switch between a table, board, calendar, timeline, list and
// gallery of the same child pages, each keeping its own settings (the first
// table's in the block's props, as before views). Those who can edit the
// page add, rename, duplicate, reorder and delete views, and change a view's
// layout; which view is shown is each viewer's own (this browser's).
//
// A calendar or timeline needs a start and an end date: when one is added
// (or a view becomes one) and the page hasn't two date columns, whoever adds
// it chooses whether they hold days or days and times, and "Start" and "End"
// are made (not from a linked view: the columns are the other page's).

const BUILTIN_HIDDEN = JSON.stringify(["createdAt", "createdBy", "updatedAt", "updatedBy"]);
const TABLE_HIDDEN = BLOCK_CONFIGS.childTable.propSchema.hidden.default;

// What a new view of a layout starts with.
function startingSettings(layout: ViewLayout): Partial<ChildView> {
  switch (layout) {
    case "table":
      return { hidden: TABLE_HIDDEN };
    case "list":
    case "gallery":
      return { hidden: BUILTIN_HIDDEN };
    case "timeline":
      return { ganttRange: "month" };
    default:
      return {};
  }
}

type Editor = {
  isEditable: boolean;
  getBlock: (id: string) => { props: unknown } | undefined;
  updateBlock: (block: { id: string }, update: { props: Record<string, unknown> }) => unknown;
};
type TableProps = (typeof BLOCK_CONFIGS)["childTable"]["propSchema"];
type Props = { [K in keyof TableProps]: string };

export const childTableBlock = createReactBlockSpec(BLOCK_CONFIGS.childTable, {
  render: ({ block, editor }) => <ChildViews blockId={block.id} props={block.props as Props} editor={editor as unknown as Editor} />,
});

// The view this browser shows of the block, kept in localStorage.
function useActiveView(blockId: string): [string, (id: string) => void] {
  const key = `knowlective-child-view-${blockId}`;
  const [active, setActive] = useState<string>(() => {
    try {
      return window.localStorage.getItem(key) ?? MAIN_VIEW;
    } catch {
      return MAIN_VIEW;
    }
  });
  const choose = (id: string) => {
    setActive(id);
    try {
      window.localStorage.setItem(key, id);
    } catch {
      // Not kept (storage off): shown until the page is left.
    }
  };
  return [active, choose];
}

function ChildViews({ blockId, props, editor }: { blockId: string; props: Props; editor: Editor }) {
  const t = useTranslations("editor");
  const { pageId } = usePageEditor();
  const { linked, sourceId } = useLinkedView(props.source);
  const views = parseViews(props.views);
  const [activeId, setActive] = useActiveView(blockId);
  const active = views.find((v) => v.id === activeId) ?? views[0];
  const editable = editor.isEditable;

  // The block's props as they are now (another change may have come in since
  // this render).
  const current = (): Props => (editor.getBlock(blockId)?.props ?? props) as Props;
  const setBlock = (change: Record<string, unknown>) => editor.updateBlock({ id: blockId }, { props: change });
  const setViews = (change: (views: ChildView[]) => ChildView[]) => setBlock({ views: serializeViews(change(parseViews(current().views))) });

  // A view's settings changed by its component: the title and the linked page
  // are the block's, the main view's settings too; the others the view's.
  const change = (view: ChildView, next: Record<string, string | undefined>) => {
    const { title, source, layout, ...settings } = next;
    const forBlock: Record<string, string> = {};
    if (title !== undefined) forBlock.title = title;
    if (source !== undefined) forBlock.source = source;
    if (view.id === MAIN_VIEW) Object.assign(forBlock, settings);
    else if (Object.keys(settings).length > 0 || layout !== undefined) {
      const views = updateView(parseViews(current().views), view.id, {
        ...settings,
        ...(layout === "gantt" ? { layout: "timeline" } : layout === "calendar" ? { layout: "calendar" } : {}),
      });
      forBlock.views = serializeViews(views);
    }
    if (Object.keys(forBlock).length > 0) setBlock(forBlock);
  };
  // The view's filter for everyone; whether it was taken (a lock may refuse).
  const setFilter = (view: ChildView, filter: string): boolean => {
    change(view, { filter });
    const after = current();
    if (view.id === MAIN_VIEW) return after.filter === filter;
    return (parseViews(after.views).find((v) => v.id === view.id)?.filter ?? "") === filter;
  };

  // The start and end columns a calendar or timeline will use: those the page
  // has, else new ones by the unit chosen. Null: cancelled.
  const datesFor = async (): Promise<{ dateBy?: string; endBy?: string } | null> => {
    if (sourceId === "") return {};
    const data = await loadChildTable(sourceId ?? pageId).catch(() => null);
    if (!data) return {};
    const dates = data.columns.filter((c) => isDateType(c.type));
    if (dates.length >= 2) return { dateBy: dates[0].id, endBy: dates[1].id };
    if (linked || !data.canEditColumns) return dates[0] ? { dateBy: dates[0].id } : {};
    const unit = await showChoice<DateType>(
      t("childViews.dateUnitMessage"),
      [
        { value: "DATETIME", label: t("childViews.dateUnitTime") },
        { value: "DATE", label: t("childViews.dateUnitDay") },
      ],
      { title: t("childViews.dateUnitTitle") },
    );
    if (!unit) return null;
    const failed = t("save.failed");
    // A date column of the unit chosen is the start; else a new one.
    const existing = dates.find((c) => c.type === unit);
    let start = existing?.id;
    if (!start) {
      const made = await addDateColumn(pageId, "start", unit).catch(() => ({ error: failed }));
      if ("error" in made) {
        await showAlert(made.error);
        return {};
      }
      start = made.id;
    }
    const end = await addDateColumn(pageId, "finish", unit).catch(() => ({ error: failed }));
    if ("error" in end) {
      await showAlert(end.error);
      return { dateBy: start, endBy: "none" };
    }
    return { dateBy: start, endBy: end.id };
  };

  const layoutName = (layout: ViewLayout) => t(`childViews.layouts.${layout}`);
  const nameOf = (view: ChildView) => view.name || layoutName(view.layout);

  const addView = async (layout: ViewLayout) => {
    const dates = DATED_LAYOUTS.includes(layout) ? await datesFor() : {};
    if (dates === null) return;
    const list = parseViews(current().views);
    if (list.length >= MAX_VIEWS) {
      await showAlert(t("childViews.tooMany", { max: MAX_VIEWS }));
      return;
    }
    const id = newViewId(list);
    setBlock({ views: serializeViews([...list, { id, name: "", layout, ...startingSettings(layout), ...dates }]) });
    setActive(id);
  };

  const duplicate = (view: ChildView) => {
    const list = parseViews(current().views);
    if (list.length >= MAX_VIEWS) return void showAlert(t("childViews.tooMany", { max: MAX_VIEWS }));
    const now = current();
    // The main view's settings are the block's props.
    const settings =
      view.id === MAIN_VIEW
        ? { order: now.order, hidden: now.hidden, sort: now.sort, filter: now.filter, summary: now.summary }
        : Object.fromEntries(Object.entries(view).filter(([k]) => k !== "id" && k !== "name" && k !== "layout"));
    const copy = { ...settings, id: newViewId(list), name: t("childViews.copyName", { name: nameOf(view) }).slice(0, MAX_VIEW_NAME), layout: view.layout };
    const at = list.findIndex((v) => v.id === view.id) + 1;
    setBlock({ views: serializeViews([...list.slice(0, at), copy, ...list.slice(at)]) });
    setActive(copy.id);
  };

  const changeLayout = async (view: ChildView, layout: ViewLayout) => {
    if (layout === view.layout) return;
    const dates = DATED_LAYOUTS.includes(layout) && !view.dateBy ? await datesFor() : {};
    if (dates === null) return;
    setViews((list) => updateView(list, view.id, { ...startingSettings(layout), ...pick(view), layout, ...dates }));
  };

  const tabs =
    views.length > 1 || editable ? (
      <ViewTabs
        views={views}
        active={active}
        editable={editable}
        nameOf={nameOf}
        layoutName={layoutName}
        onSelect={setActive}
        onAdd={(layout) => void addView(layout)}
        onRename={async (view) => {
          const name = await showPrompt(t("childViews.renameMessage"), { title: t("childViews.rename"), value: view.name || nameOf(view), maxLength: MAX_VIEW_NAME });
          if (name !== null) setViews((list) => updateView(list, view.id, { name }));
        }}
        onLayout={(view, layout) => void changeLayout(view, layout)}
        onDuplicate={duplicate}
        onMove={(view, by) => setViews((list) => moveView(list, view.id, by))}
        onDelete={async (view) => {
          if (!(await showConfirm(t("childViews.deleteMessage", { name: nameOf(view) }), { title: t("childViews.delete"), danger: true }))) return;
          setViews((list) => list.filter((v) => v.id !== view.id));
          if (active.id === view.id) setActive(MAIN_VIEW);
        }}
      />
    ) : null;

  const common = {
    blockId,
    tabs,
    title: props.title,
    filter: active.id === MAIN_VIEW ? props.filter : (active.filter ?? ""),
    source: props.source,
    editable,
    onFilter: (filter: string) => setFilter(active, filter),
  };
  const key = viewKey(blockId, active.id);
  const setting = (name: keyof Props & keyof ChildView) => (active.id === MAIN_VIEW ? props[name] : (active[name] ?? ""));

  switch (active.layout) {
    case "table":
      return (
        <ChildTable
          key={active.id}
          {...common}
          viewKey={key}
          order={parseKeys(setting("order"))}
          hidden={parseKeys(active.id === MAIN_VIEW ? props.hidden : (active.hidden ?? "[]"))}
          sort={parseSort(setting("sort"))}
          summary={setting("summary")}
          onChange={(next) => change(active, next)}
        />
      );
    case "board":
      return (
        <ChildBoard
          key={active.id}
          {...common}
          viewKey={key}
          groupBy={active.groupBy ?? ""}
          subGroupBy={active.subGroupBy ?? ""}
          sort={active.sort ?? ""}
          onChange={(next) => change(active, next)}
        />
      );
    case "calendar":
    case "timeline":
      return (
        <ChildCalendar
          key={active.id}
          {...common}
          viewKey={key}
          dateBy={active.dateBy ?? ""}
          endBy={active.endBy ?? ""}
          layout={active.layout === "timeline" ? "gantt" : "calendar"}
          ganttRange={isGanttRange(active.ganttRange) ? active.ganttRange : "month"}
          onChange={(next) => change(active, next)}
        />
      );
    case "list":
    case "gallery":
      return (
        <ChildCards
          key={active.id}
          {...common}
          viewKey={key}
          layout={active.layout}
          order={parseKeys(active.order ?? "")}
          hidden={parseKeys(active.hidden ?? "[]")}
          sort={active.sort ?? ""}
          onChange={(next) => change(active, next)}
        />
      );
  }
}

// The settings a view keeps through a change of layout (its filter and sort,
// and the columns it shows).
function pick(view: ChildView): Partial<ChildView> {
  const kept: Partial<ChildView> = {};
  for (const key of ["filter", "sort", "hidden", "order"] as const) if (view[key]) kept[key] = view[key];
  return kept;
}

function ViewTabs({
  views,
  active,
  editable,
  nameOf,
  layoutName,
  onSelect,
  onAdd,
  onRename,
  onLayout,
  onDuplicate,
  onMove,
  onDelete,
}: {
  views: ChildView[];
  active: ChildView;
  editable: boolean;
  nameOf: (view: ChildView) => string;
  layoutName: (layout: ViewLayout) => string;
  onSelect: (id: string) => void;
  onAdd: (layout: ViewLayout) => void;
  onRename: (view: ChildView) => void;
  onLayout: (view: ChildView, layout: ViewLayout) => void;
  onDuplicate: (view: ChildView) => void;
  onMove: (view: ChildView, by: -1 | 1) => void;
  onDelete: (view: ChildView) => void;
}) {
  const t = useTranslations("editor.childViews");
  const [menu, setMenu] = useState<"add" | "view" | null>(null);
  const index = views.findIndex((v) => v.id === active.id);
  const run = (action: () => void) => {
    setMenu(null);
    action();
  };
  return (
    <div className={styles.viewTabs} data-ui="ViewTabs">
      <div role="tablist" aria-label={t("label")} className={styles.viewTabList}>
        {views.map((view) => (
          <button
            key={view.id}
            type="button"
            role="tab"
            aria-selected={view.id === active.id}
            className={styles.viewTab}
            onClick={() => onSelect(view.id)}
            data-ui="ViewTabs.tabButton"
            data-id={view.id}
            data-layout={view.layout}
          >
            {nameOf(view)}
          </button>
        ))}
      </div>
      {editable && (
        <Popover
          open={menu === "view"}
          onOpenChange={(open) => setMenu(open ? "view" : null)}
          trigger="⋯"
          label={t("settings", { name: nameOf(active) })}
          dataUi="ViewTabs.settingsButton"
        >
          <button type="button" className={styles.viewMenuItem} onClick={() => run(() => onRename(active))} data-ui="ViewTabs.renameButton">
            {t("rename")}
          </button>
          {active.id !== MAIN_VIEW && (
            <label className={`${styles.check} ${styles.viewMenuField}`}>
              {t("layout")}
              <select
                className={styles.inlineSelect}
                value={active.layout}
                onChange={(e) => run(() => onLayout(active, e.target.value as ViewLayout))}
                data-ui="ViewTabs.layoutSelect"
              >
                {VIEW_LAYOUTS.map((layout) => (
                  <option key={layout} value={layout}>
                    {layoutName(layout)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className={styles.viewMenuItem}
            disabled={views.length >= MAX_VIEWS}
            onClick={() => run(() => onDuplicate(active))}
            data-ui="ViewTabs.duplicateButton"
          >
            {t("duplicate")}
          </button>
          <button type="button" className={styles.viewMenuItem} disabled={index <= 0} onClick={() => run(() => onMove(active, -1))} data-ui="ViewTabs.moveLeftButton">
            {t("moveLeft")}
          </button>
          <button
            type="button"
            className={styles.viewMenuItem}
            disabled={index >= views.length - 1}
            onClick={() => run(() => onMove(active, 1))}
            data-ui="ViewTabs.moveRightButton"
          >
            {t("moveRight")}
          </button>
          {active.id !== MAIN_VIEW && (
            <button type="button" className={`${styles.viewMenuItem} ${styles.dangerButton}`} onClick={() => run(() => onDelete(active))} data-ui="ViewTabs.deleteButton">
              {t("delete")}
            </button>
          )}
        </Popover>
      )}
      {editable && views.length < MAX_VIEWS && (
        <Popover open={menu === "add"} onOpenChange={(open) => setMenu(open ? "add" : null)} trigger={t("add")} dataUi="ViewTabs.addButton">
          <p className={styles.muted}>{t("addTitle")}</p>
          {VIEW_LAYOUTS.map((layout) => (
            <AddLayoutButton key={layout} layout={layout} name={layoutName(layout)} onAdd={() => run(() => onAdd(layout))} />
          ))}
        </Popover>
      )}
    </div>
  );
}

function AddLayoutButton({ layout, name, onAdd }: { layout: ViewLayout; name: string; onAdd: () => void }): ReactNode {
  const t = useTranslations("editor.childViews");
  return (
    <button type="button" className={styles.viewLayoutButton} onClick={onAdd} data-ui="ViewTabs.addLayoutButton" data-id={layout}>
      <span>{name}</span>
      <span className={styles.viewLayoutHint}>{t(`hints.${layout}`)}</span>
    </button>
  );
}
