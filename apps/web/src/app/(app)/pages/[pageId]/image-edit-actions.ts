"use server";

import { getTranslations } from "next-intl/server";
import { canEditPage } from "shared";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { loadEdit, recordEdit, type StoredEdit } from "@/lib/image-edit-store";
import { getPageAccess } from "@/lib/page-access";

// Editing an image in a page (components/editor/image-editor.tsx,
// lib/image-edit-store.ts): for those who can edit the page (EDIT, not
// locked). The edited image itself is uploaded as any attachment
// (POST /api/files); these read and record what was drawn on it.

async function editablePage(pageId: unknown): Promise<{ userId: string; pageId: string } | null> {
  const user = await getCurrentUser();
  if (!user || typeof pageId !== "string") return null;
  const access = await getPageAccess(prisma, user.id, pageId);
  return access && canEditPage(access) ? { userId: user.id, pageId } : null;
}

export async function loadImageEdit(pageId: string, url: string): Promise<StoredEdit | { error: string }> {
  const t = await getTranslations("editor.imageEdit");
  const page = await editablePage(pageId);
  if (!page) return { error: t("notAllowed") };
  if (typeof url !== "string") return { error: t("notThisPage") };
  return (await loadEdit(page.pageId, url)) ?? { error: t("notThisPage") };
}

export async function saveImageEdit(
  pageId: string,
  resultUrl: string,
  sourceUrl: string,
  edit: unknown,
): Promise<{ error?: string }> {
  const t = await getTranslations("editor.imageEdit");
  const page = await editablePage(pageId);
  if (!page) return { error: t("notAllowed") };
  if (typeof resultUrl !== "string" || typeof sourceUrl !== "string") return { error: t("saveFailed") };
  const result = await recordEdit(page.userId, page.pageId, resultUrl, sourceUrl, edit);
  return result === "ok" ? {} : { error: t("saveFailed") };
}
