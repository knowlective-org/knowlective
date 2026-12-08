// The child page table's summary row: what each column shows under the rows,
// worked out as the extended table's (components/editor/grid-summary.ts: the
// same functions and conditions) from the text of the rows shown. Kept as
// the block's `summary` prop: JSON, an object of column key ("title", a
// built-in column's name or a column's id) → { fn, criteria?, range? } (SUMIF's
// condition column, by its key); "" = no summary row. A column without an
// entry shows nothing. Dependency-free (unit tests: test/child-table-summary.test.ts).

import { MAX_CRITERIA_LENGTH, SUMMARY_FUNCTIONS, type SummaryFunction, summaryValue } from "@/components/editor/grid-summary";

export type ChildSummarySpec = { fn: SummaryFunction; criteria?: string; range?: string };
export type ChildSummary = Record<string, ChildSummarySpec>;

const KEY = /^[A-Za-z0-9_-]{1,64}$/;

// The summary row's specs, or null when the table has none. What's in the
// shared document is checked before use (unknown functions and keys dropped).
export function parseChildSummary(value: unknown): ChildSummary | null {
  if (typeof value !== "string" || value === "") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return {};
  }
  const out: ChildSummary = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, spec] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEY.test(key) || !spec || typeof spec !== "object") continue;
    const { fn, criteria, range } = spec as Record<string, unknown>;
    if (!(SUMMARY_FUNCTIONS as readonly unknown[]).includes(fn)) continue;
    const entry: ChildSummarySpec = { fn: fn as SummaryFunction };
    if ((fn === "countif" || fn === "sumif") && typeof criteria === "string") entry.criteria = criteria.slice(0, MAX_CRITERIA_LENGTH);
    if (fn === "sumif" && typeof range === "string" && KEY.test(range) && range !== key) entry.range = range;
    out[key] = entry;
  }
  return out;
}

export function serializeChildSummary(summary: ChildSummary): string {
  return JSON.stringify(summary);
}

// A column's value from the rows' texts by column key (`text(row, key)`):
// null when there's nothing to show. SUMIF tests its condition column (by
// key) and adds up this one; a condition column that's gone tests its own.
export function childSummaryValue<Row>(
  spec: ChildSummarySpec,
  key: string,
  rows: readonly Row[],
  text: (row: Row, key: string) => string,
  exists: (key: string) => boolean,
): number | null {
  const range = spec.range && exists(spec.range) ? spec.range : key;
  const keys = range === key ? [key] : [key, range];
  const table = rows.map((row) => keys.map((k) => text(row, k)));
  return summaryValue({ fn: spec.fn, criteria: spec.criteria, ...(range !== key ? { range: 1 } : {}) }, table, 0);
}
