"use server";

import { randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";
import { canEditPage, decrypt, encrypt, getUsersWithPageAccess, loadDataKey } from "shared";
import { getPageAccess } from "@/lib/page-access";
import { prisma } from "@/lib/db";
import { getCurrentUser, requireUser } from "@/lib/auth/session";
import { notifyChildrenChanged } from "@/lib/collab-events";
import { currentPageState } from "@/lib/api/page-content";
import { hasChildViewBlock } from "@/lib/child-view-blocks";
import { childTableFor, visibleTreeOf } from "@/lib/child-table";
import { assignAutoNumbers } from "@/lib/auto-number";
import {
  MAX_COLUMNS,
  isTypedIn,
  normalizeColumnName,
  normalizeOptions,
  openColumn,
  sealColumnName,
  sealOptions,
  sealValue,
  validateValue,
} from "@/lib/page-properties";
import { OPTION_COLORS, PROPERTY_TYPES } from "@/lib/page-property-types";
import { EMPTY_VIEW, isEmptyView, normalizeView, type TableView } from "@/lib/table-view";
import { isBlockId } from "@/lib/chat";
import { type GridView, normalizeGridView } from "@/components/editor/grid-filter";
import { MAX_GRID_ROWS } from "@/components/editor/grid-table-config";
import { insertChildPage } from "@/lib/page-create";
import { normalizeTitle } from "@/lib/page-title";
import { MAX_PAGE_DEPTH } from "shared";
import type {
  ChildPageItem,
  ChildTableData,
  PageProperties,
  PropertyType,
  SelectOption,
} from "@/lib/page-property-types";

// Data for the editor's child-page blocks (child page list / child page table).
// Only pages the caller can open are returned; unknown and forbidden ids get
// the same answer. Every change notifies the parent page's collaborators
// (lib/collab-events.ts) so their blocks refetch.

type Result = { error?: string };
const notAllowed = async () => (await getTranslations("pageErrors"))("notAllowed");

// Every visible page below `pageId` that is reached through visible pages,
// in creation order. The block decides how many levels to show.
export async function loadChildPages(pageId: string): Promise<ChildPageItem[] | null> {
  // Shown on public pages too.
  const user = await getCurrentUser();
  const tree = await visibleTreeOf(user?.id ?? null, pageId);
  if (!tree) return null;
  const below = new Set([pageId]);
  const result: Omit<ChildPageItem, "updatedAt" | "createdAt">[] = [];
  // Creation order puts parents first except after moves; loop until stable.
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of tree.pages) {
      if (p.parentId && below.has(p.parentId) && !below.has(p.id)) {
        below.add(p.id);
        result.push({ id: p.id, parentId: p.parentId, title: p.title, icon: p.icon });
        changed = true;
      }
    }
  }
  const times = await prisma.page.findMany({
    where: { id: { in: result.map((p) => p.id) } },
    select: { id: true, updatedAt: true, createdAt: true },
  });
  const time = new Map(times.map((t) => [t.id, t]));
  return result.map((p) => ({
    ...p,
    updatedAt: time.get(p.id)?.updatedAt.toISOString() ?? "",
    createdAt: time.get(p.id)?.createdAt.toISOString() ?? "",
  }));
}

// A column of `parentId`'s table changed: its page and every child page
// (each shows its values under its title) refetch.
async function notifyTable(parentId: string) {
  notifyChildrenChanged(parentId);
  const children = await prisma.page.findMany({ where: { parentId }, select: { id: true } });
  for (const c of children) notifyChildrenChanged(c.id);
}

export async function loadChildTable(pageId: string): Promise<ChildTableData | null> {
  // Shown on public pages too, without anyone's name (lib/child-table.ts).
  const user = await getCurrentUser();
  return childTableFor(user?.id ?? null, pageId);
}

// For a child page calendar: slides have no place on one.
export async function loadCalendarTable(pageId: string): Promise<ChildTableData | null> {
  const user = await getCurrentUser();
  const data = await childTableFor(user?.id ?? null, pageId);
  return data?.presentation ? null : data;
}

// The page's values in its parent's child page table, for the properties
// shown under its title: null when the parent has no columns, or the caller
// can't open the parent (the columns are the parent's).
export async function loadPageProperties(pageId: string): Promise<PageProperties | null> {
  if (typeof pageId !== "string") return null;
  const page = await prisma.page.findUnique({ where: { id: pageId }, select: { parentId: true } });
  if (!page?.parentId) return null;
  // Checks access to the parent (and returns only visible children).
  const data = await loadChildTable(page.parentId);
  const row = data?.rows.find((r) => r.id === pageId);
  if (!data || !row || data.columns.length === 0) return null;
  // Only while the parent shows its child pages with their columns (a table,
  // board or calendar block), or a page's linked view does
  // (lib/linked-views.ts): not for columns left from one taken away.
  const linked = await prisma.pageLinkedView.findFirst({
    where: { sourceId: page.parentId, page: { deletedAt: null } },
    select: { pageId: true },
  });
  if (!linked) {
    const parentState = await currentPageState(page.parentId);
    if (!parentState || !hasChildViewBlock(parentState)) return null;
  }
  return { columns: data.columns, row, assignees: data.assignees, userNames: data.userNames };
}

// A column definition the caller may change (EDIT on the page it belongs to).
async function editableColumn(userId: string, defId: unknown) {
  if (typeof defId !== "string") return null;
  const def = await prisma.pagePropertyDef.findUnique({ where: { id: defId } });
  if (!def) return null;
  const access = await getPageAccess(prisma, userId, def.pageId);
  return canEditPage(access) ? def : null;
}

export async function addColumn(pageId: string, rawName: string, type: PropertyType): Promise<Result & { id?: string }> {
  const user = await requireUser();
  const access = typeof pageId === "string" ? await getPageAccess(prisma, user.id, pageId) : null;
  if (!canEditPage(access)) return { error: await notAllowed() };
  const name = normalizeColumnName(rawName);
  const t = await getTranslations("childPages");
  if (!name) return { error: t("columnName") };
  if (!PROPERTY_TYPES.includes(type)) return { error: t("columnType") };
  const existing = await prisma.pagePropertyDef.aggregate({ where: { pageId }, _count: true, _max: { position: true } });
  if (existing._count >= MAX_COLUMNS) return { error: t("tooManyColumns", { max: MAX_COLUMNS }) };

  const id = randomUUID();
  const key = await loadDataKey(prisma);
  await prisma.pagePropertyDef.create({
    data: {
      id,
      pageId,
      type,
      name: sealColumnName(key, id, name),
      options: type === "SELECT" ? sealOptions(key, id, []) : null,
      position: (existing._max.position ?? -1) + 1,
    },
  });
  // The pages already there are numbered now, in their order.
  if (type === "AUTO_NUMBER") await assignAutoNumbers(pageId);
  await notifyTable(pageId);
  return { id };
}

// The column a child page board starts with when the page has no select
// column yet: a status column, with three options to group the cards by.

export async function addStatusColumn(pageId: string): Promise<{ id: string } | { error: string }> {
  const user = await requireUser();
  const access = typeof pageId === "string" ? await getPageAccess(prisma, user.id, pageId) : null;
  if (!canEditPage(access)) return { error: await notAllowed() };
  const existing = await prisma.pagePropertyDef.aggregate({ where: { pageId }, _count: true, _max: { position: true } });
  const t = await getTranslations("childPages");
  if (existing._count >= MAX_COLUMNS) return { error: t("tooManyColumns", { max: MAX_COLUMNS }) };
  // Named in the language of whoever adds it (it's the page's data from then on).
  const DEFAULT_STATUS = {
    name: t("defaultStatus"),
    options: [t("defaultStatusOptions.todo"), t("defaultStatusOptions.doing"), t("defaultStatusOptions.done")],
  };

  const id = randomUUID();
  const key = await loadDataKey(prisma);
  const options = DEFAULT_STATUS.options.map((name, i) => ({
    id: randomUUID(),
    name,
    color: OPTION_COLORS[(i * 2 + 1) % OPTION_COLORS.length],
  }));
  await prisma.pagePropertyDef.create({
    data: {
      id,
      pageId,
      type: "SELECT",
      name: sealColumnName(key, id, DEFAULT_STATUS.name),
      options: sealOptions(key, id, options),
      position: (existing._max.position ?? -1) + 1,
    },
  });
  await notifyTable(pageId);
  return { id };
}

// The column a child page calendar starts with when the page has no date
// column yet: "Date", named in the language of whoever adds it ("End date"
// for a Gantt chart's ends). A calendar or timeline view added to a child
// page table makes its own "Start" and "End" (`purpose`), by the day (DATE)
// or with the time of day (DATETIME), as whoever adds it chose.
const DATE_COLUMN_NAMES = { date: "defaultDate", end: "defaultEndDate", start: "defaultStart", finish: "defaultEnd" } as const;

export async function addDateColumn(
  pageId: string,
  purpose: keyof typeof DATE_COLUMN_NAMES = "date",
  type: "DATE" | "DATETIME" = "DATE",
): Promise<{ id: string } | { error: string }> {
  const user = await requireUser();
  const access = typeof pageId === "string" ? await getPageAccess(prisma, user.id, pageId) : null;
  if (!canEditPage(access)) return { error: await notAllowed() };
  if (!Object.hasOwn(DATE_COLUMN_NAMES, purpose ?? "date") || (type !== "DATE" && type !== "DATETIME")) {
    return { error: (await getTranslations("childPages"))("columnType") };
  }
  const existing = await prisma.pagePropertyDef.aggregate({ where: { pageId }, _count: true, _max: { position: true } });
  const t = await getTranslations("childPages");
  if (existing._count >= MAX_COLUMNS) return { error: t("tooManyColumns", { max: MAX_COLUMNS }) };
  const id = randomUUID();
  const key = await loadDataKey(prisma);
  await prisma.pagePropertyDef.create({
    data: {
      id,
      pageId,
      type,
      name: sealColumnName(key, id, t(DATE_COLUMN_NAMES[purpose ?? "date"])),
      options: null,
      position: (existing._max.position ?? -1) + 1,
    },
  });
  await notifyTable(pageId);
  return { id };
}

export async function renameColumn(defId: string, rawName: string): Promise<Result> {
  const user = await requireUser();
  const def = await editableColumn(user.id, defId);
  if (!def) return { error: await notAllowed() };
  const name = normalizeColumnName(rawName);
  if (!name) return { error: (await getTranslations("childPages"))("columnName") };
  const key = await loadDataKey(prisma);
  await prisma.pagePropertyDef.update({ where: { id: def.id }, data: { name: sealColumnName(key, def.id, name) } });
  await notifyTable(def.pageId);
  return {};
}

export async function setColumnOptions(defId: string, rawOptions: SelectOption[]): Promise<Result> {
  const user = await requireUser();
  const def = await editableColumn(user.id, defId);
  if (!def || def.type !== "SELECT") return { error: await notAllowed() };
  const options = normalizeOptions(rawOptions);
  if (!options) return { error: (await getTranslations("childPages"))("options") };
  const key = await loadDataKey(prisma);
  await prisma.pagePropertyDef.update({ where: { id: def.id }, data: { options: sealOptions(key, def.id, options) } });
  await notifyTable(def.pageId);
  return {};
}

// Also deletes every value in the column.
export async function deleteColumn(defId: string): Promise<Result> {
  const user = await requireUser();
  const def = await editableColumn(user.id, defId);
  if (!def) return { error: await notAllowed() };
  await prisma.pagePropertyDef.delete({ where: { id: def.id } });
  await notifyTable(def.pageId);
  return {};
}

// Sets one cell; "" clears it. Needs EDIT on the child page itself, and
// counts as an edit of it ("updated at" / "updated by").
export async function setCellValue(childId: string, defId: string, value: string): Promise<Result> {
  const user = await requireUser();
  if (typeof childId !== "string" || typeof defId !== "string" || typeof value !== "string") {
    return { error: await notAllowed() };
  }
  const [access, child, def] = await Promise.all([
    getPageAccess(prisma, user.id, childId),
    prisma.page.findUnique({ where: { id: childId }, select: { parentId: true } }),
    prisma.pagePropertyDef.findUnique({ where: { id: defId } }),
  ]);
  if (!canEditPage(access) || !child || !def || def.pageId !== child.parentId) {
    return { error: await notAllowed() };
  }
  const key = await loadDataKey(prisma);
  const column = openColumn(key, def);
  if (!isTypedIn(column)) return { error: (await getTranslations("childPages"))("value") };
  const trimmed = column.type === "TEXT" || column.type === "LONG_TEXT" ? value.trim() : value;
  const assignees = column.type === "USER" && trimmed ? await getUsersWithPageAccess(prisma, def.pageId) : [];
  if (!validateValue(column, trimmed, (id) => assignees.some((u) => u.id === id))) {
    return { error: (await getTranslations("childPages"))("value") };
  }

  await prisma.$transaction([
    trimmed === ""
      ? prisma.pagePropertyValue.deleteMany({ where: { pageId: childId, defId } })
      : prisma.pagePropertyValue.upsert({
          where: { pageId_defId: { pageId: childId, defId } },
          create: { pageId: childId, defId, value: sealValue(key, childId, defId, trimmed) },
          update: { value: sealValue(key, childId, defId, trimmed) },
        }),
    prisma.page.update({ where: { id: childId }, data: { updatedAt: new Date(), updatedById: user.id } }),
  ]);
  notifyChildrenChanged(def.pageId);
  // The child page shows its values under its title (loadPageProperties()).
  notifyChildrenChanged(childId);
  return {};
}

// A paste into the child page table this big at most (cells).
const MAX_CELL_CHANGES = 2000;

// Many cells at once (a paste into the child page table:
// lib/child-table-paste.ts), each one checked as setCellValue() checks it;
// those that pass are written together (the last value for a cell counts),
// each child page counted as edited. `failed`: how many didn't pass (not
// allowed: no EDIT, locked, a column that isn't its parent's; or not a value
// of the column). An error when none did.
export async function setCellValues(raw: unknown): Promise<{ error?: string; failed?: number }> {
  const user = await requireUser();
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CELL_CHANGES) return { error: await notAllowed() };
  const changes: { pageId: string; columnId: string; value: string }[] = [];
  for (const item of raw) {
    const { pageId, columnId, value } = (item ?? {}) as Record<string, unknown>;
    if (typeof pageId !== "string" || typeof columnId !== "string" || typeof value !== "string") return { error: await notAllowed() };
    changes.push({ pageId, columnId, value });
  }

  const childIds = [...new Set(changes.map((c) => c.pageId))];
  const defIds = [...new Set(changes.map((c) => c.columnId))];
  const [accesses, children, defs] = await Promise.all([
    Promise.all(childIds.map(async (id) => [id, canEditPage(await getPageAccess(prisma, user.id, id))] as const)),
    prisma.page.findMany({ where: { id: { in: childIds } }, select: { id: true, parentId: true } }),
    prisma.pagePropertyDef.findMany({ where: { id: { in: defIds } } }),
  ]);
  const editable = new Map(accesses);
  const parentOf = new Map(children.map((c) => [c.id, c.parentId]));
  const key = await loadDataKey(prisma);
  const columns = new Map(defs.map((d) => [d.id, { def: d, column: openColumn(key, d) }]));
  const people = new Map<string, Set<string>>();
  const peopleOf = async (pageId: string) => {
    let ids = people.get(pageId);
    if (!ids) {
      ids = new Set((await getUsersWithPageAccess(prisma, pageId)).map((u) => u.id));
      people.set(pageId, ids);
    }
    return ids;
  };

  let denied = 0;
  let invalid = 0;
  const writes = new Map<string, { pageId: string; columnId: string; value: string; parentId: string }>();
  for (const change of changes) {
    const entry = columns.get(change.columnId);
    if (!editable.get(change.pageId) || !entry || entry.def.pageId !== parentOf.get(change.pageId)) {
      denied++;
      continue;
    }
    const { column, def } = entry;
    const value = column.type === "TEXT" || column.type === "LONG_TEXT" ? change.value.trim() : change.value;
    const users = column.type === "USER" && value ? await peopleOf(def.pageId) : null;
    if (!isTypedIn(column) || !validateValue(column, value, (id) => !!users?.has(id))) {
      invalid++;
      continue;
    }
    writes.set(`${change.pageId}:${change.columnId}`, { ...change, value, parentId: def.pageId });
  }
  if (writes.size === 0) {
    return { error: denied > 0 ? await notAllowed() : (await getTranslations("childPages"))("value") };
  }

  const written = [...writes.values()];
  const pages = [...new Set(written.map((w) => w.pageId))];
  await prisma.$transaction([
    ...written.map(({ pageId, columnId, value }) =>
      value === ""
        ? prisma.pagePropertyValue.deleteMany({ where: { pageId, defId: columnId } })
        : prisma.pagePropertyValue.upsert({
            where: { pageId_defId: { pageId, defId: columnId } },
            create: { pageId, defId: columnId, value: sealValue(key, pageId, columnId, value) },
            update: { value: sealValue(key, pageId, columnId, value) },
          }),
    ),
    prisma.page.updateMany({ where: { id: { in: pages } }, data: { updatedAt: new Date(), updatedById: user.id } }),
  ]);
  for (const parent of new Set(written.map((w) => w.parentId))) notifyChildrenChanged(parent);
  // The child pages show their values under their titles (loadPageProperties()).
  for (const page of pages) notifyChildrenChanged(page);
  return { failed: denied + invalid };
}


// A person's own filters and sort for one table block (lib/table-view.ts; an
// extended table's filter: components/editor/grid-filter.ts), kept on their
// account. Someone not logged in keeps theirs on the screen
// only (null here).
const viewAad = (userId: string, pageId: string, blockId: string) => `knowlective:table-view:${userId}:${pageId}:${blockId}`;

// What's saved for the block, as it was saved (undefined: nothing); null for
// someone not logged in, or a page they can't open.
async function readView(pageId: string, blockId: string): Promise<{ saved: unknown } | null> {
  // Called on public pages too; nothing is kept for someone not logged in.
  const user = await getCurrentUser();
  if (!user || typeof pageId !== "string" || !isBlockId(blockId)) return null;
  if (!(await getPageAccess(prisma, user.id, pageId))) return null;
  const row = await prisma.tableViewPref.findUnique({ where: { userId_pageId_blockId: { userId: user.id, pageId, blockId } } });
  if (!row) return { saved: undefined };
  const key = await loadDataKey(prisma);
  try {
    return { saved: JSON.parse(decrypt(key, row.viewEnc, viewAad(user.id, pageId, blockId)).toString("utf8")) };
  } catch {
    return { saved: undefined };
  }
}

// `checked`: the view, checked by the caller (null: none kept any more).
async function writeView(pageId: string, blockId: string, checked: TableView | GridView | null): Promise<Result> {
  const user = await requireUser();
  if (typeof pageId !== "string" || !isBlockId(blockId)) return { error: await notAllowed() };
  if (!(await getPageAccess(prisma, user.id, pageId))) return { error: await notAllowed() };
  if (checked === null) {
    await prisma.tableViewPref.deleteMany({ where: { userId: user.id, pageId, blockId } });
    return {};
  }
  const where = { userId_pageId_blockId: { userId: user.id, pageId, blockId } };
  const key = await loadDataKey(prisma);
  const viewEnc = Uint8Array.from(encrypt(key, Buffer.from(JSON.stringify(checked), "utf8"), viewAad(user.id, pageId, blockId)));
  await prisma.tableViewPref.upsert({ where, create: { userId: user.id, pageId, blockId, viewEnc }, update: { viewEnc } });
  return {};
}

export async function loadTableView(pageId: string, blockId: string): Promise<TableView | null> {
  const found = await readView(pageId, blockId);
  return found && (normalizeView(found.saved) ?? EMPTY_VIEW);
}

// `raw` null (or an empty view): back to the table's own view.
export async function saveTableView(pageId: string, blockId: string, raw: unknown): Promise<Result> {
  const view = raw === null ? EMPTY_VIEW : normalizeView(raw);
  if (!view) return { error: await notAllowed() };
  return writeView(pageId, blockId, isEmptyView(view) ? null : view);
}

// An extended table's filter. `view` null: none of one's own (everyone's
// applies). null as a whole: nothing is kept (as loadTableView()).
export async function loadGridView(pageId: string, tableId: string): Promise<{ view: GridView | null } | null> {
  const found = await readView(pageId, tableId);
  return found && { view: normalizeGridView(found.saved) };
}

export async function saveGridView(pageId: string, tableId: string, raw: unknown): Promise<Result> {
  const view = raw === null ? null : normalizeGridView(raw);
  if (raw !== null && !view) return { error: await notAllowed() };
  return writeView(pageId, tableId, view);
}

// An extended table made a child page table (components/editor/
// grid-to-child-table.ts plans it in the browser): its body rows become
// child pages of `pageId` with these titles, its columns new columns of the
// page, with the rows' values. All checked here as any change of a column or
// value is: EDIT on the page (unlocked), the columns' names and options, each
// value against its column (a person who can open the page, a sealed masked
// value). The pages are made first: if the first can't be, nothing is done.
// The browser then puts a child page table in the extended table's place.
export async function convertGridToChildTable(
  pageId: string,
  raw: unknown,
): Promise<{ error: string } | { columnIds: string[]; pageIds: string[]; failed: number }> {
  const user = await requireUser();
  const access = typeof pageId === "string" ? await getPageAccess(prisma, user.id, pageId) : null;
  if (!canEditPage(access)) return { error: await notAllowed() };
  const t = await getTranslations("childPages");

  const input = (raw ?? {}) as { columns?: unknown; rows?: unknown };
  if (!Array.isArray(input.columns) || !Array.isArray(input.rows) || input.rows.length > MAX_GRID_ROWS) return { error: await notAllowed() };
  const columns: { name: string; type: PropertyType; options: SelectOption[] }[] = [];
  for (const c of input.columns) {
    const { name, type, options } = (c ?? {}) as Record<string, unknown>;
    const clean = normalizeColumnName(name);
    if (!clean) return { error: t("columnName") };
    if (!PROPERTY_TYPES.includes(type as PropertyType)) return { error: t("columnType") };
    const opts = type === "SELECT" ? normalizeOptions(options) : [];
    if (!opts) return { error: t("options") };
    columns.push({ name: clean, type: type as PropertyType, options: opts });
  }
  const rows: { title: string; values: string[] }[] = [];
  for (const r of input.rows) {
    const { title, values } = (r ?? {}) as Record<string, unknown>;
    if (typeof title !== "string" || !Array.isArray(values) || values.length !== columns.length || values.some((v) => typeof v !== "string")) {
      return { error: await notAllowed() };
    }
    rows.push({ title: normalizeTitle(title), values: values as string[] });
  }
  const existing = await prisma.pagePropertyDef.aggregate({ where: { pageId }, _count: true, _max: { position: true } });
  if (existing._count + columns.length > MAX_COLUMNS) return { error: t("tooManyColumns", { max: MAX_COLUMNS }) };

  // The pages, in the table's order (each goes last among its siblings).
  const pageIds: string[] = [];
  for (const row of rows) {
    const result = await insertChildPage(user.id, pageId, row.title);
    if ("error" in result) {
      if (pageIds.length > 0) break;
      const errors = await getTranslations("pageErrors");
      if (result.error === "lockedWithChildren") return { error: errors("lockedWithChildren") };
      if (result.error === "tooDeep") return { error: errors("tooDeep", { max: MAX_PAGE_DEPTH }) };
      return { error: errors("cannotCreateHere") };
    }
    pageIds.push(result.id);
  }

  const key = await loadDataKey(prisma);
  const defs = columns.map((c) => ({ ...c, id: randomUUID() }));
  const people = defs.some((d) => d.type === "USER") ? new Set((await getUsersWithPageAccess(prisma, pageId)).map((u) => u.id)) : new Set<string>();
  const values: { pageId: string; defId: string; value: ReturnType<typeof sealValue> }[] = [];
  let failed = 0;
  pageIds.forEach((childId, r) => {
    defs.forEach((def, c) => {
      const value = rows[r].values[c];
      if (value === "") return;
      if (!validateValue({ id: def.id, type: def.type, name: def.name, options: def.options }, value, (id) => people.has(id))) {
        failed++;
        return;
      }
      values.push({ pageId: childId, defId: def.id, value: sealValue(key, childId, def.id, value) });
    });
  });
  const start = (existing._max.position ?? -1) + 1;
  await prisma.$transaction([
    prisma.pagePropertyDef.createMany({
      data: defs.map((d, i) => ({
        id: d.id,
        pageId,
        type: d.type,
        name: sealColumnName(key, d.id, d.name),
        options: d.type === "SELECT" ? sealOptions(key, d.id, d.options) : null,
        position: start + i,
      })),
    }),
    prisma.pagePropertyValue.createMany({ data: values }),
  ]);
  await notifyTable(pageId);
  return { columnIds: defs.map((d) => d.id), pageIds, failed: failed + rows.length - pageIds.length };
}
