import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_CALLOUT_TITLE, splitCallouts } from "../src/lib/markdown-callouts";

// Callouts in Markdown written through the API and MCP (lib/markdown-callouts.ts):
// "> [!NOTE]" quotes are cut out of the Markdown before BlockNote parses it.
//   pnpm --filter web test:unit

const md = (text: string) => ({ type: "markdown", text });

describe("callouts in Markdown", () => {
  test("a callout between plain Markdown", () => {
    assert.deepEqual(splitCallouts("before\n\n> [!NOTE]\n> line 1\n> - item\n\nafter"), [
      md("before\n"),
      { type: "callout", kind: "note", title: "", body: "line 1\n- item" },
      md("\nafter"),
    ]);
  });

  test("the kinds, in any case; IMPORTANT is a note and CAUTION a warning", () => {
    const kinds = ["[!tip]", "[!Warning]", "[!IMPORTANT]", "[!caution]"].map((m) => {
      const [segment] = splitCallouts(`> ${m}\n> x`);
      return segment.type === "callout" ? segment.kind : null;
    });
    assert.deepEqual(kinds, ["tip", "warning", "note", "warning"]);
  });

  test("text after the marker is the heading", () => {
    assert.deepEqual(splitCallouts("> [!WARNING]  Read this first  \n>body"), [
      { type: "callout", kind: "warning", title: "Read this first", body: "body" },
    ]);
  });

  test("the heading loses control characters and is cut to the block's limit", () => {
    const [segment] = splitCallouts(`> [!NOTE] a\u0007b${"x".repeat(MAX_CALLOUT_TITLE + 10)}`);
    assert.equal(segment.type === "callout" && segment.title.length, MAX_CALLOUT_TITLE);
    assert.ok(segment.type === "callout" && segment.title.startsWith("abx"));
  });

  test("a marker alone makes an empty callout", () => {
    assert.deepEqual(splitCallouts("> [!TIP]"), [{ type: "callout", kind: "tip", title: "", body: "" }]);
  });

  test("an unknown marker stays a quote", () => {
    assert.deepEqual(splitCallouts("> [!FOO]\n> x"), [md("> [!FOO]\n> x")]);
  });

  test("a marker on a later line of a quote doesn't start one", () => {
    assert.deepEqual(splitCallouts("> quote\n> [!NOTE]\n> x"), [md("> quote\n> [!NOTE]\n> x")]);
  });

  test("not inside fenced code", () => {
    const text = "```md\n> [!NOTE]\n> x\n```\n~~~~\n> [!TIP]\n~~~\n~~~~";
    assert.deepEqual(splitCallouts(text), [md(text)]);
  });

  test("callouts one after another, and a nested one stays in the body", () => {
    assert.deepEqual(splitCallouts("> [!NOTE]\n> a\n> > [!TIP]\n> > b\n> [!TIP] not a new one\n\n> [!WARNING]\n> c"), [
      { type: "callout", kind: "note", title: "", body: "a\n> [!TIP]\n> b\n[!TIP] not a new one" },
      md(""),
      { type: "callout", kind: "warning", title: "", body: "c" },
    ]);
  });

  test("Windows line ends", () => {
    assert.deepEqual(splitCallouts("> [!NOTE]\r\n> a\r\nafter"), [
      { type: "callout", kind: "note", title: "", body: "a" },
      md("after"),
    ]);
  });
});
