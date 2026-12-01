import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isPageId, reorderPins, withPin } from "../src/lib/pinned-pages";

// The pages pinned in a sidebar (lib/pinned-pages.ts).
//   pnpm --filter web test:unit

describe("pinned pages", () => {
  test("a new pin goes last, and pinning twice changes nothing", () => {
    assert.deepEqual(withPin(["a"], "b", true), ["a", "b"]);
    assert.deepEqual(withPin(["a", "b"], "a", true), ["a", "b"]);
    assert.deepEqual(withPin(["a", "b"], "a", false), ["b"]);
    assert.deepEqual(withPin(["a"], "x", false), ["a"]);
  });

  test("reordering keeps the ones not shown in their place", () => {
    assert.deepEqual(reorderPins(["a", "b", "c"], ["c", "a", "b"]), ["c", "a", "b"]);
    assert.deepEqual(reorderPins(["a", "hidden", "b", "c"], ["c", "b", "a"]), ["c", "hidden", "b", "a"]);
  });

  test("reordering never adds, drops or repeats a pin", () => {
    assert.deepEqual(reorderPins(["a", "b"], ["x", "b", "b", "a"]), ["b", "a"]);
    assert.deepEqual(reorderPins(["a", "b", "new"], ["b", "a"]), ["b", "a", "new"]);
    assert.deepEqual(reorderPins(["a", "b"], []), ["a", "b"]);
  });

  test("ids", () => {
    assert.equal(isPageId("e2e-home"), true);
    for (const bad of ["", "a b", "../x", "a".repeat(65), 1, null]) assert.equal(isPageId(bad), false);
  });
});
