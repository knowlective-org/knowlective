// Which pages of an AUTO_NUMBER column get which number (lib/auto-number.ts).
// No dependencies (unit tests: test/auto-number.test.ts).

// `children`: the child pages in their order; `taken`: the column's values
// (of these pages and of pages that have since left), null where a value
// isn't a number. Every child without a number gets the next one, in order,
// after the highest ever given: numbers aren't reused.
export function nextAutoNumbers(
  children: readonly string[],
  taken: readonly { pageId: string; number: number | null }[],
): { pageId: string; number: number }[] {
  const numbered = new Set(taken.filter((t) => t.number !== null).map((t) => t.pageId));
  let next = taken.reduce((max, t) => (t.number !== null && t.number > max ? t.number : max), 0) + 1;
  const plan: { pageId: string; number: number }[] = [];
  for (const id of children) {
    if (numbered.has(id)) continue;
    numbered.add(id);
    plan.push({ pageId: id, number: next++ });
  }
  return plan;
}
