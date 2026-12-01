// The pages a user pinned in their sidebar (User.pinnedPageIds), first first.
// Saved ids may be of pages they can't open (now): those are never shown, but
// keep their place, for when they can again. Keep dependency-free (unit
// tests: test/pinned-pages.test.ts).
export const MAX_PINNED_PAGES = 100;

export const isPageId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);

// With `id` pinned (last, if it isn't already) or unpinned.
export function withPin(pinned: string[], id: string, pin: boolean): string[] {
  if (!pin) return pinned.filter((p) => p !== id);
  return pinned.includes(id) ? pinned : [...pinned, id];
}

// The shown pages among `pinned` put in the order of `shown`; the others stay
// where they are. Ids that aren't pinned (any more) are ignored, and pinned
// ones `shown` doesn't have (pinned meanwhile) count as not shown.
export function reorderPins(pinned: string[], shown: string[]): string[] {
  const saved = new Set(pinned);
  const order = [...new Set(shown)].filter((id) => saved.has(id));
  const moved = new Set(order);
  let next = 0;
  return pinned.map((id) => (moved.has(id) ? order[next++] : id));
}
