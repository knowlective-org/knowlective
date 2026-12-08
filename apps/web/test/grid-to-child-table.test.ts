import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type GridCellSnapshot, gridToChildTable } from "../src/components/editor/grid-to-child-table";

const c = (text: string, user: string | null = null): GridCellSnapshot => ({ text, user });
const fallback = (n: number) => `Column ${n}`;

describe("gridToChildTable", () => {
  test("the first column is the title, the header row names the columns, empty rows are left out", () => {
    const plan = gridToChildTable(
      {
        headerRow: true,
        columns: [null, null, null],
        rows: [
          [c("Name"), c("  Note \n "), c("")],
          [c("First"), c("a"), c("b")],
          [c(""), c(" "), c("")],
          [c("Second\nline"), c("c"), c("")],
        ],
      },
      fallback,
    );
    assert.deepEqual(
      plan.columns.map((col) => [col.name, col.type]),
      [
        ["Note", "TEXT"],
        ["Column 2", "TEXT"],
      ],
    );
    assert.deepEqual(plan.rows, [
      { title: "First", values: ["a", "b"] },
      { title: "Second line", values: ["c", ""] },
    ]);
  });

  test("without a header row, every row is a page and the columns get the fallback names", () => {
    const plan = gridToChildTable({ headerRow: false, columns: [], rows: [[c("A"), c("1")]] }, fallback);
    assert.deepEqual(plan.columns.map((col) => col.name), ["Column 1"]);
    assert.deepEqual(plan.rows, [{ title: "A", values: ["1"] }]);
  });

  test("text over several lines makes a long text column", () => {
    const plan = gridToChildTable({ headerRow: false, columns: [], rows: [[c("A"), c("one\ntwo")], [c("B"), c("three")]] }, fallback);
    assert.equal(plan.columns[0].type, "LONG_TEXT");
    assert.deepEqual(plan.rows.map((r) => r.values[0]), ["one\ntwo", "three"]);
  });

  test("typed columns take the nearest kind", () => {
    const plan = gridToChildTable(
      {
        headerRow: false,
        columns: [
          null,
          { type: "number", grouping: true, decimals: 2 },
          { type: "date" },
          { type: "select", multiple: false, options: [{ name: "Open", color: "#dbeddb" }, { name: "Done", color: "#zzzzzz" }] },
          { type: "select", multiple: true, options: [{ name: "x", color: "#e3e2e0" }, { name: "y", color: "#e3e2e0" }] },
          { type: "checkbox" },
          { type: "user" },
          { type: "masked" },
        ],
        rows: [
          [c("A"), c("1234.5"), c("2026/12/1"), c("Done"), c("x\ny"), c("✓"), c("", "user-1"), c("v1.sealed")],
          [c("B"), c(""), c("not a date"), c("Unknown"), c(""), c(""), c(""), c("")],
        ],
      },
      fallback,
    );
    assert.deepEqual(
      plan.columns.map((col) => col.type),
      ["TEXT", "DATE", "SELECT", "TEXT", "SELECT", "USER", "MASKED"],
    );
    assert.deepEqual(plan.columns[2].options, [
      { id: "o1", name: "Open", color: "#dbeddb" },
      { id: "o2", name: "Done", color: "#fadec9" },
    ]);
    assert.deepEqual(plan.columns[4].options.map((o) => o.name), ["✓"]);
    assert.deepEqual(plan.rows[0].values, ["1234.5", "2026-12-01", "o2", "x、y", "o1", "user-1", "v1.sealed"]);
    assert.deepEqual(plan.rows[1].values, ["", "", "", "", "", "", ""]);
  });

  test("names are cut to what a child page table takes", () => {
    const long = "n".repeat(80);
    const plan = gridToChildTable(
      { headerRow: true, columns: [null, { type: "select", multiple: false, options: [{ name: long, color: "#e3e2e0" }] }], rows: [[c(""), c(long)], [c("A"), c(long)]] },
      fallback,
    );
    assert.equal(plan.columns[0].name.length, 50);
    assert.equal(plan.columns[0].options[0].name.length, 50);
    assert.equal(plan.rows[0].values[0], "o1");
  });
});
