import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_EDIT_ITEMS,
  MAX_EDIT_PIXELS,
  boxFrom,
  clampCrop,
  outputSize,
  parseImageEdit,
  segmentDistance,
  strokeWidths,
  textSizes,
} from "../src/lib/image-edit";

const base = { v: 1, w: 800, h: 600, crop: null };
const rect = { id: "a", kind: "rect", x: 10, y: 20, w: 100, h: 50, stroke: "red", fill: null, alpha: 1, width: 4 };
const arrow = { id: "b", kind: "arrow", x1: 0, y1: 0, x2: 100, y2: 100, stroke: "blue", width: 4 };
const text = { id: "c", kind: "text", x: 5, y: 5, text: "注意\nここ", size: 20, color: "black", fill: "yellow", alpha: 0.5 };
const mosaic = { id: "d", kind: "mosaic", x: 0, y: 0, w: 10, h: 10, stroke: null, fill: null, alpha: 1, width: 4 };

test("a saved edit is read back as it was", () => {
  const edit = parseImageEdit({ ...base, crop: { x: 10, y: 10, w: 300, h: 200 }, items: [rect, arrow, text, mosaic] });
  assert.ok(edit);
  assert.deepEqual(edit.crop, { x: 10, y: 10, w: 300, h: 200 });
  assert.deepEqual(edit.items, [rect, arrow, text, mosaic]);
  assert.deepEqual(outputSize(edit), { w: 300, h: 200 });
  assert.deepEqual(outputSize({ ...edit, crop: null }), { w: 800, h: 600 });
});

test("what can't be shown is dropped, and an unreadable whole is null", () => {
  assert.equal(parseImageEdit(null), null);
  assert.equal(parseImageEdit({ ...base, v: 2, items: [] }), null);
  assert.equal(parseImageEdit({ ...base, w: 0, items: [] }), null);
  assert.equal(parseImageEdit({ ...base, w: 10.5, items: [] }), null);
  assert.equal(parseImageEdit({ ...base, w: 10_000, h: Math.ceil(MAX_EDIT_PIXELS / 10_000) + 1, items: [] }), null);
  const items = [
    { ...rect, id: "unknown-color", stroke: "#ff0000" },
    { ...rect, id: "no-line-or-fill", stroke: null, fill: null },
    { ...rect, id: "nan", x: Number.NaN },
    { ...rect, id: "far", x: 1e9 },
    { ...rect, id: "bad id!" },
    { ...arrow, id: "no-stroke", stroke: null },
    { ...text, id: "empty", text: "   " },
    { ...text, id: "long", text: "x".repeat(1001) },
    { ...text, id: "markup", text: "<b>ok</b>" },
    { ...rect, kind: "polygon", id: "kind" },
    "rect",
    rect,
    { ...rect },
  ];
  const edit = parseImageEdit({ ...base, items });
  assert.ok(edit);
  // Text is drawn as text, never read as markup, so "<b>" stays.
  assert.deepEqual(
    edit.items.map((i) => i.id),
    ["markup", "a"],
  );
  // An unknown opacity is opaque.
  assert.equal(parseImageEdit({ ...base, items: [{ ...rect, fill: "red", alpha: 0.7 }] })?.items[0].kind, "rect");
  const read = parseImageEdit({ ...base, items: [{ ...rect, fill: "red", alpha: 0.7 }] })!.items[0];
  assert.equal("alpha" in read && read.alpha, 1);
  // At most MAX_EDIT_ITEMS.
  const many = Array.from({ length: MAX_EDIT_ITEMS + 5 }, (_, i) => ({ ...rect, id: `r${i}` }));
  assert.equal(parseImageEdit({ ...base, items: many })?.items.length, MAX_EDIT_ITEMS);
  // Not an array: no items.
  assert.deepEqual(parseImageEdit({ ...base, items: "x" })?.items, []);
});

test("a crop stays inside the image; nothing, or all of it, is no crop", () => {
  assert.deepEqual(clampCrop({ x: -10, y: -10, w: 100, h: 100 }, 800, 600), { x: 0, y: 0, w: 90, h: 90 });
  assert.deepEqual(clampCrop({ x: 700, y: 500, w: 500, h: 500 }, 800, 600), { x: 700, y: 500, w: 100, h: 100 });
  assert.equal(clampCrop({ x: 0, y: 0, w: 800, h: 600 }, 800, 600), null);
  assert.equal(clampCrop({ x: 900, y: 0, w: 10, h: 10 }, 800, 600), null);
  assert.equal(clampCrop({ x: 10, y: 10, w: 0.2, h: 50 }, 800, 600), null);
  assert.equal(clampCrop(null, 800, 600), null);
  assert.equal(parseImageEdit({ ...base, crop: { x: 0, y: 0, w: 800, h: 600 }, items: [] })?.crop, null);
});

test("geometry", () => {
  assert.deepEqual(boxFrom(10, 20, 0, 5), { x: 0, y: 5, w: 10, h: 15 });
  assert.equal(segmentDistance(5, 5, 0, 0, 10, 0), 5);
  assert.equal(segmentDistance(-3, 4, 0, 0, 10, 0), 5);
  assert.equal(segmentDistance(3, 4, 0, 0, 0, 0), 5);
  // Sizes grow with the image, from a readable least.
  assert.deepEqual(strokeWidths(100, 100), [2, 3, 5]);
  assert.ok(strokeWidths(4000, 3000)[1] > strokeWidths(800, 600)[1]);
  assert.ok(textSizes(100, 100)[0] >= 12);
  assert.ok(textSizes(4000, 3000)[2] > textSizes(4000, 3000)[1]);
});
