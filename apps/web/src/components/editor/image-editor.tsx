"use client";

import { useTranslations } from "next-intl";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { showConfirm } from "@/components/dialog";
import { Icon, type IconName } from "@/components/icons";
import {
  type BoxItem,
  type Crop,
  EDIT_COLORS,
  EDIT_COLOR_NAMES,
  type EditColor,
  type EditItem,
  FILL_ALPHAS,
  type FillAlpha,
  type ImageEdit,
  type TextItem,
  boxFrom,
  isLine,
  clampCrop,
  segmentDistance,
  strokeWidths,
  textSizes,
} from "@/lib/image-edit";
import { TEXT_FONT, drawEdit, textBox } from "./image-edit-draw";
import styles from "./image-editor.module.css";

// The image editor (lib/image-edit.ts): a modal <dialog> over the whole
// window (in <body>, so the page's editor doesn't take its keys), the image
// fitted in it on a canvas (image-edit-draw.ts draws it, as it's saved) and
// an SVG on top for the selection, its handles and the crop. Things are drawn
// with the tools, then chosen (select tool) to move, resize, restyle or
// delete. Ctrl/⌘+Z and Ctrl/⌘+Shift+Z (or Y) undo and redo; Esc stops typing,
// then lets go of the selection, then closes (asking first when changed).

type Tool = "select" | "rect" | "ellipse" | "arrow" | "line" | "text" | "mosaic" | "crop";
const TOOLS: { tool: Tool; icon: IconName }[] = [
  { tool: "select", icon: "select" },
  { tool: "rect", icon: "rect" },
  { tool: "ellipse", icon: "ellipse" },
  { tool: "arrow", icon: "arrowTool" },
  { tool: "line", icon: "line" },
  { tool: "text", icon: "text" },
  { tool: "mosaic", icon: "mosaic" },
  { tool: "crop", icon: "crop" },
];

type Handle = "nw" | "ne" | "sw" | "se" | "start" | "end";
type Drag =
  | { mode: "create"; id: string; x: number; y: number; before: ImageEdit }
  | { mode: "crop"; x: number; y: number; before: ImageEdit }
  | { mode: "move"; id: string; x: number; y: number; item: EditItem; before: ImageEdit }
  | { mode: "handle"; id: string | "crop"; handle: Handle; item: EditItem | Crop; before: ImageEdit };

let nextId = 0;
const newId = () => `i${Date.now().toString(36)}${(nextId++).toString(36)}`;

export function ImageEditor({
  image,
  initial,
  onSave,
  onClose,
}: {
  image: HTMLImageElement;
  initial: ImageEdit;
  // Saves; returns an error to show, or nothing (and the editor is closed).
  onSave: (edit: ImageEdit) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTranslations("editor.imageEdit");
  const ref = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const textField = useRef<HTMLTextAreaElement>(null);

  const [edit, setShownEdit] = useState<ImageEdit>(initial);
  // The edit as last changed, for the pointer's events: a drag's steps come
  // faster than they're drawn, so its end can't go by the edit last drawn
  // (it would lose the steps not drawn yet).
  const latest = useRef(initial);
  const setEditState = useCallback((next: ImageEdit) => {
    latest.current = next;
    setShownEdit(next);
  }, []);
  const [past, setPast] = useState<ImageEdit[]>([]);
  const [future, setFuture] = useState<ImageEdit[]>([]);
  const [tool, setTool] = useState<Tool>("rect");
  const [selected, setSelected] = useState<string | null>(null);
  const [typing, setTyping] = useState<{ id: string; before: ImageEdit } | null>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  // The text being typed, as at the last change: typing is finished once,
  // though the field's blur and a click elsewhere both finish it.
  const typingRef = useRef<typeof typing>(null);

  const widths = useMemo(() => strokeWidths(edit.w, edit.h), [edit.w, edit.h]);
  const sizes = useMemo(() => textSizes(edit.w, edit.h), [edit.w, edit.h]);
  const [style, setStyle] = useState<{ stroke: EditColor; fill: EditColor | null; alpha: FillAlpha; width: number; size: number }>(
    () => ({ stroke: "red", fill: null, alpha: 0.5, width: 1, size: 1 }),
  );
  const changed = past.length > 0;

  // The image fitted in the room (never enlarged).
  const scale = room ? Math.min(1, room.w / edit.w, room.h / edit.h) : 0;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setRoom({ w: Math.max(50, el.clientWidth - 32), h: Math.max(50, el.clientHeight - 32) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Drawn again on every change (and once the canvas is there: it waits for
  // the room to be measured).
  const shown = scale > 0;
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (ctx) drawEdit(ctx, image, edit, typing?.id);
  }, [image, edit, typing, shown]);

  // Changes: `record` false for the steps of a drag (recorded once, at its end).
  const setEdit = useCallback(
    (next: ImageEdit, before?: ImageEdit) => {
      setEditState(next);
      if (before) {
        setPast((p) => [...p.slice(-99), before]);
        setFuture([]);
      }
    },
    [setEditState],
  );

  const undo = () => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture([edit, ...future]);
    setEditState(previous);
    setSelected(null);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, edit]);
    setEditState(next);
    setSelected(null);
  };

  const itemOf = (id: string | null, from = edit) => (id ? from.items.find((i) => i.id === id) : undefined);
  const selectedItem = itemOf(selected);

  const update = (id: string, change: (item: EditItem) => EditItem, base = latest.current, record = true) => {
    const next = { ...base, items: base.items.map((i) => (i.id === id ? change(i) : i)) };
    setEdit(next, record ? base : undefined);
  };


  // Where an event is, in the image's pixels.
  const at = (e: { clientX: number; clientY: number }) => {
    const rect = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  };
  const tolerance = () => 8 / scale;

  const hit = (x: number, y: number): EditItem | undefined => {
    const tol = tolerance();
    for (const item of [...edit.items].reverse()) {
      if (isLine(item)) {
        if (segmentDistance(x, y, item.x1, item.y1, item.x2, item.y2) <= tol + item.width / 2) return item;
        continue;
      }
      const box = item.kind === "text" ? textBox(item) : item;
      if (x >= box.x - tol && x <= box.x + box.w + tol && y >= box.y - tol && y <= box.y + box.h + tol) return item;
    }
    return undefined;
  };

  const finishTyping = () => {
    const edit = latest.current;
    const typing = typingRef.current;
    if (!typing) return;
    typingRef.current = null;
    const item = itemOf(typing.id, edit);
    const text = item?.kind === "text" ? item.text : "";
    if (!text.trim()) {
      // Nothing typed: as if it had never been there.
      setEditState({ ...edit, items: edit.items.filter((i) => i.id !== typing.id) });
      if (selected === typing.id) setSelected(null);
    } else if (JSON.stringify(typing.before) !== JSON.stringify(edit)) {
      setPast((p) => [...p.slice(-99), typing.before]);
      setFuture([]);
    }
    setTyping(null);
  };

  const startTyping = (id: string, before: ImageEdit) => {
    typingRef.current = { id, before };
    setTyping({ id, before });
    setSelected(id);
    requestAnimationFrame(() => textField.current?.focus());
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const edit = latest.current;
    if (e.button !== 0 || saving) return;
    if (typing) {
      // The field's blur finishes it.
      textField.current?.blur();
      return;
    }
    const point = at(e);
    const target = e.target as Element;
    const handle = target.getAttribute("data-handle") as Handle | null;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (handle) {
      if (tool === "crop" && edit.crop) {
        drag.current = { mode: "handle", id: "crop", handle, item: edit.crop, before: edit };
      } else if (selectedItem) {
        drag.current = { mode: "handle", id: selectedItem.id, handle, item: selectedItem, before: edit };
      }
      return;
    }
    if (tool === "crop") {
      drag.current = { mode: "crop", x: point.x, y: point.y, before: edit };
      return;
    }
    if (tool === "select") {
      const item = hit(point.x, point.y);
      setSelected(item?.id ?? null);
      if (item) drag.current = { mode: "move", id: item.id, x: point.x, y: point.y, item, before: edit };
      return;
    }
    const id = newId();
    if (tool === "text") {
      const item: TextItem = {
        id,
        kind: "text",
        x: point.x,
        y: point.y,
        text: "",
        size: sizes[style.size],
        color: style.stroke,
        fill: style.fill,
        alpha: style.alpha,
      };
      const before = edit;
      setEditState({ ...edit, items: [...edit.items, item] });
      startTyping(id, before);
      return;
    }
    let item: EditItem;
    if (tool === "arrow" || tool === "line") {
      item = { id, kind: tool, x1: point.x, y1: point.y, x2: point.x, y2: point.y, stroke: style.stroke, width: widths[style.width] };
    } else {
      item = {
        id,
        kind: tool,
        x: point.x,
        y: point.y,
        w: 0,
        h: 0,
        stroke: tool === "mosaic" ? null : style.stroke,
        fill: tool === "mosaic" ? null : style.fill,
        alpha: style.alpha,
        width: widths[style.width],
      };
    }
    drag.current = { mode: "create", id, x: point.x, y: point.y, before: edit };
    setEditState({ ...edit, items: [...edit.items, item] });
    setSelected(id);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const edit = latest.current;
    const d = drag.current;
    if (!d) return;
    const point = at(e);
    if (d.mode === "crop") {
      setEditState({ ...edit, crop: { ...boxFrom(d.x, d.y, point.x, point.y) } });
      return;
    }
    if (d.mode === "create") {
      update(
        d.id,
        (item) => {
          if (isLine(item)) {
            let { x, y } = point;
            // Shift: straight across, down or at 45°.
            if (e.shiftKey) {
              const angle = Math.round(Math.atan2(y - item.y1, x - item.x1) / (Math.PI / 4)) * (Math.PI / 4);
              const length = Math.hypot(x - item.x1, y - item.y1);
              x = item.x1 + length * Math.cos(angle);
              y = item.y1 + length * Math.sin(angle);
            }
            return { ...item, x2: x, y2: y };
          }
          if (item.kind === "text") return item;
          let { x, y } = point;
          // Shift: a square or a circle.
          if (e.shiftKey) {
            const side = Math.max(Math.abs(x - d.x), Math.abs(y - d.y));
            x = d.x + Math.sign(x - d.x || 1) * side;
            y = d.y + Math.sign(y - d.y || 1) * side;
          }
          return { ...item, ...boxFrom(d.x, d.y, x, y) };
        },
        edit,
        false,
      );
      return;
    }
    if (d.mode === "move") {
      const dx = point.x - d.x;
      const dy = point.y - d.y;
      const moved: EditItem =
        isLine(d.item)
          ? { ...d.item, x1: d.item.x1 + dx, y1: d.item.y1 + dy, x2: d.item.x2 + dx, y2: d.item.y2 + dy }
          : { ...d.item, x: d.item.x + dx, y: d.item.y + dy };
      update(d.id, () => moved, edit, false);
      return;
    }
    // A handle: the opposite corner (or the other end) stays.
    const { handle } = d;
    if (handle === "start" || handle === "end") {
      update(
        d.id as string,
        (item) => (isLine(item) ? { ...item, ...(handle === "start" ? { x1: point.x, y1: point.y } : { x2: point.x, y2: point.y }) } : item),
        edit,
        false,
      );
      return;
    }
    const box = d.item as BoxItem | Crop;
    const fixedX = handle === "nw" || handle === "sw" ? box.x + box.w : box.x;
    const fixedY = handle === "nw" || handle === "ne" ? box.y + box.h : box.y;
    const next = boxFrom(fixedX, fixedY, point.x, point.y);
    if (d.id === "crop") setEditState({ ...edit, crop: next });
    else update(d.id, (item) => ({ ...item, ...next }), edit, false);
  };

  const onPointerUp = () => {
    const edit = latest.current;
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.mode === "crop" || d.id === "crop") {
      const crop = clampCrop(edit.crop, edit.w, edit.h);
      const next = { ...edit, crop };
      setEdit(next, JSON.stringify(d.before.crop) === JSON.stringify(crop) ? undefined : d.before);
      return;
    }
    if (d.mode === "create") {
      const item = itemOf(d.id, edit);
      const tiny =
        !item ||
        (isLine(item)
          ? Math.hypot(item.x2 - item.x1, item.y2 - item.y1) * scale < 4
          : item.kind !== "text" && (item.w * scale < 4 || item.h * scale < 4));
      if (tiny) {
        // A click, not a drag: nothing drawn.
        setEditState(d.before);
        setSelected(null);
        return;
      }
      setEdit(edit, d.before);
      // Drawn: the new thing is chosen, to adjust.
      setTool("select");
      return;
    }
    if (JSON.stringify(d.before) !== JSON.stringify(edit)) setEdit(edit, d.before);
  };

  const onDoubleClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (tool !== "select") return;
    const point = at(e);
    const item = hit(point.x, point.y);
    if (item?.kind === "text") startTyping(item.id, edit);
  };

  const remove = () => {
    if (!selected) return;
    setEdit({ ...edit, items: edit.items.filter((i) => i.id !== selected) }, edit);
    setSelected(null);
  };

  // A style chosen: for what's drawn next, and the chosen thing.
  const restyle = (change: Partial<typeof style>) => {
    const next = { ...style, ...change };
    setStyle(next);
    const item = selectedItem;
    if (!item) return;
    update(item.id, (i) => {
      if (i.kind === "text") {
        return {
          ...i,
          color: change.stroke ?? i.color,
          fill: "fill" in change ? (change.fill ?? null) : i.fill,
          alpha: change.alpha ?? i.alpha,
          size: change.size !== undefined ? sizes[change.size] : i.size,
        };
      }
      if (isLine(i)) {
        return { ...i, stroke: change.stroke ?? i.stroke, width: change.width !== undefined ? widths[change.width] : i.width };
      }
      if (i.kind === "mosaic") return i;
      const fill = "fill" in change ? (change.fill ?? null) : i.fill;
      // A box with neither line nor fill would vanish: it keeps its line.
      return {
        ...i,
        stroke: change.stroke ?? i.stroke ?? (fill ? null : next.stroke),
        fill,
        alpha: change.alpha ?? i.alpha,
        width: change.width !== undefined ? widths[change.width] : i.width,
      };
    });
  };

  const close = async () => {
    if (saving) return;
    if (typing) finishTyping();
    if (changed && !(await showConfirm(t("discardMessage"), { title: t("discardTitle"), confirmLabel: t("discard"), danger: true }))) return;
    onClose();
  };

  const save = async () => {
    if (saving) return;
    if (typing) {
      finishTyping();
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onSave(edit).catch(() => t("saveFailed"));
    setSaving(false);
    if (result) setError(result);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDialogElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.target === textField.current) {
      if (e.key === "Escape" || (e.key === "Enter" && mod)) {
        e.preventDefault();
        finishTyping();
      }
      return;
    }
    if (e.key === "Escape") {
      // The dialog's own Esc would close it without asking.
      e.preventDefault();
      if (selected) setSelected(null);
      else void close();
      return;
    }
    if (saving) return;
    const key = e.key.toLowerCase();
    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && key === "y") {
      e.preventDefault();
      redo();
    } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
      e.preventDefault();
      remove();
    } else if (selectedItem && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) / scale;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      update(selectedItem.id, (i) =>
        isLine(i) ? { ...i, x1: i.x1 + dx, y1: i.y1 + dy, x2: i.x2 + dx, y2: i.y2 + dy } : { ...i, x: i.x + dx, y: i.y + dy },
      );
    }
  };

  // What the style controls show: the chosen thing's, or what's drawn next.
  const current = (() => {
    const item = selectedItem;
    if (!item || item.kind === "mosaic") return style;
    if (item.kind === "text") return { ...style, stroke: item.color, fill: item.fill, alpha: item.alpha, size: Math.max(0, sizes.indexOf(item.size)) };
    if (isLine(item)) return { ...style, stroke: item.stroke, width: Math.max(0, widths.indexOf(item.width)) };
    return { ...style, stroke: item.stroke ?? style.stroke, fill: item.fill, alpha: item.alpha, width: Math.max(0, widths.indexOf(item.width)) };
  })();
  const kind = selectedItem?.kind ?? tool;
  const hasLine = kind !== "mosaic" && kind !== "crop" && kind !== "select";
  const hasFill = kind === "rect" || kind === "ellipse" || kind === "text";
  const hasWidth = kind === "rect" || kind === "ellipse" || kind === "arrow" || kind === "line";
  const hasSize = kind === "text";

  const typingItem = typing ? itemOf(typing.id) : undefined;
  const w = edit.w * scale;
  const h = edit.h * scale;
  const handleSize = 10 / scale;

  const handles = (box: { x: number; y: number; w: number; h: number }) =>
    (["nw", "ne", "sw", "se"] as const).map((handle) => (
      <rect
        key={handle}
        data-handle={handle}
        data-ui="ImageEditor.handle"
        className={styles.handle}
        x={(handle === "nw" || handle === "sw" ? box.x : box.x + box.w) - handleSize / 2}
        y={(handle === "nw" || handle === "ne" ? box.y : box.y + box.h) - handleSize / 2}
        width={handleSize}
        height={handleSize}
        style={{ cursor: handle === "nw" || handle === "se" ? "nwse-resize" : "nesw-resize" }}
      />
    ));

  const selection = (() => {
    const item = selectedItem;
    if (!item || typing || tool === "crop") return null;
    if (isLine(item)) {
      return (["start", "end"] as const).map((handle) => (
        <circle
          key={handle}
          data-handle={handle}
          data-ui="ImageEditor.handle"
          className={styles.handle}
          cx={handle === "start" ? item.x1 : item.x2}
          cy={handle === "start" ? item.y1 : item.y2}
          r={handleSize / 2}
        />
      ));
    }
    const box = item.kind === "text" ? textBox(item) : item;
    return (
      <>
        <rect className={styles.outline} x={box.x} y={box.y} width={box.w} height={box.h} vectorEffect="non-scaling-stroke" />
        {item.kind !== "text" && handles(box)}
      </>
    );
  })();

  return createPortal(
    <dialog
      ref={ref}
      className={styles.editor}
      aria-label={t("title")}
      onKeyDown={onKeyDown}
      onCancel={(e) => e.preventDefault()}
      data-ui="ImageEditor"
    >
      <div className={styles.bar} role="toolbar" aria-label={t("tools")}>
        <div className={styles.group}>
          {TOOLS.map(({ tool: name, icon }) => (
            <button
              key={name}
              type="button"
              className={styles.button}
              aria-pressed={tool === name}
              title={t(`toolNames.${name}`)}
              aria-label={t(`toolNames.${name}`)}
              onClick={() => {
                if (typing) finishTyping();
                setTool(name);
                if (name !== "select") setSelected(null);
              }}
              data-ui="ImageEditor.toolButton"
              data-id={name}
            >
              <Icon name={icon} />
            </button>
          ))}
        </div>
        {hasLine && (
          <div className={styles.group} role="radiogroup" aria-label={kind === "text" ? t("textColor") : t("lineColor")}>
            {EDIT_COLOR_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={current.stroke === name}
                className={styles.swatch}
                style={{ background: EDIT_COLORS[name] }}
                title={t(`colors.${name}`)}
                aria-label={t(`colors.${name}`)}
                onClick={() => restyle({ stroke: name })}
                data-ui="ImageEditor.lineColorButton"
                data-id={name}
              />
            ))}
          </div>
        )}
        {hasFill && (
          <div className={styles.group} role="radiogroup" aria-label={t("fillColor")}>
            <button
              type="button"
              role="radio"
              aria-checked={current.fill === null}
              className={`${styles.swatch} ${styles.noFill}`}
              title={t("noFill")}
              aria-label={t("noFill")}
              onClick={() => restyle({ fill: null })}
              data-ui="ImageEditor.fillColorButton"
              data-id="none"
            />
            {EDIT_COLOR_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={current.fill === name}
                className={`${styles.swatch} ${styles.fillSwatch}`}
                style={{ background: EDIT_COLORS[name] }}
                title={t("fillOf", { color: t(`colors.${name}`) })}
                aria-label={t("fillOf", { color: t(`colors.${name}`) })}
                onClick={() => restyle({ fill: name })}
                data-ui="ImageEditor.fillColorButton"
                data-id={name}
              />
            ))}
            <select
              className={styles.select}
              value={current.alpha}
              aria-label={t("fillAlpha")}
              title={t("fillAlpha")}
              onChange={(e) => restyle({ alpha: Number(e.target.value) as FillAlpha })}
              data-ui="ImageEditor.fillAlphaSelect"
            >
              {FILL_ALPHAS.map((a) => (
                <option key={a} value={a}>
                  {Math.round(a * 100)}%
                </option>
              ))}
            </select>
          </div>
        )}
        {hasWidth && (
          <select
            className={styles.select}
            value={current.width}
            aria-label={t("lineWidth")}
            title={t("lineWidth")}
            onChange={(e) => restyle({ width: Number(e.target.value) })}
            data-ui="ImageEditor.lineWidthSelect"
          >
            {(["thin", "medium", "thick"] as const).map((name, i) => (
              <option key={name} value={i}>
                {t(`widths.${name}`)}
              </option>
            ))}
          </select>
        )}
        {hasSize && (
          <select
            className={styles.select}
            value={current.size}
            aria-label={t("textSize")}
            title={t("textSize")}
            onChange={(e) => restyle({ size: Number(e.target.value) })}
            data-ui="ImageEditor.textSizeSelect"
          >
            {(["small", "medium", "large"] as const).map((name, i) => (
              <option key={name} value={i}>
                {t(`sizes.${name}`)}
              </option>
            ))}
          </select>
        )}
        {tool === "crop" && edit.crop && (
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              setEdit({ ...edit, crop: null }, edit);
            }}
            data-ui="ImageEditor.clearCropButton"
          >
            {t("clearCrop")}
          </button>
        )}
        <div className={styles.group}>
          <button
            type="button"
            className={styles.button}
            disabled={!selected || saving}
            title={t("delete")}
            aria-label={t("delete")}
            onClick={remove}
            data-ui="ImageEditor.deleteButton"
          >
            <Icon name="delete" />
          </button>
          <button type="button" className={styles.button} disabled={past.length === 0 || saving} title={t("undo")} aria-label={t("undo")} onClick={undo} data-ui="ImageEditor.undoButton">
            <Icon name="undo" />
          </button>
          <button type="button" className={styles.button} disabled={future.length === 0 || saving} title={t("redo")} aria-label={t("redo")} onClick={redo} data-ui="ImageEditor.redoButton">
            <Icon name="redo" />
          </button>
        </div>
        <div className={styles.end}>
          <button type="button" className={styles.textButton} disabled={saving} onClick={() => void close()} data-ui="ImageEditor.cancelButton">
            {t("cancel")}
          </button>
          <button type="button" className={styles.saveButton} disabled={saving || !changed} onClick={() => void save()} data-ui="ImageEditor.saveButton">
            {saving ? t("saving") : t("save")}
          </button>
        </div>
      </div>
      <div ref={frame} className={styles.frame}>
        {(error || edit.items.some((i) => i.kind === "mosaic")) && (
          <p className={error ? styles.error : styles.note} role={error ? "alert" : "status"} data-ui={error ? "ImageEditor.error" : "ImageEditor.status"}>
            {error ?? t("mosaicNote")}
          </p>
        )}
        {scale > 0 && (
          <div className={styles.stage} style={{ width: w, height: h }}>
            <canvas ref={canvas} width={edit.w} height={edit.h} className={styles.canvas} style={{ width: w, height: h }} data-ui="ImageEditor.canvas" />
            <svg
              ref={svg}
              className={styles.overlay}
              data-tool={tool}
              width={w}
              height={h}
              viewBox={`0 0 ${edit.w} ${edit.h}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onDoubleClick={onDoubleClick}
              data-ui="ImageEditor.stage"
            >
              {edit.crop && (
                <>
                  <path
                    className={styles.cropShade}
                    fillRule="evenodd"
                    d={`M0 0H${edit.w}V${edit.h}H0Z M${edit.crop.x} ${edit.crop.y}h${edit.crop.w}v${edit.crop.h}h${-edit.crop.w}Z`}
                  />
                  <rect
                    className={styles.cropOutline}
                    x={edit.crop.x}
                    y={edit.crop.y}
                    width={edit.crop.w}
                    height={edit.crop.h}
                    vectorEffect="non-scaling-stroke"
                    data-ui="ImageEditor.crop"
                  />
                  {tool === "crop" && handles(edit.crop)}
                </>
              )}
              {selection}
            </svg>
            {typingItem?.kind === "text" && (
              <textarea
                ref={textField}
                className={styles.textField}
                value={typingItem.text}
                rows={Math.max(1, typingItem.text.split("\n").length)}
                aria-label={t("textLabel")}
                placeholder={t("textPlaceholder")}
                onChange={(e) => update(typingItem.id, (i) => (i.kind === "text" ? { ...i, text: e.target.value.slice(0, 1000) } : i), edit, false)}
                onBlur={finishTyping}
                style={{
                  left: typingItem.x * scale,
                  top: typingItem.y * scale,
                  fontSize: typingItem.size * scale,
                  fontFamily: TEXT_FONT,
                  color: EDIT_COLORS[typingItem.color],
                  background: typingItem.fill ? EDIT_COLORS[typingItem.fill] : "transparent",
                }}
                data-ui="ImageEditor.textInput"
              />
            )}
          </div>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
