import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type FilterCell,
  type GridCondition,
  applicable,
  cleanCondition,
  columnAnchors,
  filterPeople,
  gridViewOf,
  mapFilterPeople,
  matchesGridCondition,
  matchesGridRow,
  moveGridFilter,
  normalizeGridView,
  parseGridFilter,
  renameFilterOption,
  serializeGridFilter,
  shiftGridFilter,
  viewConditions,
} from "../src/components/editor/grid-filter";
import type { GridColumn } from "../src/components/editor/grid-types";

// The extended table's filters: everyone's is in the shared document, one's
// own is sent by the client (components/editor/grid-filter.ts).
//   pnpm --filter web test:unit

const text = (q: string): GridCondition => ({ kind: "text", q });
const status: GridColumn = {
  type: "select",
  multiple: true,
  options: [
    { name: "未着手", color: "#e3e2e0" },
    { name: "完了", color: "#e3e2e0" },
  ],
};
const number: GridColumn = { type: "number", grouping: true, decimals: null };
const cell = (value: string, person: string | null = null): FilterCell => ({ text: value, person });

describe("extended table filters", () => {
  test("conditions are checked; those that match everything are dropped", () => {
    assert.deepEqual(cleanCondition({ kind: "text", q: " 会議 ", extra: 1 }), text("会議"));
    assert.equal(cleanCondition({ kind: "text", q: "  " }), null);
    assert.equal(cleanCondition({ kind: "text", q: "x".repeat(201) }), null);
    assert.deepEqual(cleanCondition({ kind: "numbers", min: "１,０００", max: "たくさん" }), { kind: "numbers", min: "1000", max: "" });
    assert.equal(cleanCondition({ kind: "numbers", min: "", max: 5 }), null);
    assert.deepEqual(cleanCondition({ kind: "dates", from: "2026-12-01", to: "2026-02-30" }), { kind: "dates", from: "2026-12-01", to: "" });
    assert.equal(cleanCondition({ kind: "dates", from: "yesterday", to: "" }), null);
    assert.deepEqual(cleanCondition({ kind: "options", names: ["b", "a", "b", ""] }), { kind: "options", names: ["", "a", "b"] });
    assert.equal(cleanCondition({ kind: "options", names: [] }), null);
    assert.equal(cleanCondition({ kind: "options", names: ["a", 1] }), null);
    assert.equal(cleanCondition({ kind: "options", names: ["x".repeat(101)] }), null);
    assert.equal(cleanCondition({ kind: "people", ids: ["<script>"] }), null);
    assert.equal(cleanCondition({ kind: "checkbox", checked: "yes" }), null);
    assert.equal(cleanCondition({ kind: "regex", q: ".*" }), null);
    assert.equal(cleanCondition(null), null);
  });

  test("everyone's filter: read checked, following its columns", () => {
    assert.deepEqual(parseGridFilter("not json", 2), [null, null]);
    assert.deepEqual(parseGridFilter('{"a":1}', 1), [null]);
    assert.deepEqual(parseGridFilter(JSON.stringify([{ kind: "nope" }, text("a"), text("cut")]), 2), [null, text("a")]);
    assert.equal(serializeGridFilter([null, null]), "");
    const value = serializeGridFilter([text("a"), null, text("c")]);
    assert.deepEqual(JSON.parse(shiftGridFilter(value, 3, 1, 1)), [text("a"), null, null, text("c")]);
    assert.deepEqual(JSON.parse(shiftGridFilter(value, 3, 0, -1)), [null, text("c")]);
    assert.equal(shiftGridFilter(serializeGridFilter([text("a"), null]), 2, 0, -1), "");
    assert.deepEqual(JSON.parse(moveGridFilter(value, 3, 2, 0)), [text("c"), text("a")]);
  });

  test("an option renamed or deleted changes everyone's filter", () => {
    const value = serializeGridFilter([null, { kind: "options", names: ["完了", "未着手"] }]);
    assert.deepEqual(parseGridFilter(renameFilterOption(value, 2, 1, "完了", "済"), 2)[1], { kind: "options", names: ["未着手", "済"] });
    assert.deepEqual(parseGridFilter(renameFilterOption(value, 2, 1, "完了", null), 2)[1], { kind: "options", names: ["未着手"] });
    assert.equal(renameFilterOption(serializeGridFilter([{ kind: "options", names: ["完了"] }]), 1, 0, "完了", null), "");
    // Another column's, or words that look the same, aren't touched.
    assert.equal(renameFilterOption(value, 2, 0, "完了", "済"), value);
  });

  test("the people named in it, for copies of the page", () => {
    const value = serializeGridFilter([text("alice"), { kind: "people", ids: ["", "alice", "bob"] }]);
    assert.deepEqual(filterPeople(value), ["alice", "bob"]);
    const mapped = mapFilterPeople(value, (id) => (id === "alice" ? "alice-here" : null)) as string;
    assert.deepEqual(parseGridFilter(mapped, 2), [text("alice"), { kind: "people", ids: ["", "alice-here"] }]);
    assert.equal(mapFilterPeople("", () => null), "");
    assert.equal(mapFilterPeople(serializeGridFilter([{ kind: "people", ids: ["bob"] }]), () => null), "");
  });

  test("one's own filter from the client is checked; an empty one is kept", () => {
    assert.deepEqual(normalizeGridView({ filters: [] }), { filters: [] });
    assert.deepEqual(normalizeGridView({ filters: [{ cells: ["c1"], condition: text(" a "), more: 1 }] }), { filters: [{ cells: ["c1"], condition: text("a") }] });
    for (const bad of [
      null,
      {},
      { filters: {} },
      { filters: [null] },
      { filters: [{ cells: [], condition: text("a") }] },
      { filters: [{ cells: ["a b"], condition: text("a") }] },
      { filters: [{ cells: Array(9).fill("c"), condition: text("a") }] },
      { filters: [{ cells: ["c1"], condition: { kind: "text", q: "" } }] },
      { filters: Array(21).fill({ cells: ["c1"], condition: text("a") }) },
      // A child page table's view isn't one.
      { sort: null, filters: { title: text("a") } },
    ]) {
      assert.equal(normalizeGridView(bad), null);
    }
  });

  test("one's own filter follows its columns by their cells", () => {
    const rows = Array.from({ length: 12 }, (_, r) => [`a${r}`, `b${r}`]);
    assert.deepEqual(columnAnchors(rows.map((r) => r[0])), ["a0", "a1", "a2", "a3", "a8", "a9", "a10", "a11"]);
    const view = gridViewOf([null, text("x")], rows);
    assert.deepEqual(normalizeGridView(view), view);
    assert.deepEqual(viewConditions(view, rows, 2), [null, text("x")]);
    // Moved to the left, a column added, and the first rows gone.
    const later = rows.slice(6).map(([a, b], r) => [b, `new${r}`, a]);
    assert.deepEqual(viewConditions(view, later, 3), [text("x"), null, null]);
    // The column gone: no condition, rather than no rows.
    assert.deepEqual(viewConditions(view, rows.map(([a]) => [a]), 1), [null]);
  });

  test("a condition for another type, or on options all gone, doesn't apply", () => {
    assert.deepEqual(applicable([text("a"), text("a")], [null, number]), [text("a"), null]);
    assert.deepEqual(applicable([text("a")], [{ type: "masked" }]), [null]);
    assert.deepEqual(applicable([{ kind: "options", names: ["なし", "完了"] }], [status]), [{ kind: "options", names: ["完了"] }]);
    assert.deepEqual(applicable([{ kind: "options", names: ["なし"] }], [status]), [null]);
  });

  test("each type of column is compared its own way", () => {
    assert.ok(matchesGridCondition(text("abc 議事録"), null, cell("ＡＢＣ\n定例の議事録")));
    assert.ok(!matchesGridCondition(text("報告"), null, cell("議事録")));

    const range: GridCondition = { kind: "numbers", min: "9", max: "100" };
    assert.ok(matchesGridCondition(range, number, cell("10")));
    assert.ok(matchesGridCondition(range, number, cell("100")));
    assert.ok(!matchesGridCondition(range, number, cell("100.5")));
    assert.ok(!matchesGridCondition(range, number, cell("")));
    assert.ok(!matchesGridCondition(range, number, cell("たくさん")));
    assert.ok(matchesGridCondition({ kind: "numbers", min: "", max: "0" }, number, cell("-5")));

    const dates: GridCondition = { kind: "dates", from: "2026-12-01", to: "" };
    assert.ok(matchesGridCondition(dates, { type: "date" }, cell("2026-12-01")));
    assert.ok(!matchesGridCondition(dates, { type: "date" }, cell("2026-11-30")));
    assert.ok(!matchesGridCondition(dates, { type: "date" }, cell("")));

    assert.ok(matchesGridCondition({ kind: "options", names: ["完了"] }, status, cell("未着手\n完了")));
    assert.ok(!matchesGridCondition({ kind: "options", names: ["完了"] }, status, cell("")));
    assert.ok(matchesGridCondition({ kind: "options", names: ["", "完了"] }, status, cell("")));

    assert.ok(matchesGridCondition({ kind: "checkbox", checked: true }, { type: "checkbox" }, cell("✓")));
    assert.ok(matchesGridCondition({ kind: "checkbox", checked: false }, { type: "checkbox" }, cell("")));

    assert.ok(matchesGridCondition({ kind: "people", ids: ["u1"] }, { type: "user" }, cell("", "u1")));
    assert.ok(matchesGridCondition({ kind: "people", ids: [""] }, { type: "user" }, cell("", "")));
    assert.ok(!matchesGridCondition({ kind: "people", ids: [""] }, { type: "user" }, cell("文字", null)));
  });

  test("a row must meet every condition", () => {
    const rules = [null, number];
    const conditions: GridCondition[] = [text("りんご"), { kind: "numbers", min: "3", max: "" }];
    const row = (...values: string[]) => (col: number) => cell(values[col]);
    assert.ok(matchesGridRow(conditions, rules, row("青りんご", "3")));
    assert.ok(!matchesGridRow(conditions, rules, row("青りんご", "2")));
    assert.ok(!matchesGridRow(conditions, rules, row("みかん", "3")));
    assert.ok(matchesGridRow([null, null], rules, row("", "")));
  });
});
