import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_MASONRY_COLUMNS, masonryColumns, masonryImages } from "../src/lib/masonry";

// The masonry block's prop and the files it takes (lib/masonry.ts). The prop
// comes from the shared document: anyone who can edit the page writes it.
//   pnpm --filter web test:unit

describe("masonry block", () => {
  test("the columns: a whole number from 2 to 6, else the default", () => {
    assert.equal(masonryColumns(2), 2);
    assert.equal(masonryColumns(6), 6);
    assert.equal(masonryColumns("4"), 4);
    for (const bad of [1, 7, 0, -3, 2.5, "3.5", "", "x", null, undefined, {}, NaN, Infinity]) {
      assert.equal(masonryColumns(bad), DEFAULT_MASONRY_COLUMNS, String(bad));
    }
  });

  test("only images shown in the page are taken", () => {
    const files = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml", "application/pdf", "image/heic", ""].map(
      (type) => ({ type }),
    );
    assert.deepEqual(
      masonryImages(files).map((f) => f.type),
      ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"],
    );
  });
});
