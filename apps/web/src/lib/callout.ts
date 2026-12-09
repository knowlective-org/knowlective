// Callout blocks (components/editor/callout-block.tsx): their kinds and how
// their props are read. The props come from the shared document, which anyone
// who can edit the page can write: read them through these. No dependencies
// (the editor, the server's schema and the API's checks use them).

export const CALLOUT_KINDS = ["note", "tip", "warning"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

// Shown while the block has no emoji of its own.
export const DEFAULT_CALLOUT_EMOJI: Record<CalloutKind, string> = {
  note: "📝",
  tip: "💡",
  warning: "⚠️",
};

// The longest emoji kept: a flag or a family with skin tones is a few code
// points; more than this isn't one emoji.
export const MAX_CALLOUT_EMOJI_LENGTH = 16;

export function calloutKind(value: unknown): CalloutKind {
  return CALLOUT_KINDS.includes(value as CalloutKind) ? (value as CalloutKind) : "note";
}

// One emoji (a single grapheme with a pictographic character in it), or ""
// for the kind's own. Anything else is "".
export function calloutEmoji(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > MAX_CALLOUT_EMOJI_LENGTH) return "";
  const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value));
  if (graphemes.length !== 1) return "";
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value) ? value : "";
}

// The emoji shown: the block's own, or its kind's.
export function shownCalloutEmoji(kind: unknown, emoji: unknown): string {
  return calloutEmoji(emoji) || DEFAULT_CALLOUT_EMOJI[calloutKind(kind)];
}
