import assert from "node:assert/strict";
import { test } from "node:test";
import { cursorLabelPlace } from "../src/lib/cursor-label";

// The side of a cursor its name goes on (lib/cursor-label.ts).

test("on the right while it fits there, just fitting included", () => {
  assert.deepEqual(cursorLabelPlace(100, 200, 0, 600), { side: "right", maxWidth: null });
  assert.deepEqual(cursorLabelPlace(400, 200, 0, 600), { side: "right", maxWidth: null });
});

test("on the left when it doesn't fit on the right", () => {
  assert.deepEqual(cursorLabelPlace(401, 200, 0, 600), { side: "left", maxWidth: null });
});

test("fits on neither side: the roomier one, cut to it", () => {
  assert.deepEqual(cursorLabelPlace(60, 200, 0, 150), { side: "right", maxWidth: 90 });
  assert.deepEqual(cursorLabelPlace(100, 200, 0, 150), { side: "left", maxWidth: 100 });
});
