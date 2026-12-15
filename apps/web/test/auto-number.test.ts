import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { nextAutoNumbers } from "../src/lib/auto-number-plan";
import { autoNumberFill, convertTexts, isValidText, parseColumns } from "../src/components/editor/grid-types";

// Auto number columns: the child page table's (lib/auto-number-plan.ts) and
// the extended table's (grid-types.ts autoNumberFill()).
//   pnpm --filter web test:unit

describe("child page table: auto numbers", () => {
  test("pages without a number get the next ones, in order", () => {
    assert.deepEqual(nextAutoNumbers(["a", "b", "c"], []), [
      { pageId: "a", number: 1 },
      { pageId: "b", number: 2 },
      { pageId: "c", number: 3 },
    ]);
  });
  test("numbers are kept, and not reused after the highest page has left", () => {
    const taken = [
      { pageId: "a", number: 1 },
      { pageId: "gone", number: 5 },
    ];
    assert.deepEqual(nextAutoNumbers(["a", "b"], taken), [{ pageId: "b", number: 6 }]);
  });
  test("a value that isn't a number is replaced", () => {
    assert.deepEqual(nextAutoNumbers(["a", "b"], [{ pageId: "a", number: null }, { pageId: "b", number: 2 }]), [{ pageId: "a", number: 3 }]);
  });
  test("nothing to give", () => {
    assert.deepEqual(nextAutoNumbers(["a"], [{ pageId: "a", number: 1 }]), []);
  });
});

describe("extended table: auto numbers", () => {
  test("empty cells get the next numbers after the highest", () => {
    assert.deepEqual(autoNumberFill(["1", "", "2", ""], 0), {
      set: [
        { index: 1, value: "3" },
        { index: 3, value: "4" },
      ],
      last: 4,
    });
  });
  test("a duplicated row's number is replaced (the first keeps it)", () => {
    assert.deepEqual(autoNumberFill(["1", "2", "2"], 2), { set: [{ index: 2, value: "3" }], last: 3 });
  });
  test("numbers of deleted rows aren't given again", () => {
    assert.deepEqual(autoNumberFill(["1", ""], 7), { set: [{ index: 1, value: "8" }], last: 8 });
  });
  test("text that isn't a whole number from 1 is replaced", () => {
    assert.deepEqual(autoNumberFill(["0", "x", "1.5"], 0).set.map((s) => s.value), ["1", "2", "3"]);
  });
  test("nothing to change", () => {
    assert.deepEqual(autoNumberFill(["1", "2"], 2), { set: [], last: 2 });
  });
  test("the rule reads back with its highest number", () => {
    assert.deepEqual(parseColumns(JSON.stringify([{ type: "autoNumber", last: 4 }]), 1), [{ type: "autoNumber", last: 4 }]);
    assert.deepEqual(parseColumns(JSON.stringify([{ type: "autoNumber", last: -1 }]), 1), [{ type: "autoNumber", last: 0 }]);
    assert.deepEqual(parseColumns(JSON.stringify([{ type: "autoNumber", last: "9" }]), 1), [{ type: "autoNumber", last: 0 }]);
  });
  test("values and conversion", () => {
    const rule = { type: "autoNumber", last: 0 } as const;
    assert.ok(isValidText("", rule));
    assert.ok(isValidText("12", rule));
    assert.ok(!isValidText("012", rule));
    assert.deepEqual(convertTexts(["3", "", "abc"], rule).values, ["3", "", null]);
  });
});
