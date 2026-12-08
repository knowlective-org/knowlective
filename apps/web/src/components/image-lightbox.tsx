"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import { ZOOM_STEPS, nextZoom } from "@/lib/zoom-steps";
import styles from "./image-lightbox.module.css";

export type LightboxImage = { id: string; url: string; name: string };

// Images shown over the whole window (a modal <dialog>, in the top layer),
// one at a time: fitted to the window (never enlarged past its own size),
// zoomed with the buttons, + / - / 0 and Ctrl/⌘ + wheel, moved by dragging
// when zoomed (as the PDF block's full screen), ← → between `images`. Esc,
// the × or a click beside the image closes it. Rendered into <body>, so an
// editor it's opened from doesn't take its keys or clicks.
export function ImageLightbox({
  images,
  current,
  onShow,
  onClose,
}: {
  images: LightboxImage[];
  // The image shown (its id, one of `images`'), and going to another.
  current: string;
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("lightbox");
  const ref = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const index = Math.max(0, images.findIndex((i) => i.id === current));
  const [zoom, setZoom] = useState(1);
  // The image's own size (once loaded) and the room for it.
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const image = images[index];
  const many = images.length > 1;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    // The room inside the frame's padding.
    const measure = () => {
      const style = getComputedStyle(el);
      setRoom({
        w: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        h: el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A new zoom (or image) keeps the middle of the image in the middle.
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
  }, [zoom, current, natural]);

  const go = (to: number) => {
    if (to < 0 || to >= images.length || to === index) return;
    onShow(images[to].id);
    setZoom(1);
    setNatural(null);
  };

  // Zoom with Ctrl/⌘ + wheel (a trackpad's pinch too); drag a zoomed image.
  // On the frame itself, as the PDF block does.
  const zoomed =
    zoom > 1 ||
    (natural && room
      ? fitted(natural, room, zoom).w > room.w ||
        fitted(natural, room, zoom).h > room.h
      : false);
  const dragged = useRef(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY !== 0) setZoom((z) => nextZoom(z, e.deltaY < 0 ? 1 : -1));
    };
    let drag: { x: number; y: number; left: number; top: number } | null = null;
    const onDown = (e: PointerEvent) => {
      dragged.current = false;
      if (
        e.button !== 0 ||
        (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)
      )
        return;
      drag = {
        x: e.clientX,
        y: e.clientY,
        left: el.scrollLeft,
        top: el.scrollTop,
      };
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4)
        dragged.current = true;
      el.scrollLeft = drag.left - (e.clientX - drag.x);
      el.scrollTop = drag.top - (e.clientY - drag.y);
    };
    const onUp = () => {
      drag = null;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
  }, []);

  if (!image) return null;
  const size = natural && room ? fitted(natural, room, zoom) : null;

  return createPortal(
    <dialog
      ref={ref}
      className={styles.lightbox}
      aria-label={image.name || t("label")}
      data-ui="ImageLightbox"
      data-zoomed={zoomed || undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const key = e.key;
        if (key === "ArrowLeft") go(index - 1);
        else if (key === "ArrowRight") go(index + 1);
        else if (key === "+" || key === "=") setZoom((z) => nextZoom(z, 1));
        else if (key === "-") setZoom((z) => nextZoom(z, -1));
        else if (key === "0") setZoom(1);
        else return;
        e.preventDefault();
      }}
    >
      <div className={styles.bar}>
        <span className={styles.name} data-ui="ImageLightbox.name">
          {image.name}
        </span>
        {many && (
          <span className={styles.position} data-ui="ImageLightbox.position">
            {t("position", { n: index + 1, total: images.length })}
          </span>
        )}
        <div className={styles.buttons}>
          <button
            type="button"
            className={styles.button}
            disabled={zoom <= ZOOM_STEPS[0]}
            onClick={() => setZoom((z) => nextZoom(z, -1))}
            aria-label={t("zoomOut")}
            title={t("zoomOut")}
            data-ui="ImageLightbox.zoomOutButton"
          >
            <Icon name="zoomOut" size={18} />
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            onClick={() => setZoom(1)}
            aria-label={t("zoomReset")}
            title={t("zoomReset")}
            data-ui="ImageLightbox.zoomStatus"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            onClick={() => setZoom((z) => nextZoom(z, 1))}
            aria-label={t("zoomIn")}
            title={t("zoomIn")}
            data-ui="ImageLightbox.zoomInButton"
          >
            <Icon name="zoomIn" size={18} />
          </button>
          <a
            className={styles.button}
            href={image.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("openOriginal")}
            title={t("openOriginal")}
            data-ui="ImageLightbox.openLink"
          >
            <Icon name="openExternal" size={18} />
          </a>
          <a
            className={styles.button}
            href={image.url}
            download={image.name || true}
            aria-label={t("download")}
            title={t("download")}
            data-ui="ImageLightbox.downloadLink"
          >
            <Icon name="export" size={18} />
          </a>
          <button
            type="button"
            className={styles.button}
            onClick={onClose}
            aria-label={t("close")}
            title={t("close")}
            autoFocus
            data-ui="ImageLightbox.closeButton"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <div
        ref={frame}
        className={styles.frame}
        // Beside the image (not after dragging it): close.
        onClick={(e) => {
          if (e.target === e.currentTarget && !dragged.current) onClose();
        }}
        data-ui="ImageLightbox.frame"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- an attachment served by /api/files */}
        <img
          key={image.id}
          src={image.url}
          alt={image.name}
          className={styles.image}
          draggable={false}
          style={
            size ? { width: size.w, height: size.h } : { visibility: "hidden" }
          }
          onLoad={(e) =>
            setNatural({
              w: e.currentTarget.naturalWidth || 1,
              h: e.currentTarget.naturalHeight || 1,
            })
          }
          data-ui="ImageLightbox.image"
        />
      </div>
      {many && (
        <>
          <button
            type="button"
            className={`${styles.nav} ${styles.previous}`}
            disabled={index === 0}
            onClick={() => go(index - 1)}
            aria-label={t("previous")}
            title={t("previous")}
            data-ui="ImageLightbox.previousButton"
          >
            <Icon name="previous" size={24} />
          </button>
          <button
            type="button"
            className={`${styles.nav} ${styles.next}`}
            disabled={index === images.length - 1}
            onClick={() => go(index + 1)}
            aria-label={t("next")}
            title={t("next")}
            data-ui="ImageLightbox.nextButton"
          >
            <Icon name="next" size={24} />
          </button>
        </>
      )}
    </dialog>,
    document.body,
  );
}

// The image's size on the screen: fitted into the room (a small image at its
// own size), times the zoom.
function fitted(
  natural: { w: number; h: number },
  room: { w: number; h: number },
  zoom: number,
) {
  const fit = Math.min(1, room.w / natural.w, room.h / natural.h);
  return {
    w: Math.max(1, Math.round(natural.w * fit * zoom)),
    h: Math.max(1, Math.round(natural.h * fit * zoom)),
  };
}
