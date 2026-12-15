import { PAGE_ORDER, loadDataKey } from "shared";
import { prisma } from "@/lib/db";
import { openValue, sealValue } from "@/lib/page-properties";
import { AUTO_NUMBER_VALUE } from "@/lib/page-property-types";
import { nextAutoNumbers } from "@/lib/auto-number-plan";

// The AUTO_NUMBER columns of a child page table (PropertyType AUTO_NUMBER):
// each child page gets the next number once, like a database's
// auto_increment, and keeps it (moved away and back, put in the trash and
// restored). Numbers aren't reused: the next is one more than the highest
// ever given in the column, which counts the values of pages that have
// since left (a value stays with the page it was given to).
//
// Given when the column is added (the pages already there, in their order)
// and whenever the table is read (childTableFor()) and a page has none yet:
// so pages made, moved in or copied in by any way (the editor, the API,
// MCP, a copy of pages) get theirs without each of those knowing about it.

// Gives a number to every child page of `parentId` that has none in one of
// its AUTO_NUMBER columns. Returns whether any were given. Two callers at
// once don't give the same number: each column's row is locked while its
// numbers are worked out and written.
export async function assignAutoNumbers(parentId: string): Promise<boolean> {
  const defs = await prisma.pagePropertyDef.findMany({ where: { pageId: parentId, type: "AUTO_NUMBER" }, select: { id: true } });
  if (defs.length === 0) return false;
  const key = await loadDataKey(prisma);
  let given = false;
  for (const def of defs) {
    const wrote = await prisma.$transaction(async (tx) => {
      // The column may have just been deleted: then there's nothing to lock.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "PagePropertyDef" WHERE "id" = ${def.id} FOR UPDATE`;
      if (locked.length === 0) return false;
      const [children, values] = await Promise.all([
        // Shortcuts hold no values (lib/child-table.ts leaves them out). Pages
        // in the trash get theirs too: they come back with it.
        tx.page.findMany({ where: { parentId, kind: { not: "SHORTCUT" } }, orderBy: PAGE_ORDER, select: { id: true } }),
        tx.pagePropertyValue.findMany({ where: { defId: def.id } }),
      ]);
      const taken = values.map((v) => {
        const text = openValue(key, v);
        return { pageId: v.pageId, number: AUTO_NUMBER_VALUE.test(text) ? Number(text) : null };
      });
      const plan = nextAutoNumbers(
        children.map((c) => c.id),
        taken,
      );
      if (plan.length === 0) return false;
      // A value that isn't a number (none should be) is replaced.
      await tx.pagePropertyValue.deleteMany({ where: { defId: def.id, pageId: { in: plan.map((p) => p.pageId) } } });
      await tx.pagePropertyValue.createMany({
        data: plan.map((p) => ({ pageId: p.pageId, defId: def.id, value: sealValue(key, p.pageId, def.id, String(p.number)) })),
      });
      return true;
    });
    given ||= wrote;
  }
  return given;
}
