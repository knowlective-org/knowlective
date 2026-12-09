// Callouts in Markdown written to a page (the public API and MCP:
// server/page-markdown.ts). The syntax is GitHub's alerts:
//
//   > [!NOTE] Optional heading
//   > The callout's blocks, as Markdown.
//
// NOTE, TIP and WARNING are the callout's kinds; IMPORTANT is read as a note
// and CAUTION as a warning (GitHub's other two). Case doesn't matter. Text
// after the marker is the callout's heading. The callout runs on for as long
// as the lines start with ">"; what's inside is split again, so callouts
// nest. BlockNote's Markdown parser knows none of this (a quote), so the
// Markdown is cut into runs of plain Markdown and callouts before it's parsed.
// Dependency-free: unit tested (test/markdown-callouts.test.ts).

import type { CalloutKind } from "./callout";

export type MarkdownSegment =
  | { type: "markdown"; text: string }
  | { type: "callout"; kind: CalloutKind; title: string; body: string };

// The longest heading a callout block takes (block-edit.ts's TITLE).
export const MAX_CALLOUT_TITLE = 500;

const KINDS: Record<string, CalloutKind> = {
  note: "note",
  important: "note",
  tip: "tip",
  warning: "warning",
  caution: "warning",
};

const START = /^ {0,3}>[ \t]?\[!([A-Za-z]+)\][ \t]*(.*)$/;
const QUOTE = /^ {0,3}>/;
const QUOTE_MARK = /^ {0,3}> ?/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function title(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_CALLOUT_TITLE);
}

// The Markdown as runs of plain Markdown and callouts, in order. Only lines
// outside fenced code count, and a marker only starts a callout at the start
// of a quote (not on a later line of one).
export function splitCallouts(markdown: string): MarkdownSegment[] {
  const lines = markdown.split(/\r\n|\r|\n/);
  const segments: MarkdownSegment[] = [];
  let plain: string[] = [];
  let fence: { char: string; length: number } | null = null;
  let inQuote = false;

  const flush = () => {
    if (plain.length > 0) segments.push({ type: "markdown", text: plain.join("\n") });
    plain = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length && line.trim() === close[1]) fence = null;
      plain.push(line);
      continue;
    }
    const open = FENCE.exec(line);
    if (open) {
      fence = { char: open[1][0], length: open[1].length };
      inQuote = false;
      plain.push(line);
      continue;
    }
    const start = inQuote ? null : START.exec(line);
    const kind = start ? KINDS[start[1].toLowerCase()] : undefined;
    if (start && kind) {
      const body: string[] = [];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1])) {
        i++;
        body.push(lines[i].replace(QUOTE_MARK, ""));
      }
      flush();
      segments.push({ type: "callout", kind, title: title(start[2]), body: body.join("\n") });
      inQuote = false;
      continue;
    }
    inQuote = QUOTE.test(line);
    plain.push(line);
  }
  flush();
  return segments;
}
