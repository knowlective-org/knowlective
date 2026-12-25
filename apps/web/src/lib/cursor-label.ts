// Which side of a person's cursor their name goes on: the right, unless it
// doesn't fit there. When it fits on neither side, the roomier one, cut to
// `maxWidth`. All in viewport px; `left` and `right` bound what's visible.
// No dependencies (unit tests: test/cursor-label.test.ts).
export type LabelPlace = { side: "left" | "right"; maxWidth: number | null };

export function cursorLabelPlace(caret: number, width: number, left: number, right: number): LabelPlace {
  const after = right - caret;
  const before = caret - left;
  if (width <= after) return { side: "right", maxWidth: null };
  if (width <= before) return { side: "left", maxWidth: null };
  const side = before > after ? "left" : "right";
  return { side, maxWidth: Math.max(0, Math.floor(Math.max(before, after))) };
}
