// The user's own text size (User.fontScale), in percent of the app's usual
// size. The root layout puts it on <html> as --font-scale, which every font
// size is multiplied by (globals.css). Keep dependency-free (unit tests:
// test/font-scale.test.ts).
export const MIN_FONT_SCALE = 70;
export const MAX_FONT_SCALE = 200;
export const DEFAULT_FONT_SCALE = 100;

// A size as saved or typed in: whole percents within the limits, else null.
export function parseFontScale(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^[0-9]{1,3}$/.test(text)) return null;
  const scale = Number(text);
  return scale >= MIN_FONT_SCALE && scale <= MAX_FONT_SCALE ? scale : null;
}
