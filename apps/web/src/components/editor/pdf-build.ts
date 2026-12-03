import {
  PDFExporter,
  loadDefaultBodyFonts,
  strLit,
  typstDefaultSchemaMappings,
} from "@blocknote/xl-pdf-exporter";
import type { ExportBlock } from "./markdown-export";

// Building a page's PDF: BlockNote's exporter turns the blocks into Typst
// markup and compiles it with the Typst engine (WebAssembly). Nothing here
// touches the DOM or the network: the caller supplies the engine, the fonts
// and how to load files, so the same code runs in the browser and in tests.

// Font family names, as written inside the font files. The exporter's default
// fonts (loadDefaultBodyFonts) are Inter under this name; Noto Sans JP comes
// after it, for the characters Inter doesn't have.
const DEFAULT_FONT_FAMILY = "Inter 18pt";
const JAPANESE_FONT_FAMILY = "Noto Sans JP";

// Width of the text area: A4 (595pt) minus the exporter's default 48pt margins.
const CONTENT_WIDTH_PT = 499;
const PX_TO_PT = 0.75;

// Body text size in points (the exporter's default is 12, the size of the
// screen's 16px, which reads large on paper).
const FONT_SIZE_PT = 10.5;

// Added after the exporter's preamble: later rules win. Heading sizes there
// are fixed points for a 12pt body, so they're scaled down with it.
const EXTRA_PREAMBLE = [
  "#show heading.where(level: 1): set text(size: 26pt)",
  "#show heading.where(level: 2): set text(size: 18pt)",
  "#show heading.where(level: 3): set text(size: 14pt)",
  "#show heading.where(level: 4): set text(size: 12pt)",
  "#show heading.where(level: 5): set text(size: 10.5pt)",
  "#show heading.where(level: 6): set text(size: 9.5pt)",
  "#show figure.caption: set text(size: 9pt)",
].join("\n");

// A column without a width has the editor's default (BlockNote's EMPTY_CELL_WIDTH).
const DEFAULT_COLUMN_PX = 120;

// The `columns:` line the exporter writes for a table.
const TABLE_COLUMNS = /^#table\(\n {2}columns: [^\n]*,\n/;

// Column widths as shares of the space the table is in, never more than all
// of it: the editor's widths are pixels, and a table wider than the page (or
// than the column or indent it sits in) ran off the paper. Null when no
// column has a width: the exporter then sizes them to their content, which
// Typst already keeps within the space.
function tableColumns(widths: readonly (number | null | undefined)[] | undefined): string | null {
  if (!widths?.length || widths.every((w) => !w)) return null;
  const px = widths.map((w) => (w && w > 0 ? w : DEFAULT_COLUMN_PX));
  const total = px.reduce((sum, w) => sum + w, 0);
  const share = Math.min(1 / total, 1 / (CONTENT_WIDTH_PT / PX_TO_PT));
  return `(${px.map((w) => `${(w * share * 100).toFixed(2)}%`).join(", ")})`;
}

// A long run of letters, digits and symbols without a space (a URL, an id)
// has nowhere to break and ran out of its cell: inside tables, such runs may
// break between any two characters.
const BREAK_LONG_RUNS = '#show regex("[!-~]{16,}"): it => it.text.clusters().join("\\u{200B}")';

export type PdfBuildOptions = {
  title: string;
  // The Typst compiler: a URL to its .wasm file, or the file's bytes.
  wasm: string | URL | Uint8Array;
  // Noto Sans JP (regular and bold), as TTF bytes.
  japaneseFonts: Promise<Uint8Array[]>;
  // The bytes of an image in the page, in a format Typst reads (PNG, JPEG,
  // GIF, SVG). Rejects if the image can't be loaded.
  loadImage: (url: string) => Promise<Blob>;
  // A Mermaid diagram as a PNG, or null if it can't be drawn.
  drawMermaid: (code: string) => Promise<{ png: Uint8Array; widthPx: number } | null>;
  // The document's language ("ja" / "en"), and the alt text of a diagram in it.
  lang: string;
  mermaidAlt: string;
};

type MappingArgs = [block: ExportBlock, exporter: PdfExporter, ...rest: unknown[]];
type Mapping = (...args: MappingArgs) => string | Promise<string>;
// The exporter's types are tied to the editor's schema; this file only deals
// in the standard blocks' shapes (markdown-export.ts) plus `mermaid`.
type PdfExporter = PDFExporter<never, never, never>;

// `blocks`: the page's blocks after prepareBlocksForExport(…, { mermaid: "keep" }).
export async function buildPdf(schema: unknown, blocks: ExportBlock[], options: PdfBuildOptions): Promise<Blob> {
  const defaults = typstDefaultSchemaMappings;
  const defaultImage = defaults.blockMapping.image as unknown as Mapping;
  const defaultTable = defaults.blockMapping.table as unknown as Mapping;

  const blockMapping: Record<string, Mapping> = {
    ...(defaults.blockMapping as unknown as Record<string, Mapping>),

    // An image that can't be loaded (an external URL that refuses, a deleted
    // file) becomes a link instead of failing the whole export.
    image: async (block, exporter, ...rest) => {
      try {
        return await defaultImage(block, exporter, ...rest);
      } catch {
        const url = String(block.props?.url ?? "");
        const label = String(block.props?.name || block.props?.caption || url);
        return url ? `#link(${strLit(url)})[#${strLit(label)}]` : "";
      }
    },

    // A table: kept within the width it has, its long words broken.
    table: async (block, exporter, ...rest) => {
      let typst = await defaultTable(block, exporter, ...rest);
      const content = block.content as { columnWidths?: (number | null | undefined)[] } | undefined;
      const columns = tableColumns(content?.columnWidths);
      if (columns) typst = typst.replace(TABLE_COLUMNS, `#table(\n  columns: ${columns},\n`);
      return `#[\n${BREAK_LONG_RUNS}\n${typst}\n]`;
    },

    // Mermaid diagram: the drawn diagram; its source if it can't be drawn.
    mermaid: async (block, exporter) => {
      const code = String(block.props?.code ?? "").trim();
      if (!code) return "";
      const drawn = await options.drawMermaid(code).catch(() => null);
      if (!drawn) return `#raw(${strLit(code)}, block: true, lang: "mermaid")`;
      const path = exporter.registerImageBytes(`mermaid:${code}`, drawn.png);
      const width = Math.min(drawn.widthPx * PX_TO_PT, CONTENT_WIDTH_PT).toFixed(1);
      return `#figure(image(${strLit(path)}, width: ${width}pt), alt: ${strLit(options.mermaidAlt)})`;
    },
  };

  const exporter = new PDFExporter(
    schema as never,
    { ...defaults, blockMapping } as never,
    {
      fontFamily: [DEFAULT_FONT_FAMILY, JAPANESE_FONT_FAMILY],
      fontSize: FONT_SIZE_PT,
      fonts: Promise.all([loadDefaultBodyFonts(), options.japaneseFonts]).then((sets) => sets.flat()),
      wasm: options.wasm,
      resolveFileUrl: options.loadImage,
    },
  );

  // The exporter has no option for heading sizes: its preamble method gets
  // our rules appended (on this instance only).
  const withPreamble = exporter as unknown as { preamble: (options: unknown) => string };
  const basePreamble = withPreamble.preamble.bind(exporter);
  withPreamble.preamble = (options) => `${basePreamble(options)}\n${EXTRA_PREAMBLE}`;

  // The page title is the document's one H1, as on screen.
  const titleBlock: ExportBlock = {
    type: "heading",
    props: { level: 1 },
    content: [{ type: "text", text: options.title, styles: {} }],
    children: [],
  };
  const result = await exporter.toPDF([titleBlock, ...blocks] as never[], { title: options.title, lang: options.lang });
  if (result.error) {
    throw new Error(result.compileErrors.map((e) => e.message).join("\n") || "PDF compile failed");
  }
  return result.blob;
}
