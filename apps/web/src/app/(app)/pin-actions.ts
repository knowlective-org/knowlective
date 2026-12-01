"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/db";
import { getPageAccess } from "@/lib/page-access";
import { requireUser } from "@/lib/auth/session";
import { MAX_PINNED_PAGES, isPageId, reorderPins, withPin } from "@/lib/pinned-pages";

// The pages pinned in the user's own sidebar (User.pinnedPageIds). It changes
// nothing for anyone else, and what's shown is only what the user can open
// now (lib/sidebar-data.ts).

type Result = { error?: string };

// Changes the saved list with its row locked, so two changes at once (two
// tabs) don't undo each other. False: `change` refused, nothing saved.
async function changePins(userId: string, change: (pinned: string[]) => string[] | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const { pinnedPageIds } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { pinnedPageIds: true } });
    const next = change(pinnedPageIds);
    if (next === null) return false;
    await tx.user.update({ where: { id: userId }, data: { pinnedPageIds: next } });
    return true;
  });
}

// Pins a page the user can open (last), or unpins one.
export async function setPagePin(pageId: string, pin: boolean): Promise<Result> {
  const user = await requireUser();
  const t = await getTranslations("pins");
  if (!isPageId(pageId) || typeof pin !== "boolean") return { error: t("failed") };
  if (pin) {
    const [access, page] = await Promise.all([
      getPageAccess(prisma, user.id, pageId),
      prisma.page.findUnique({ where: { id: pageId }, select: { kind: true } }),
    ]);
    // (A shortcut's target is pinned instead; a slide isn't in the sidebar.)
    if (!access || !page || page.kind === "SHORTCUT" || page.kind === "SLIDE") return { error: t("failed") };
  }
  const saved = await changePins(user.id, (pinned) => {
    const next = withPin(pinned, pageId, pin);
    return pin && next.length > MAX_PINNED_PAGES ? null : next;
  });
  if (!saved) return { error: t("tooMany", { max: MAX_PINNED_PAGES }) };
  // The sidebar is on every screen; this one's comes with the response.
  revalidatePath("/", "layout");
  return {};
}

// The pinned pages shown, in their new order.
export async function savePinOrder(pageIds: string[]): Promise<Result> {
  const user = await requireUser();
  if (!Array.isArray(pageIds) || pageIds.length > MAX_PINNED_PAGES || !pageIds.every(isPageId)) {
    return { error: (await getTranslations("pins"))("failed") };
  }
  await changePins(user.id, (pinned) => reorderPins(pinned, pageIds));
  revalidatePath("/", "layout");
  return {};
}
