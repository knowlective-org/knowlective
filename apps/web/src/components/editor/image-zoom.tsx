"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ImageLightbox, type LightboxImage } from "@/components/image-lightbox";

// A click on an image in the page's text (BlockNote's image blocks, those in
// a masonry or an extended table's cell too) shows it over the whole window
// (components/image-lightbox.tsx, as the chat's images), with ← → going
// through the page's other images. In the editor that can be written in the
// click still selects the block as well (its toolbar is there once the
// lightbox is closed). The resize handles are beside the image, not on it,
// so resizing doesn't open it.

const IMAGES = '[data-content-type="image"] img.bn-visual-media';

function pageImages(root: HTMLElement): { images: LightboxImage[]; elements: HTMLImageElement[] } {
  const elements = Array.from(root.querySelectorAll<HTMLImageElement>(IMAGES)).filter((img) => img.currentSrc || img.src);
  const images = elements.map((img, i) => ({
    // The block's id, or the position (a block being drawn has none yet).
    id: `${img.closest("[data-id]")?.getAttribute("data-id") ?? ""}#${i}`,
    url: img.currentSrc || img.src,
    name: img.alt,
  }));
  return { images, elements };
}

export function useImageZoom(editor: {
  domElement: HTMLElement | undefined;
  onMount: (cb: () => void) => () => void;
}): ReactNode {
  const [open, setOpen] = useState<{ images: LightboxImage[]; current: string } | null>(null);

  useEffect(() => {
    let root: HTMLElement | undefined;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !root) return;
      const target = e.target;
      if (!(target instanceof HTMLImageElement) || !target.matches(IMAGES)) return;
      const { images, elements } = pageImages(root);
      const at = elements.indexOf(target);
      if (at < 0) return;
      setOpen({ images, current: images[at].id });
    };
    const start = () => {
      root?.removeEventListener("click", onClick);
      root = editor.domElement;
      root?.addEventListener("click", onClick);
    };
    start();
    const off = editor.onMount(start);
    return () => {
      off();
      root?.removeEventListener("click", onClick);
    };
  }, [editor]);

  if (!open) return null;
  return (
    <ImageLightbox
      images={open.images}
      current={open.current}
      onShow={(id) => setOpen((o) => (o ? { ...o, current: id } : o))}
      onClose={() => setOpen(null)}
    />
  );
}
