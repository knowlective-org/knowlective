// The configs (type, props, content) of knowlective's own blocks, shared by
// the editor (the React specs in *-block.tsx) and the server (lib/api/
// blocks-schema.ts, which reads and writes page documents without React).
// Keep dependency-free.
//
// Block types and props are saved in page documents: never remove or rename a
// type once released (pages using it would no longer load).

export const BLOCK_CONFIGS = {
  childPages: {
    type: "childPages",
    propSchema: {
      // Shown above the list; empty shows the placeholder title.
      title: { default: "" },
      depth: { default: 1 },
      // The order for everyone (each level's pages among themselves):
      // "<key>:asc" / "<key>:desc" (title, createdAt, updatedAt), or "" for
      // the pages' own order. Each viewer can pick their own over it.
      sort: { default: "" },
    },
    content: "none",
  },
  childTable: {
    type: "childTable",
    propSchema: {
      // Shown above the table; empty shows the placeholder title.
      title: { default: "" },
      // JSON array of column keys (built-in names or column ids) in display
      // order, the title column excluded (always first). Keys missing from it, e.g.
      // newly added columns, follow in their default order.
      order: { default: "" },
      // JSON array of column keys (built-in names or column ids). By default
      // the creation columns are hidden.
      hidden: { default: JSON.stringify(["createdAt", "createdBy"]) },
      // "<key>:asc" / "<key>:desc", or "" for creation order.
      sort: { default: "" },
      // The filter for everyone (lib/table-view.ts: JSON, a condition per
      // column key), or "" for none. Each viewer can have their own instead.
      filter: { default: "" },
      // A linked view's page (lib/linked-views.ts): "" shows this page's own
      // child pages, LINKED_UNSET one not chosen yet, a page id that page's.
      source: { default: "" },
      // The summary row (lib/child-table-summary.ts: JSON, what each column
      // shows by its key), or "" for none.
      summary: { default: "" },
      // The view tabs (lib/child-views.ts: JSON, each view's layout and
      // settings; the first table's are the props above), or "" for the
      // table alone.
      views: { default: "" },
    },
    content: "none",
  },
  childBoard: {
    type: "childBoard",
    propSchema: {
      // Shown above the board; empty shows the placeholder title.
      title: { default: "" },
      // Id of the select column the cards are grouped by. Empty (or a column
      // that no longer exists) uses the page's first select column.
      groupBy: { default: "" },
      // Id of a select or user column splitting the cards into one board per
      // value (sub-groups), each with the same lanes. Empty: one board.
      subGroupBy: { default: "" },
      // The order of the cards in each lane, for everyone: as the child page
      // table's `sort`, or "" for the pages' own order. Each viewer can pick
      // their own over it.
      sort: { default: "" },
      // The filter for everyone (lib/table-view.ts: JSON, a condition per
      // column key), or "" for none. Each viewer can have their own instead.
      filter: { default: "" },
      // A linked view's page (lib/linked-views.ts): "" shows this page's own
      // child pages, LINKED_UNSET one not chosen yet, a page id that page's.
      source: { default: "" },
    },
    content: "none",
  },
  childCalendar: {
    type: "childCalendar",
    propSchema: {
      // Shown above the calendar; empty shows the placeholder title.
      title: { default: "" },
      // Where each card's date comes from: a date column's id, or "createdAt"
      // / "updatedAt". Empty (or a column that no longer exists) uses the
      // page's first date column.
      dateBy: { default: "" },
      // Calendar or Gantt chart, for everyone who sees the block.
      layout: { default: "calendar" },
      // What the Gantt chart spans: "week", "month", "quarter" (3 months), "year" or "threeYears".
      ganttRange: { default: "month" },
      // The Gantt chart's end dates: a date column's id, "none", or empty for
      // the first date column other than the one for the start.
      endBy: { default: "" },
      // The filter for everyone (lib/table-view.ts: JSON, a condition per
      // column key), or "" for none. Each viewer can have their own instead.
      filter: { default: "" },
      // A linked view's page (lib/linked-views.ts): "" shows this page's own
      // child pages, LINKED_UNSET one not chosen yet, a page id that page's.
      source: { default: "" },
    },
    content: "none",
  },
  linkPreview: {
    type: "linkPreview",
    propSchema: {
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
      image: { default: "" },
      siteName: { default: "" },
    },
    content: "none",
  },
  mermaid: {
    type: "mermaid",
    propSchema: {
      code: { default: "" },
    },
    content: "none",
  },
  // Images in columns, each at its own aspect ratio, stacked without gaps
  // (masonry-block.tsx). The images are the blocks nested under it.
  masonry: {
    type: "masonry",
    propSchema: {
      // How many columns (lib/masonry.ts: 2–6).
      columns: { default: 3 },
    },
    content: "none",
  },
  pdf: {
    type: "pdf",
    propSchema: {
      url: { default: "" },
      name: { default: "" },
    },
    content: "none",
  },
  videoEmbed: {
    type: "videoEmbed",
    propSchema: {
      url: { default: "" },
    },
    content: "none",
  },
  chat: {
    type: "chat",
    // The messages are rows on the server, keyed by the block's id
    // (lib/chat.ts): nothing about them is in the document.
    propSchema: {
      // Shown in the header (and alone when folded); empty shows "Chat".
      title: { default: "" },
    },
    content: "none",
  },
  // Another page's whiteboard, shown read-only (whiteboard-embed-block.tsx).
  // Only the page's id is in the document: each viewer gets the board (and
  // its title) with their own access, or nothing.
  whiteboard: {
    type: "whiteboard",
    propSchema: {
      pageId: { default: "" },
      // Only a part of the board shown: its items' and groups' ids
      // (lib/whiteboard-focus.ts, JSON); "" for all of it.
      focus: { default: "" },
    },
    content: "none",
  },
  // A callout (callout-block.tsx): a box with an emoji and a heading, holding
  // the blocks nested under it (its children). Read the props through
  // lib/callout.ts (they come from the shared document).
  callout: {
    type: "callout",
    propSchema: {
      // "note" / "tip" / "warning": the box's colors and its default emoji and heading.
      kind: { default: "note" },
      // One emoji; "" for the kind's.
      emoji: { default: "" },
      // The heading; "" for the kind's name, in the viewer's language.
      title: { default: "" },
    },
    content: "none",
  },
  // A table of contents (toc-block.tsx): the page's headings, made as they
  // are shown. Nothing of them is in the block.
  toc: {
    type: "toc",
    propSchema: {},
    content: "none",
  },
  maskedText: {
    type: "maskedText",
    propSchema: {
      // The text sealed with a passphrase in the browser (lib/secret-text.ts);
      // "" until something is locked in it. Never the plain text.
      sealed: { default: "" },
    },
    content: "none",
  },
  // A to-do item (the slash menu's TODO, in place of BlockNote's check list).
  todo: {
    type: "todo",
    propSchema: {
      checked: { default: false },
      // A user id, "" for nobody. Names come from the server, for those who
      // can open the page (people-actions.ts).
      assignee: { default: "" },
      // YYYY-MM-DD, "" for none.
      due: { default: "" },
      // Who ticked it (a user id) and when (ISO), "" while it isn't done.
      // Written by the ticking person's browser: like the rest of the
      // document, anyone who can edit the page could change them.
      doneBy: { default: "" },
      doneAt: { default: "" },
    },
    content: "inline",
  },
  // A text template (text-template-block.ts): plain text kept to be copied
  // with its button. "plain": no styles, links or mentions in it.
  textTemplate: {
    type: "textTemplate",
    propSchema: {},
    content: "plain",
  },
} as const;

// Props added to BlockNote's code block (its type and `language` stay
// BlockNote's). `preview`: "" none, "below" the result under the code, "only"
// the result in place of the code (code-preview.ts; for the languages it can
// show).
export const CODE_BLOCK_EXTRA_PROPS = {
  preview: { default: "" },
} as const;

// Body headings start at H2: the page title is the page's one H1.
export const HEADING_LEVELS = [2, 3, 4, 5, 6] as const;

// knowlective's own inline content (inside a block's text), shared the same way.
export const INLINE_CONFIGS = {
  // A mention (@name): the person's user id; their name is shown from the
  // page's people (page-people.ts). Mentioning notifies them
  // (server/notifications.ts).
  mention: {
    type: "mention",
    propSchema: {
      userId: { default: "" },
    },
    content: "none",
  },
} as const;
