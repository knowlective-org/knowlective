// Editing an image in a page (components/editor/image-editor.tsx): frames
// (rectangles, ellipses), lines and arrows, text, mosaics and a crop, drawn on
// the image. Saving bakes them into a new attachment that the image block
// shows instead (so exports, print, the lightbox and the API all show them),
// and keeps what was drawn, with the image it was drawn on, on the server for
// editing again (lib/image-edit-store.ts). Mosaics are baked into that image
// too, so they can't be taken off (or the hidden part read from it) later.
//
// Coordinates are the source image's pixels. The data comes back from the
// server, but anyone who can edit the page can save any, so it's always read
// with parseImageEdit(). No dependencies: the editor and the server use it.

export const IMAGE_EDIT_VERSION = 1;
export const MAX_EDIT_ITEMS = 300;
export const MAX_EDIT_TEXT = 1000;
// The largest image edited (width × height): a canvas that size is drawn on
// every change.
export const MAX_EDIT_PIXELS = 40_000_000;
const MAX_SIDE = 20_000;

// Colors of what's drawn: they become part of the image, so they're fixed
// (not the site's theme).
export const EDIT_COLORS = {
  red: "#e03131",
  orange: "#f08c00",
  yellow: "#fcc419",
  green: "#2f9e44",
  blue: "#1971c2",
  purple: "#9c36b5",
  black: "#212529",
  white: "#ffffff",
} as const;
export type EditColor = keyof typeof EDIT_COLORS;
export const EDIT_COLOR_NAMES = Object.keys(EDIT_COLORS) as EditColor[];

// How opaque a fill is.
export const FILL_ALPHAS = [1, 0.5, 0.25] as const;
export type FillAlpha = (typeof FILL_ALPHAS)[number];

export type BoxKind = "rect" | "ellipse" | "mosaic";
export type LineKind = "line" | "arrow";

type Common = { id: string };
// A box from (x, y), w wide and h high (never negative).
export type BoxItem = Common & {
  kind: BoxKind;
  x: number;
  y: number;
  w: number;
  h: number;
  stroke: EditColor | null;
  fill: EditColor | null;
  alpha: FillAlpha;
  width: number;
};
export type LineItem = Common & {
  kind: LineKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: EditColor;
  width: number;
};
// Text from its top left (x, y); lines split at "\n". `fill` is a box behind it.
export type TextItem = Common & {
  kind: "text";
  x: number;
  y: number;
  text: string;
  size: number;
  color: EditColor;
  fill: EditColor | null;
  alpha: FillAlpha;
};
export type EditItem = BoxItem | LineItem | TextItem;

export const isLine = (item: EditItem): item is LineItem => item.kind === "line" || item.kind === "arrow";
export const isBox = (item: EditItem): item is BoxItem => item.kind === "rect" || item.kind === "ellipse" || item.kind === "mosaic";

export type Crop = { x: number; y: number; w: number; h: number };

export type ImageEdit = {
  v: typeof IMAGE_EDIT_VERSION;
  // The source image's size.
  w: number;
  h: number;
  crop: Crop | null;
  items: EditItem[];
};

export const emptyEdit = (w: number, h: number): ImageEdit => ({ v: IMAGE_EDIT_VERSION, w, h, crop: null, items: [] });

// Sizes that look alike on any image: a line's width and a text's size,
// from the image's longer side.
export function strokeWidths(w: number, h: number): [number, number, number] {
  const base = Math.max(w, h) / 400;
  return [Math.max(2, Math.round(base * 1.5)), Math.max(3, Math.round(base * 3)), Math.max(5, Math.round(base * 6))];
}

export function textSizes(w: number, h: number): [number, number, number] {
  const base = Math.max(w, h) / 40;
  return [Math.max(12, Math.round(base * 0.7)), Math.max(16, Math.round(base)), Math.max(24, Math.round(base * 1.6))];
}

// Mosaic cells: square, about 1/60 of the longer side.
export function mosaicCell(w: number, h: number): number {
  return Math.max(6, Math.round(Math.max(w, h) / 60));
}

// A box from two corners, in any order.
export function boxFrom(x1: number, y1: number, x2: number, y2: number): { x: number; y: number; w: number; h: number } {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

// The crop kept inside the image, or null when it's nothing (or everything).
export function clampCrop(crop: Crop | null, w: number, h: number): Crop | null {
  if (!crop) return null;
  const x = Math.max(0, Math.min(w, Math.round(crop.x)));
  const y = Math.max(0, Math.min(h, Math.round(crop.y)));
  const right = Math.max(x, Math.min(w, Math.round(crop.x + crop.w)));
  const bottom = Math.max(y, Math.min(h, Math.round(crop.y + crop.h)));
  if (right - x < 1 || bottom - y < 1) return null;
  if (x === 0 && y === 0 && right === w && bottom === h) return null;
  return { x, y, w: right - x, h: bottom - y };
}

// The size of the saved image: the crop's, or the whole image's.
export function outputSize(edit: ImageEdit): { w: number; h: number } {
  return edit.crop ? { w: edit.crop.w, h: edit.crop.h } : { w: edit.w, h: edit.h };
}

// Distance from (px, py) to the segment (x1, y1)–(x2, y2).
export function segmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Reading saved data -------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;
}

const color = (v: unknown): EditColor | null => (typeof v === "string" && v in EDIT_COLORS ? (v as EditColor) : null);
const alpha = (v: unknown): FillAlpha => (FILL_ALPHAS.includes(v as FillAlpha) ? (v as FillAlpha) : 1);
const ID = /^[A-Za-z0-9_-]{1,32}$/;

function readItem(raw: unknown, w: number, h: number): EditItem | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  // Things may reach a little past the image (an arrow from outside).
  const minX = -w;
  const maxX = 2 * w;
  const minY = -h;
  const maxY = 2 * h;
  const maxSize = 3 * Math.max(w, h);
  if (raw.kind === "rect" || raw.kind === "ellipse" || raw.kind === "mosaic") {
    const x = num(raw.x, minX, maxX);
    const y = num(raw.y, minY, maxY);
    const bw = num(raw.w, 0, maxSize);
    const bh = num(raw.h, 0, maxSize);
    const width = num(raw.width, 1, 500);
    if (x === null || y === null || bw === null || bh === null || width === null) return null;
    const stroke = raw.stroke === null ? null : color(raw.stroke);
    const fill = raw.fill === null ? null : color(raw.fill);
    if (raw.kind !== "mosaic" && !stroke && !fill) return null;
    return { id: raw.id, kind: raw.kind, x, y, w: bw, h: bh, stroke, fill, alpha: alpha(raw.alpha), width };
  }
  if (raw.kind === "line" || raw.kind === "arrow") {
    const x1 = num(raw.x1, minX, maxX);
    const y1 = num(raw.y1, minY, maxY);
    const x2 = num(raw.x2, minX, maxX);
    const y2 = num(raw.y2, minY, maxY);
    const width = num(raw.width, 1, 500);
    const stroke = color(raw.stroke);
    if (x1 === null || y1 === null || x2 === null || y2 === null || width === null || !stroke) return null;
    return { id: raw.id, kind: raw.kind, x1, y1, x2, y2, stroke, width };
  }
  if (raw.kind === "text") {
    const x = num(raw.x, minX, maxX);
    const y = num(raw.y, minY, maxY);
    const size = num(raw.size, 4, 2000);
    const textColor = color(raw.color);
    if (x === null || y === null || size === null || !textColor) return null;
    if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MAX_EDIT_TEXT) return null;
    const fill = raw.fill === null ? null : color(raw.fill);
    return { id: raw.id, kind: "text", x, y, text: raw.text, size, color: textColor, fill, alpha: alpha(raw.alpha) };
  }
  return null;
}

// The edit, checked: what can't be shown is dropped; an unreadable whole is null.
export function parseImageEdit(raw: unknown): ImageEdit | null {
  if (!isObject(raw) || raw.v !== IMAGE_EDIT_VERSION) return null;
  const w = num(raw.w, 1, MAX_SIDE);
  const h = num(raw.h, 1, MAX_SIDE);
  if (w === null || h === null || !Number.isInteger(w) || !Number.isInteger(h) || w * h > MAX_EDIT_PIXELS) return null;
  const crop = isObject(raw.crop)
    ? clampCrop(
        { x: Number(raw.crop.x) || 0, y: Number(raw.crop.y) || 0, w: Number(raw.crop.w) || 0, h: Number(raw.crop.h) || 0 },
        w,
        h,
      )
    : null;
  const items: EditItem[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw.items) ? raw.items.slice(0, MAX_EDIT_ITEMS) : []) {
    const item = readItem(entry, w, h);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }
  return { v: IMAGE_EDIT_VERSION, w, h, crop, items };
}
