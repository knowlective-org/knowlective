"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getUploadPolicy } from "@/app/(app)/actions";
import { loadImageEdit, saveImageEdit } from "@/app/(app)/pages/[pageId]/image-edit-actions";
import { Icon } from "@/components/icons";
import { showNotice } from "@/components/notice";
import { resolveAppUrl } from "@/lib/base-path";
import { fileIdOf } from "@/lib/file-url";
import { type ImageEdit, MAX_EDIT_PIXELS, emptyEdit } from "@/lib/image-edit";
import { UploadError, postFile } from "@/lib/upload-file";
import { blockLockOf } from "./block-lock";
import { canvasBlob, mosaicBase, renderEdit } from "./image-edit-draw";
import { ImageEditor } from "./image-editor";
import styles from "./image-editor.module.css";
import type { KnowlectiveEditor } from "./schema";

// Editing an image of the page (image-editor.tsx, lib/image-edit.ts): a
// button over an image block under the mouse, and "Edit image" in the block's
// ⋮⋮ menu (EDIT_IMAGE_EVENT, for keyboards and touch screens). For those who
// can edit the page, for the page's own attachments (not a picture from
// another site: it couldn't be read back from a canvas), not when the block
// is locked against changes. Saving uploads the edited image (and, with
// mosaics, the image they were baked into, which further edits are drawn on)
// as the page's attachments, records the edit (image-edit-actions.ts) and
// points the block at the edited image, keeping its size and caption.

export const EDIT_IMAGE_EVENT = "knowlective:edit-image";

const IMAGE_BLOCK = '[data-content-type="image"]';

type Open = { blockId: string; image: HTMLImageElement; source: string; initial: ImageEdit; type: string; name: string };

const OUTPUT_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" };

function editableUrl(editor: KnowlectiveEditor, blockId: string): string | null {
  const block = editor.getBlock(blockId);
  if (!block || block.type !== "image") return null;
  const url = (block.props as { url?: string }).url ?? "";
  return fileIdOf(url) ? url : null;
}

// Locked against changes: the block or one it's in (as the lock filter has it).
function lockedAgainstEdits(editor: KnowlectiveEditor, blockId: string): boolean {
  for (let block = editor.getBlock(blockId); block; block = editor.getParentBlock(block.id)) {
    if (blockLockOf(editor, block.id) === "edit") return true;
  }
  return false;
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  return image.decode().then(
    () => image,
    (e) => {
      URL.revokeObjectURL(image.src);
      throw e;
    },
  );
}

export function useImageEdit(editor: KnowlectiveEditor, pageId: string, readOnly: boolean): ReactNode {
  const t = useTranslations("editor.imageEdit");
  const [hover, setHover] = useState<{ blockId: string; top: number; right: number } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const start = useCallback(
    async (blockId: string) => {
      const url = editableUrl(editor, blockId);
      if (!url || busy) return;
      if (lockedAgainstEdits(editor, blockId)) {
        showNotice(t("locked"));
        return;
      }
      setBusy(true);
      try {
        const [policy, stored] = await Promise.all([
          getUploadPolicy().catch(() => ({ enabled: true, extensions: [] as string[] })),
          loadImageEdit(pageId, url),
        ]);
        if (!policy.enabled) {
          showNotice(t("uploadsOff"));
          return;
        }
        if ("error" in stored) {
          showNotice(stored.error);
          return;
        }
        const res = await fetch(resolveAppUrl(stored.source));
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const blob = await res.blob();
        const image = await loadImage(blob).catch(() => null);
        if (!image) {
          showNotice(t("unreadable"));
          return;
        }
        const w = image.naturalWidth;
        const h = image.naturalHeight;
        if (!w || !h || w * h > MAX_EDIT_PIXELS) {
          URL.revokeObjectURL(image.src);
          showNotice(t("tooLarge"));
          return;
        }
        const name = ((editor.getBlock(blockId)?.props as { name?: string } | undefined)?.name ?? "").replace(/\.[^.]*$/, "") || "image";
        const initial = stored.edit && stored.edit.w === w && stored.edit.h === h ? stored.edit : emptyEdit(w, h);
        setOpen({ blockId, image, source: stored.source, initial, type: OUTPUT_TYPES[blob.type] ? blob.type : "image/png", name });
        setHover(null);
      } catch (e) {
        console.warn("Opening the image editor failed", e);
        showNotice(t("openFailed"));
      } finally {
        setBusy(false);
      }
    },
    [editor, pageId, busy, t],
  );

  // The button over the image under the mouse.
  useEffect(() => {
    if (readOnly) return;
    let root: HTMLElement | undefined;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !(e.target instanceof Element)) return;
      const block = e.target.closest(IMAGE_BLOCK);
      const img = block?.querySelector<HTMLImageElement>("img.bn-visual-media");
      const blockId = block?.closest("[data-id]")?.getAttribute("data-id");
      if (!block || !img || !img.complete || !img.naturalWidth || !blockId || !editableUrl(editor, blockId)) return;
      clearTimeout(hideTimer.current);
      const rect = img.getBoundingClientRect();
      setHover((h) =>
        h?.blockId === blockId && h.top === rect.top && h.right === rect.right ? h : { blockId, top: rect.top, right: rect.right },
      );
    };
    const onLeave = (e: PointerEvent) => {
      const block = e.target instanceof Element ? e.target.closest(IMAGE_BLOCK) : null;
      if (block && e.relatedTarget instanceof Node && block.contains(e.relatedTarget)) return;
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setHover(null), 200);
    };
    const hide = () => setHover(null);
    const attach = () => {
      root?.removeEventListener("pointermove", onMove);
      root?.removeEventListener("pointerout", onLeave);
      root = editor.domElement;
      root?.addEventListener("pointermove", onMove);
      root?.addEventListener("pointerout", onLeave);
    };
    attach();
    const off = editor.onMount(attach);
    window.addEventListener("scroll", hide, true);
    return () => {
      off();
      root?.removeEventListener("pointermove", onMove);
      root?.removeEventListener("pointerout", onLeave);
      window.removeEventListener("scroll", hide, true);
      clearTimeout(hideTimer.current);
    };
  }, [editor, readOnly]);

  // "Edit image" in the ⋮⋮ menu.
  useEffect(() => {
    if (readOnly) return;
    const onEdit = (e: Event) => {
      const blockId = (e as CustomEvent<{ blockId?: string }>).detail?.blockId;
      if (typeof blockId === "string") void start(blockId);
    };
    window.addEventListener(EDIT_IMAGE_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_IMAGE_EVENT, onEdit);
  }, [readOnly, start]);

  const save = async (edit: ImageEdit): Promise<string | null> => {
    if (!open) return null;
    if (!editor.getBlock(open.blockId)) return t("blockGone");
    if (lockedAgainstEdits(editor, open.blockId)) return t("locked");
    const failed = t("saveFailed");
    const extension = OUTPUT_TYPES[open.type];
    const fileOf = (blob: Blob) => new File([blob], `${open.name}.${extension}`, { type: open.type });
    try {
      let source = open.source;
      let base: CanvasImageSource = open.image;
      let drawn = edit;
      if (edit.items.some((i) => i.kind === "mosaic")) {
        // Mosaics go into the image itself: what's under them isn't kept.
        const canvas = mosaicBase(open.image, edit);
        source = await postFile(pageId, fileOf(await canvasBlob(canvas, open.type)), failed);
        base = canvas;
        drawn = { ...edit, items: edit.items.filter((i) => i.kind !== "mosaic") };
      }
      const url = await postFile(pageId, fileOf(await canvasBlob(renderEdit(base, drawn), open.type)), failed);
      const recorded = await saveImageEdit(pageId, url, source, drawn);
      if (recorded.error) return recorded.error;
      editor.updateBlock(open.blockId, { props: { url } } as never);
      if (editableUrl(editor, open.blockId) !== url) return t("notApplied");
    } catch (e) {
      return e instanceof UploadError ? e.message : failed;
    }
    URL.revokeObjectURL(open.image.src);
    setOpen(null);
    return null;
  };

  const close = () => {
    if (open) URL.revokeObjectURL(open.image.src);
    setOpen(null);
  };

  return (
    <>
      {hover &&
        !open &&
        createPortal(
          <button
            type="button"
            className={styles.editButton}
            style={{ top: Math.max(8, hover.top + 8), left: hover.right - 8, transform: "translateX(-100%)" }}
            disabled={busy}
            onPointerEnter={() => clearTimeout(hideTimer.current)}
            onPointerLeave={() => {
              hideTimer.current = setTimeout(() => setHover(null), 200);
            }}
            onClick={() => void start(hover.blockId)}
            data-ui="ImageEditButton"
          >
            <Icon name="editImage" size={16} />
            {busy ? t("opening") : t("edit")}
          </button>,
          document.body,
        )}
      {open && <ImageEditor image={open.image} initial={open.initial} onSave={save} onClose={close} />}
    </>
  );
}
