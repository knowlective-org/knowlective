import assert from "node:assert/strict";
import { test } from "node:test";
import { childSummaryValue, parseChildSummary, serializeChildSummary } from "../src/lib/child-table-summary";

test("the summary prop: none, or specs by column key, checked", () => {
  assert.equal(parseChildSummary(""), null);
  assert.equal(parseChildSummary(undefined), null);
  // Shown, with nothing chosen yet (and broken JSON the same).
  assert.deepEqual(parseChildSummary("{}"), {});
  assert.deepEqual(parseChildSummary("not json"), {});
  assert.deepEqual(parseChildSummary("[1,2]"), {});
  assert.deepEqual(
    parseChildSummary(
      JSON.stringify({
        price: { fn: "sum" },
        title: { fn: "counta", criteria: "dropped" },
        status: { fn: "countif", criteria: "完了" },
        amount: { fn: "sumif", criteria: ">=10", range: "qty" },
        self: { fn: "sumif", criteria: "x", range: "self" },
        bad: { fn: "eval" },
        "a b": { fn: "sum" },
        long: { fn: "countif", criteria: "x".repeat(500) },
      }),
    ),
    {
      price: { fn: "sum" },
      title: { fn: "counta" },
      status: { fn: "countif", criteria: "完了" },
      amount: { fn: "sumif", criteria: ">=10", range: "qty" },
      self: { fn: "sumif", criteria: "x" },
      long: { fn: "countif", criteria: "x".repeat(100) },
    },
  );
  const specs = { price: { fn: "sum" as const } };
  assert.deepEqual(parseChildSummary(serializeChildSummary(specs)), specs);
});

test("a column's value from the rows shown, as the extended table's", () => {
  const rows = [
    { title: "A", price: "1,200", status: "完了", qty: "12" },
    { title: "B", price: "300", status: "未着手", qty: "3" },
    { title: "C", price: "", status: "完了", qty: "20" },
  ];
  const text = (row: (typeof rows)[number], key: string) => (row as Record<string, string>)[key] ?? "";
  const exists = (key: string) => key in rows[0];
  assert.equal(childSummaryValue({ fn: "sum" }, "price", rows, text, exists), 1500);
  assert.equal(childSummaryValue({ fn: "average" }, "price", rows, text, exists), 750);
  assert.equal(childSummaryValue({ fn: "counta" }, "title", rows, text, exists), 3);
  assert.equal(childSummaryValue({ fn: "countif", criteria: "完了" }, "status", rows, text, exists), 2);
  // SUMIF: the condition on another column, adding up this one.
  assert.equal(childSummaryValue({ fn: "sumif", criteria: "完了", range: "status" }, "qty", rows, text, exists), 32);
  // Its condition column gone: tests its own.
  assert.equal(childSummaryValue({ fn: "sumif", criteria: ">=10", range: "gone" }, "qty", rows, text, exists), 32);
  assert.equal(childSummaryValue({ fn: "max" }, "price", [], text, exists), null);
});
