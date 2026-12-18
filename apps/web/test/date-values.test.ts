import assert from "node:assert/strict";
import { test } from "node:test";
import { dateText, dayOf, isDateValue, parseDateText, timeOf, withDay } from "../src/lib/date-values";

test("values of each type", () => {
  assert.equal(isDateValue("DATE", "2026-12-18"), true);
  assert.equal(isDateValue("DATE", "2026-02-30"), false);
  assert.equal(isDateValue("DATE", "2026-12-18T09:30"), false);
  assert.equal(isDateValue("DATETIME", "2026-12-18T09:30"), true);
  assert.equal(isDateValue("DATETIME", "2026-12-18T24:00"), false);
  assert.equal(isDateValue("DATETIME", "2026-12-18T09:60"), false);
  assert.equal(isDateValue("DATETIME", "2026-12-18"), false);
  assert.equal(isDateValue("DATETIME", "2026-12-18T09:30:00"), false);
  assert.equal(isDateValue("DATETIME", "2026-02-29T09:30"), false);
});

test("the day and the time of a value", () => {
  assert.equal(dayOf("2026-12-18"), "2026-12-18");
  assert.equal(dayOf("2026-12-18T09:30"), "2026-12-18");
  assert.equal(dayOf("2026-12-18Tjunk"), "");
  assert.equal(dayOf(""), "");
  assert.equal(timeOf("2026-12-18T09:30"), "09:30");
  assert.equal(timeOf("2026-12-18"), "");
});

test("moving a value to another day keeps its time", () => {
  assert.equal(withDay("DATE", "2026-12-18", "2026-12-20"), "2026-12-20");
  assert.equal(withDay("DATETIME", "2026-12-18T09:30", "2026-12-20"), "2026-12-20T09:30");
  assert.equal(withDay("DATETIME", "", "2026-12-20"), "2026-12-20T00:00");
  assert.equal(withDay("DATETIME", "2026-12-18T09:30", ""), "");
});

test("typed or pasted text", () => {
  assert.equal(parseDateText("DATE", "2026/12/1"), "2026-12-01");
  assert.equal(parseDateText("DATETIME", "2026/12/1 9:05"), "2026-12-01T09:05");
  assert.equal(parseDateText("DATETIME", "2026-12-01T13:45"), "2026-12-01T13:45");
  assert.equal(parseDateText("DATETIME", "２０２６年１２月１日　９：３０"), "2026-12-01T09:30");
  assert.equal(parseDateText("DATETIME", "2026-12-01"), "2026-12-01T00:00");
  assert.equal(parseDateText("DATETIME", "2026-12-01 25:00"), null);
  assert.equal(parseDateText("DATETIME", "tomorrow"), null);
  assert.equal(parseDateText("DATETIME", "  "), "");
});

test("how a value reads", () => {
  assert.equal(dateText("2026-12-18T09:30"), "2026-12-18 09:30");
  assert.equal(dateText("2026-12-18"), "2026-12-18");
});
