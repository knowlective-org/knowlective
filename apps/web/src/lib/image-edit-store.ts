import { decrypt, encrypt, loadDataKey } from "shared";
import { prisma } from "@/lib/db";
import { fileIdOf, fileUrl } from "@/lib/file-url";
import { type ImageEdit, parseImageEdit } from "@/lib/image-edit";

// What was drawn on an edited image (lib/image-edit.ts), kept with the image
// the edit made (FileObject.editSourceId / editEnc): the editor opens it to
// edit again, from the image it was drawn on. Only for those who can edit
// the page ((app)/pages/[pageId]/image-edit-actions.ts); the document only
// holds the edited image's URL, so those who view the page don't get the
// image under it (what a mosaic covered was baked into that one too).
//
// A copy of the block on another page (lib/file-copy.ts) or another site
// (lib/page-transfer) gets the edited image only: edited there, it starts
// from it.

export const imageEditAad = (fileId: string) => `knowlective:image-edit:${fileId}`;

// How long after its upload an image can be recorded as an edit's result.
const RECORD_WITHIN_MS = 15 * 60 * 1000;

export type StoredEdit = { source: string; edit: ImageEdit | null };

// The image to edit for the image at `url` in the page: the one it was drawn
// on with what was drawn, or itself to start from. Null: not one of the
// page's attachments.
export async function loadEdit(pageId: string, url: string): Promise<StoredEdit | null> {
  const fileId = fileIdOf(url);
  if (!fileId) return null;
  const file = await prisma.fileObject.findUnique({
    where: { id: fileId },
    select: { pageId: true, editSourceId: true, editEnc: true },
  });
  if (!file || file.pageId !== pageId) return null;
  if (file.editSourceId && file.editEnc) {
    const source = await prisma.fileObject.findUnique({ where: { id: file.editSourceId }, select: { pageId: true } });
    if (source?.pageId === pageId) {
      const json = decrypt(await loadDataKey(prisma), file.editEnc, imageEditAad(fileId)).toString("utf8");
      const edit = parseImageEdit(JSON.parse(json));
      if (edit) return { source: fileUrl(file.editSourceId), edit };
    }
  }
  return { source: fileUrl(fileId), edit: null };
}

export type RecordResult = "ok" | "badEdit" | "badFile";

// Records that the image at `resultUrl`, just uploaded by the user on the
// page, is `edit` drawn on the image at `sourceUrl` (one of the page's).
export async function recordEdit(
  userId: string,
  pageId: string,
  resultUrl: string,
  sourceUrl: string,
  raw: unknown,
): Promise<RecordResult> {
  const edit = parseImageEdit(raw);
  if (!edit) return "badEdit";
  const resultId = fileIdOf(resultUrl);
  const sourceId = fileIdOf(sourceUrl);
  if (!resultId || !sourceId || resultId === sourceId) return "badFile";
  const [result, source] = await Promise.all([
    prisma.fileObject.findUnique({
      where: { id: resultId },
      select: { pageId: true, uploadedById: true, createdAt: true, editSourceId: true, mimeType: true },
    }),
    prisma.fileObject.findUnique({ where: { id: sourceId }, select: { pageId: true, mimeType: true } }),
  ]);
  if (
    !result ||
    !source ||
    result.pageId !== pageId ||
    source.pageId !== pageId ||
    result.uploadedById !== userId ||
    result.editSourceId !== null ||
    !result.mimeType.startsWith("image/") ||
    !source.mimeType.startsWith("image/") ||
    Date.now() - result.createdAt.getTime() > RECORD_WITHIN_MS
  ) {
    return "badFile";
  }
  const sealed = encrypt(await loadDataKey(prisma), Buffer.from(JSON.stringify(edit), "utf8"), imageEditAad(resultId));
  await prisma.fileObject.update({
    where: { id: resultId },
    data: { editSourceId: sourceId, editEnc: Uint8Array.from(sealed) },
  });
  return "ok";
}
