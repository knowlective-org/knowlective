// The callouts' colors (components/editor/callout-block.tsx), made from the
// site's theme (lib/theme-tokens.ts) so they follow it: each kind has a hue of
// its own (the note takes the theme's primary color's, the tip green, the
// warning amber), with the lightness of the page's background and the
// strength of the primary color. Worked out in OKLCH, where lightness is what
// the eye sees, so the three kinds look alike but for their hue.
//
// Readable whatever the theme: the heading's color (`ink`) is darkened until
// it has a contrast of 4.5:1 on the callout's background, and the background
// lightened if the body text (the primary color) doesn't have it there.
// No dependencies (the root layout writes them; unit tests:
// test/callout-colors.test.ts, which also checks globals.css's defaults).

import { CALLOUT_KINDS, type CalloutKind } from "./callout";
import { type ThemeColors, contrastRatio } from "./theme-tokens";

type Oklch = { l: number; c: number; h: number };

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

// Linear sRGB of a color (out of 0–1 when it's outside sRGB).
function linearRgb({ l: L, c, h }: Oklch): [number, number, number] {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

// #rrggbb of a color; outside sRGB, its chroma is lowered until it fits.
export function oklchToHex(color: Oklch): string {
  let low = 0;
  let high = color.c;
  let rgb = linearRgb(color);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (inGamut(linearRgb({ ...color, c: mid }))) low = mid;
      else high = mid;
    }
    rgb = linearRgb({ ...color, c: low });
  }
  return `#${rgb
    .map((v) => Math.round(Math.min(1, Math.max(0, fromLinear(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const HUES: Record<Exclude<CalloutKind, "note">, number> = { tip: 150, warning: 70 };

export type CalloutColors = Record<CalloutKind, { bg: string; ink: string }>;

export function calloutColors(theme: ThemeColors): CalloutColors {
  const page = hexToOklch(theme.background);
  const primary = hexToOklch(theme.primary);
  // A theme in grays gives gray-ish callouts; a vivid one, stronger colors.
  const strength = clamp(primary.c / 0.06, 0.6, 1.6);
  const colors = {} as CalloutColors;
  for (const kind of CALLOUT_KINDS) {
    const h = kind === "note" ? primary.h : HUES[kind];
    // The note of a gray theme stays gray.
    const tint = kind === "note" ? Math.min(1, primary.c / 0.03) : 1;
    let bgL = clamp(page.l - 0.025, 0.88, 0.97);
    let bg = oklchToHex({ l: bgL, c: 0.035 * strength * tint, h });
    // The body text has to be readable on it: lighter (and paler) if not.
    while (contrastRatio(theme.primary, bg) < 4.5 && bgL < 0.995) {
      bgL = Math.min(0.995, bgL + 0.01);
      bg = oklchToHex({ l: bgL, c: 0.02 * tint, h });
    }
    let inkL = 0.5;
    let ink = oklchToHex({ l: inkL, c: 0.1 * strength * tint, h });
    while (contrastRatio(ink, bg) < 4.5 && inkL > 0.2) {
      inkL -= 0.01;
      ink = oklchToHex({ l: inkL, c: 0.1 * strength * tint, h });
    }
    colors[kind] = { bg, ink };
  }
  return colors;
}

// The CSS custom properties (as globals.css names them): appended to the
// theme's <style> by the root layout.
export function calloutCss(theme: ThemeColors): string {
  const colors = calloutColors(theme);
  return `:root{${CALLOUT_KINDS.map((k) => `--color-callout-${k}-bg:${colors[k].bg};--color-callout-${k}-ink:${colors[k].ink}`).join(";")}}`;
}
