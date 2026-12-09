import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { CALLOUT_KINDS, calloutEmoji, calloutKind, shownCalloutEmoji } from "../src/lib/callout";
import { calloutColors, calloutCss, hexToOklch, oklchToHex } from "../src/lib/callout-colors";
import { DEFAULT_THEME, type ThemeColors, contrastRatio } from "../src/lib/theme-tokens";

const css = readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
const cssVar = (name: string) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1].toLowerCase();

// Themes as an admin might set them: the default, blue, gray, purple, a warm
// one on a white page, and a dark primary on a tinted page.
const THEMES: ThemeColors[] = [
  DEFAULT_THEME,
  { ...DEFAULT_THEME, primary: "#1d4ed8", primaryLight: "#dbeafe", background: "#ffffff" },
  { ...DEFAULT_THEME, primary: "#222222", primaryLight: "#eeeeee", background: "#ffffff" },
  { ...DEFAULT_THEME, primary: "#6b21a8", primaryLight: "#f3e8ff", background: "#fdfcff" },
  { ...DEFAULT_THEME, primary: "#7c2d12", primaryLight: "#ffedd5", background: "#ffffff" },
  { ...DEFAULT_THEME, primary: "#0b3d2e", primaryLight: "#e0f2e9", background: "#f2f5ef" },
  { ...DEFAULT_THEME, primary: "#2b6cb0", primaryLight: "#ebf8ff", background: "#f7fafc" },
];

describe("callout colors", () => {
  test("the heading and the body text are readable (4.5:1) on every kind's background, whatever the theme", () => {
    for (const theme of THEMES) {
      const colors = calloutColors(theme);
      for (const kind of CALLOUT_KINDS) {
        const { bg, ink } = colors[kind];
        assert.ok(contrastRatio(ink, bg) >= 4.5, `${theme.primary} ${kind}: heading ${ink} on ${bg}`);
        assert.ok(contrastRatio(theme.primary, bg) >= 4.5, `${theme.primary} ${kind}: text on ${bg}`);
      }
    }
  });

  test("the kinds differ: each has its own background", () => {
    for (const theme of THEMES) {
      const colors = calloutColors(theme);
      assert.equal(new Set(CALLOUT_KINDS.map((k) => colors[k].bg)).size, CALLOUT_KINDS.length, theme.primary);
    }
  });

  test("the note follows the theme's hue; the tip and the warning keep theirs", () => {
    const blue = calloutColors(THEMES[1]);
    const purple = calloutColors(THEMES[3]);
    assert.notEqual(blue.note.bg, purple.note.bg);
    const hue = (hex: string) => hexToOklch(hex).h;
    assert.ok(Math.abs(hue(blue.tip.ink) - hue(purple.tip.ink)) < 15);
    assert.ok(Math.abs(hue(blue.warning.ink) - hue(purple.warning.ink)) < 15);
  });

  test("globals.css's defaults are the default theme's", () => {
    const colors = calloutColors(DEFAULT_THEME);
    for (const kind of CALLOUT_KINDS) {
      assert.equal(cssVar(`--color-callout-${kind}-bg`), colors[kind].bg, kind);
      assert.equal(cssVar(`--color-callout-${kind}-ink`), colors[kind].ink, kind);
    }
  });

  test("written as CSS custom properties, colors only", () => {
    assert.match(calloutCss(DEFAULT_THEME), /^:root\{(--color-callout-(note|tip|warning)-(bg|ink):#[0-9a-f]{6};?)+\}$/);
  });

  test("OKLCH round trip", () => {
    for (const hex of ["#173c3c", "#ffffff", "#000000", "#1d4ed8", "#fdefe0"]) assert.equal(oklchToHex(hexToOklch(hex)), hex);
  });
});

describe("callout props (from the shared document)", () => {
  test("an unknown kind is a note", () => {
    assert.equal(calloutKind("tip"), "tip");
    assert.equal(calloutKind("danger"), "note");
    assert.equal(calloutKind(undefined), "note");
  });

  test("one emoji is kept; text, several emoji or anything else is not", () => {
    for (const ok of ["💡", "⚠️", "👍🏽", "👨‍👩‍👧", "🇯🇵", "❤️"]) assert.equal(calloutEmoji(ok), ok, ok);
    for (const bad of ["", "a", "💡💡", "<b>", "💡 note", 42, null, "😀".repeat(9)]) assert.equal(calloutEmoji(bad), "", String(bad));
  });

  test("without an emoji of its own, the kind's", () => {
    assert.equal(shownCalloutEmoji("warning", ""), "⚠️");
    assert.equal(shownCalloutEmoji("tip", "x"), "💡");
    assert.equal(shownCalloutEmoji("bogus", "🎉"), "🎉");
  });
});
