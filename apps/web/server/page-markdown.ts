import { type ExportBlock, prepareBlocksForExport } from "../src/components/editor/markdown-export";
import { type ImportedBlock, mermaidFromCodeBlock, todoFromChecklist } from "../src/components/editor/markdown-import";
import { registerMarkdownBridge } from "../src/lib/markdown-bridge";
import { type MarkdownSegment, splitCallouts } from "../src/lib/markdown-callouts";
import { calloutKind } from "../src/lib/callout";
import { tocHeadings } from "../src/components/editor/toc";

// Markdown ↔ page documents for the public API (src/lib/api/), through the
// bridge in src/lib/markdown-bridge.ts. Headings map one to one ("## " is the
// page's H2), so what the API returns can be sent back unchanged. The title
// is separate (the page's one H1): a "# " in the body becomes an H2, as in
// the editor; ```mermaid becomes a diagram, as when a file is expanded;
// "> [!NOTE]" (GitHub's alerts) becomes a callout, and a callout is read
// back the same way.

// BlockNote (with jsdom) is loaded on the first conversion, not at startup:
// it's large, and only the API uses it.
let engine: Promise<typeof import("./markdown-engine.mjs")> | null = null;
const load = () => (engine ??= import("./markdown-engine.mjs"));

function adjustImported(blocks: ImportedBlock[]): ImportedBlock[] {
  return blocks.map((original) => {
    // "- [ ] …" makes a TODO, as in the editor.
    const block = todoFromChecklist(original);
    const diagram = mermaidFromCodeBlock(block);
    if (diagram) return diagram;
    const children = block.children ? adjustImported(block.children) : block.children;
    if (block.type === "heading" && Number(block.props?.level ?? 1) < 2) {
      return { ...block, props: { ...block.props, level: 2 }, children };
    }
    return { ...block, children };
  });
}

// Callouts nested deeper than this stay quotes.
const MAX_CALLOUT_DEPTH = 8;

// The Markdown as blocks, with "> [!NOTE]" quotes as callouts
// (lib/markdown-callouts.ts): the Markdown between them is parsed as it is,
// and a callout's lines become its nested blocks.
async function parseBlocks(e: Awaited<ReturnType<typeof load>>, markdown: string, depth = 0): Promise<ImportedBlock[]> {
  const segments: MarkdownSegment[] = depth < MAX_CALLOUT_DEPTH ? splitCallouts(markdown) : [{ type: "markdown", text: markdown }];
  const blocks: ImportedBlock[] = [];
  for (const segment of segments) {
    if (segment.type === "markdown") {
      if (segment.text.trim()) blocks.push(...adjustImported((await e.parseMarkdown(segment.text)) as ImportedBlock[]));
      continue;
    }
    const children = await parseBlocks(e, segment.body, depth + 1);
    blocks.push({
      type: "callout",
      props: { kind: segment.kind, title: segment.title },
      // The box holds at least one block to write in.
      children: children.length > 0 ? children : [{ type: "paragraph" }],
    });
  }
  return blocks;
}

type ExportOptions = Parameters<typeof prepareBlocksForExport>[1];

// Columns' blocks one after another (first column first), as the export
// writes them: a callout in a column is then written as one too.
function liftColumns(blocks: ExportBlock[]): ExportBlock[] {
  return blocks.flatMap((b) => (b.type === "columnList" || b.type === "column" ? liftColumns(b.children ?? []) : [b]));
}

// The blocks as Markdown, with callouts as "> [!NOTE] heading" quotes of
// their blocks: what markdownToBody makes callouts of (lib/markdown-callouts.ts),
// so what's read can be written back. BlockNote's exporter can't write that,
// so the blocks between callouts are exported on their own. Only callouts
// where the writing side reads them (at the top, in columns, in callouts);
// one nested in another block (a list item's) is written as the export does.
async function renderMarkdown(e: Awaited<ReturnType<typeof load>>, blocks: ExportBlock[], options: ExportOptions): Promise<string> {
  const lifted = liftColumns(blocks);
  // Without callouts, exactly what the export writes.
  if (!lifted.some((b) => b.type === "callout")) return e.blocksToMarkdown(prepareBlocksForExport(blocks, options));
  const parts: string[] = [];
  let run: ExportBlock[] = [];
  const flush = async () => {
    if (run.length === 0) return;
    const markdown = (await e.blocksToMarkdown(prepareBlocksForExport(run, options))).replace(/^\n+/, "").trimEnd();
    if (markdown) parts.push(markdown);
    run = [];
  };
  for (const b of lifted) {
    if (b.type !== "callout") {
      run.push(b);
      continue;
    }
    await flush();
    const title = String(b.props?.title ?? "").replace(/\s+/g, " ").trim();
    const marker = `[!${calloutKind(b.props?.kind).toUpperCase()}]${title ? ` ${title}` : ""}`;
    const body = (await renderMarkdown(e, b.children ?? [], options)).replace(/^\n+/, "").trimEnd();
    parts.push([marker, ...(body ? body.split("\n") : [])].map((line) => (line ? `> ${line}` : ">")).join("\n"));
  }
  await flush();
  return parts.length > 0 ? `${parts.join("\n\n")}\n` : "";
}

export function startMarkdownBridge() {
  registerMarkdownBridge({
    async markdownToBody(markdown) {
      const e = await load();
      const blocks = await parseBlocks(e, markdown);
      // A page always has a block.
      return e.blocksToUpdate(blocks.length > 0 ? blocks : [{ type: "paragraph" }]);
    },
    // knowlective's own blocks become standard Markdown, as in the editor's
    // export: diagrams as ```mermaid, child page blocks as links to the child
    // pages the reader can see, attachments as absolute links.
    async bodyToMarkdown(state, options) {
      const e = await load();
      const blocks = e.stateToBlocks(state) as ExportBlock[];
      // The whole page's headings, for tables of contents in any run.
      return renderMarkdown(e, blocks, { ...options, mermaid: "code", headings: tocHeadings(blocks) });
    },
    async bodyToBlocks(state) {
      return (await load()).stateToBlocks(state);
    },
  });
}
