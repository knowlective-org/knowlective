// The masonry block (components/editor/masonry-block.tsx): its images are
// the blocks nested under it, laid out in columns as wide as each other, each
// image as wide as its column at its own aspect ratio, stacked without gaps.
// Dependency-free: unit tested (test/masonry.test.ts).

export const MIN_MASONRY_COLUMNS = 2;
export const MAX_MASONRY_COLUMNS = 6;
export const DEFAULT_MASONRY_COLUMNS = 3;

// The number of columns a block's prop asks for (it comes from the shared
// document): a whole number in range, else the default.
export function masonryColumns(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= MIN_MASONRY_COLUMNS && n <= MAX_MASONRY_COLUMNS ? n : DEFAULT_MASONRY_COLUMNS;
}

// The images a page shows inline (GET /api/files/<id>'s INLINE_TYPES): what
// the block takes. Other files dropped on it are refused.
export const MASONRY_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];

export function masonryImages<T extends { type: string }>(files: T[]): T[] {
  return files.filter((f) => MASONRY_IMAGE_TYPES.includes(f.type));
}
