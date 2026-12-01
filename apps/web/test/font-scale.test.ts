import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { parseFontScale } from "../src/lib/font-scale";

// The user's text size (lib/font-scale.ts).
//   pnpm --filter web test:unit

describe("text size", () => {
  test("whole percents within the limits only", () => {
    assert.equal(parseFontScale("100"), 100);
    assert.equal(parseFontScale(125), 125);
    assert.equal(parseFontScale("70"), 70);
    assert.equal(parseFontScale("200"), 200);
    for (const bad of ["69", "201", "", " 100", "1e2", "110.5", "-80", "100;color:red", 110.5, NaN, Infinity, null, undefined, {}]) {
      assert.equal(parseFontScale(bad), null, String(bad));
    }
  });

  // A size in px that isn't multiplied by --font-scale wouldn't follow the
  // setting. (Sizes on a whiteboard's layer are divided by --zoom instead.)
  test("every font size in px in the app's CSS follows it", () => {
    const src = path.join(import.meta.dirname, "../src");
    const missed: string[] = [];
    for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".css")) continue;
      readFileSync(path.join(src, file), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/\bfont(-size)?:.*\d(px|pt)\b/.test(line) && !/var\(--(font-scale|zoom)\b/.test(line)) missed.push(`${file}:${i + 1} ${line.trim()}`);
        });
    }
    assert.deepEqual(missed, []);
  });
});
