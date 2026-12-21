import {
  type BoxItem,
  EDIT_COLORS,
  type EditItem,
  type ImageEdit,
  type LineItem,
  type TextItem,
  isLine,
  mosaicCell,
  outputSize,
} from "@/lib/image-edit";

// Drawing an image edit (lib/image-edit.ts) on a canvas: the same code shows
// it in the editor and makes the saved image, so what's seen is what's saved.

type Ctx = CanvasRenderingContext2D;

export const TEXT_FONT = '"Noto Sans JP", "Hiragino Sans", "Yu Gothic", system-ui, sans-serif';
const LINE_HEIGHT = 1.25;

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

let measurer: Ctx | null = null;

// A text item's box (its lines' size, and the padding of its fill).
export function textBox(item: TextItem, ctx: Ctx = (measurer ??= document.createElement("canvas").getContext("2d")!)): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  ctx.save();
  ctx.font = `${item.size}px ${TEXT_FONT}`;
  const lines = item.text.split("\n");
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width), item.size * 0.5);
  ctx.restore();
  const pad = item.size * 0.25;
  return { x: item.x - pad, y: item.y - pad, w: width + 2 * pad, h: lines.length * item.size * LINE_HEIGHT + 2 * pad };
}

// Mosaics: the box drawn small and back again, in square cells.
function drawMosaic(ctx: Ctx, image: CanvasImageSource, edit: ImageEdit, item: BoxItem) {
  const x = Math.max(0, Math.floor(item.x));
  const y = Math.max(0, Math.floor(item.y));
  const right = Math.min(edit.w, Math.ceil(item.x + item.w));
  const bottom = Math.min(edit.h, Math.ceil(item.y + item.h));
  const w = right - x;
  const h = bottom - y;
  if (w < 1 || h < 1) return;
  const cell = mosaicCell(edit.w, edit.h);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.ceil(w / cell));
  small.height = Math.max(1, Math.ceil(h / cell));
  const sctx = small.getContext("2d")!;
  sctx.drawImage(image, x, y, w, h, 0, 0, small.width, small.height);
  ctx.save();
  // The last cells reach past the box: only the box is drawn on.
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, small.width, small.height, x, y, small.width * cell, small.height * cell);
  ctx.restore();
}

function drawBox(ctx: Ctx, item: BoxItem) {
  ctx.beginPath();
  if (item.kind === "ellipse") {
    ctx.ellipse(item.x + item.w / 2, item.y + item.h / 2, item.w / 2, item.h / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.rect(item.x, item.y, item.w, item.h);
  }
  if (item.fill) {
    ctx.fillStyle = rgba(EDIT_COLORS[item.fill], item.alpha);
    ctx.fill();
  }
  if (item.stroke) {
    ctx.strokeStyle = EDIT_COLORS[item.stroke];
    ctx.lineWidth = item.width;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
}

export function arrowHead(item: LineItem): [number, number][] {
  const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
  const size = Math.max(item.width * 4, 12);
  const spread = Math.PI / 7;
  return [
    [item.x2, item.y2],
    [item.x2 - size * Math.cos(angle - spread), item.y2 - size * Math.sin(angle - spread)],
    [item.x2 - size * Math.cos(angle + spread), item.y2 - size * Math.sin(angle + spread)],
  ];
}

function drawLine(ctx: Ctx, item: LineItem) {
  ctx.strokeStyle = EDIT_COLORS[item.stroke];
  ctx.fillStyle = EDIT_COLORS[item.stroke];
  ctx.lineWidth = item.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  let { x2, y2 } = item;
  if (item.kind === "arrow") {
    const head = arrowHead(item);
    // The line stops inside the head, so its end doesn't poke out of the tip.
    const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
    const back = Math.max(item.width * 4, 12) * 0.6;
    if (Math.hypot(item.x2 - item.x1, item.y2 - item.y1) > back) {
      x2 -= back * Math.cos(angle);
      y2 -= back * Math.sin(angle);
    }
    ctx.beginPath();
    ctx.moveTo(head[0][0], head[0][1]);
    ctx.lineTo(head[1][0], head[1][1]);
    ctx.lineTo(head[2][0], head[2][1]);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(item.x1, item.y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawText(ctx: Ctx, item: TextItem) {
  if (item.fill) {
    const box = textBox(item, ctx);
    ctx.fillStyle = rgba(EDIT_COLORS[item.fill], item.alpha);
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }
  ctx.font = `${item.size}px ${TEXT_FONT}`;
  ctx.fillStyle = EDIT_COLORS[item.color];
  ctx.textBaseline = "top";
  item.text.split("\n").forEach((line, i) => {
    // The line's box is LINE_HEIGHT tall, the glyphs in its middle.
    ctx.fillText(line, item.x, item.y + i * item.size * LINE_HEIGHT + (item.size * (LINE_HEIGHT - 1)) / 2);
  });
}

export function drawItem(ctx: Ctx, item: EditItem) {
  ctx.save();
  if (isLine(item)) drawLine(ctx, item);
  else if (item.kind === "text") drawText(ctx, item);
  else if (item.kind !== "mosaic") drawBox(ctx, item);
  ctx.restore();
}

// The whole edit at the source image's size (no crop): the image, its
// mosaics, then the rest in order. `skip`: an item not drawn (the text being
// typed, shown in its own field).
export function drawEdit(ctx: Ctx, image: CanvasImageSource, edit: ImageEdit, skip?: string) {
  ctx.clearRect(0, 0, edit.w, edit.h);
  ctx.drawImage(image, 0, 0, edit.w, edit.h);
  for (const item of edit.items) if (item.kind === "mosaic") drawMosaic(ctx, image, edit, item);
  for (const item of edit.items) if (item.kind !== "mosaic" && item.id !== skip) drawItem(ctx, item);
}

// The image with only its mosaics: what further edits are drawn on, once saved.
export function mosaicBase(image: CanvasImageSource, edit: ImageEdit): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = edit.w;
  canvas.height = edit.h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, edit.w, edit.h);
  for (const item of edit.items) if (item.kind === "mosaic") drawMosaic(ctx, image, edit, item);
  return canvas;
}

// The saved image: the edit drawn, then cut to its crop.
export function renderEdit(image: CanvasImageSource, edit: ImageEdit): HTMLCanvasElement {
  const full = document.createElement("canvas");
  full.width = edit.w;
  full.height = edit.h;
  drawEdit(full.getContext("2d")!, image, edit);
  if (!edit.crop) return full;
  const size = outputSize(edit);
  const out = document.createElement("canvas");
  out.width = size.w;
  out.height = size.h;
  out.getContext("2d")!.drawImage(full, edit.crop.x, edit.crop.y, size.w, size.h, 0, 0, size.w, size.h);
  return out;
}

export function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), type, 0.92),
  );
}
