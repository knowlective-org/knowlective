import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAIN_VIEW,
  MAX_VIEWS,
  mapViewsPeople,
  moveView,
  newViewId,
  parseViews,
  serializeViews,
  updateView,
  viewKey,
  viewsPeople,
} from "../src/lib/child-views";

test("a block without views is its table alone", () => {
  assert.deepEqual(parseViews(""), [{ id: MAIN_VIEW, name: "", layout: "table" }]);
  assert.deepEqual(parseViews("not json"), [{ id: MAIN_VIEW, name: "", layout: "table" }]);
  assert.equal(serializeViews(parseViews("")), "");
});

test("views from the shared document are checked", () => {
  const raw = JSON.stringify([
    { id: "vboard1", name: "  Kanban   board ", layout: "board", groupBy: "col1", junk: "x" },
    { id: "main", name: "All", layout: "board", filter: "ignored" },
    { id: "vboard1", name: "duplicate id", layout: "list" },
    { id: "bad id!", layout: "list" },
    { id: "vweird", layout: "spreadsheet" },
    { id: "vcal", layout: "calendar", dateBy: 5, endBy: "end1" },
    "not a view",
  ]);
  assert.deepEqual(parseViews(raw), [
    { id: "vboard1", name: "Kanban board", layout: "board", groupBy: "col1" },
    // The main view is always a table, its settings the block's props.
    { id: MAIN_VIEW, name: "All", layout: "table" },
    { id: "vcal", name: "", layout: "calendar", endBy: "end1" },
  ]);
});

test("the main view is put first when missing, and the number is limited", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, layout: "list" }));
  const views = parseViews(JSON.stringify(many));
  assert.equal(views[0].id, MAIN_VIEW);
  assert.equal(views.length, MAX_VIEWS + 1);
});

test("changing views", () => {
  let views = parseViews("");
  views = [...views, { id: "va", name: "", layout: "board", sort: "title:asc" }];
  views = updateView(views, "va", { name: "Board", sort: "", groupBy: "g" });
  assert.deepEqual(views[1], { id: "va", name: "Board", layout: "board", groupBy: "g" });
  // The main view only takes a name.
  views = updateView(views, MAIN_VIEW, { name: "Table", layout: "board", sort: "title:desc" });
  assert.deepEqual(views[0], { id: MAIN_VIEW, name: "Table", layout: "table" });
  assert.deepEqual(
    moveView(views, "va", -1).map((v) => v.id),
    ["va", MAIN_VIEW],
  );
  assert.equal(moveView(views, "va", 1), views);
  assert.deepEqual(parseViews(serializeViews(views)), views);
});

test("ids and the viewer's own filter keys", () => {
  const views = parseViews("");
  const ids = [0.5, 0.5, 0.25];
  const id = newViewId([...views, { id: newViewId(views, () => 0.5), name: "", layout: "list" }], () => ids.shift()!);
  assert.match(id, /^v[0-9a-z]{6}$/);
  assert.notEqual(id, newViewId(views, () => 0.5));
  assert.equal(viewKey("block-1", MAIN_VIEW), "block-1");
  assert.equal(viewKey("block-1", "vabc"), "block-1__vabc");
});

test("people in the views' filters are found and mapped for copies", () => {
  const filter = JSON.stringify({ owner: { kind: "people", ids: ["alice", ""] } });
  const raw = serializeViews([...parseViews(""), { id: "va", name: "", layout: "list", filter }]);
  assert.deepEqual(viewsPeople(raw), ["alice"]);
  const mapped = parseViews(mapViewsPeople(raw, (id) => (id === "alice" ? "alice2" : null)));
  assert.deepEqual(JSON.parse(mapped[1].filter!), { owner: { kind: "people", ids: ["", "alice2"] } });
  assert.equal(mapViewsPeople("", () => null), "");
});
