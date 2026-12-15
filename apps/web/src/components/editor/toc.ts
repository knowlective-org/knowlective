// The headings a table of contents lists (toc-block.tsx, page-toc.tsx, and
// the export: markdown-export.ts), in the order they're in the page: every
// heading block, nested ones too (in toggles, columns…), and the titles of
// child page tables and extended tables (when they have one), as headings
// one level below the heading before them (H2 before any). No dependencies
// (unit tests: test/toc.test.ts).

type TocSourceBlock = { id?: string; type?: string; props?: Record<string, unknown>; content?: unknown; children?: TocSourceBlock[] };

export type TocHeading = { id: string; level: number; text: string; content: unknown[] };

// Blocks whose title (props.title) is listed as a heading.
const TITLED_BLOCKS = new Set(["childTable", "gridTable"]);

export function tocHeadings(blocks: readonly TocSourceBlock[]): TocHeading[] {
  const out: TocHeading[] = [];
  // The level of the last heading so far (1: none yet, so a title is an H2).
  let last = 1;
  const visit = (list: readonly TocSourceBlock[]) => {
    for (const b of list) {
      if (b.type === "heading" && Array.isArray(b.content)) {
        const text = inlineText(b.content).replace(/\s+/g, " ").trim();
        const level = Math.min(6, Math.max(2, Number(b.props?.level ?? 2)));
        if (text) {
          out.push({ id: String(b.id ?? ""), level, text, content: b.content });
          last = level;
        }
      } else if (b.type && TITLED_BLOCKS.has(b.type) && typeof b.props?.title === "string") {
        const text = b.props.title.replace(/\s+/g, " ").trim();
        if (text) out.push({ id: String(b.id ?? ""), level: Math.min(6, last + 1), text, content: [{ type: "text", text, styles: {} }] });
      }
      visit(b.children ?? []);
    }
  };
  visit(blocks);
  return out;
}

// The text of inline content (links' text, mentions as "@"; names aren't in
// the document).
function inlineText(content: unknown[]): string {
  return content
    .map((item) => {
      const i = item as { type?: string; text?: unknown; content?: unknown };
      if (i.type === "text") return String(i.text ?? "");
      if (i.type === "link" && Array.isArray(i.content)) return inlineText(i.content);
      if (i.type === "mention") return "@";
      return "";
    })
    .join("");
}
