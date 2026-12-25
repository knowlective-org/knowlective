import { SLIDE_ERROR_MESSAGES, slideList } from "@/lib/api/slides";
import { type SlideError, addSlideTo, approveSlideFiles, moveSlideTo, removeSlide, setSlideFlagFor } from "@/lib/presentation-ops";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import * as z from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { atLeast, canEditPage } from "shared";
import { prisma } from "@/lib/db";
import { getPageAccess, getVisibleTree, getVisibleTrees } from "@/lib/page-access";
import { pageDetail } from "@/lib/api/http";
import { MAX_MARKDOWN_BYTES, currentPageState, markdownToBody } from "@/lib/api/page-content";
import { chatMessages, pageChats } from "@/lib/api/chat";
import { adoptFilesInBody } from "@/lib/file-copy";
import { changeWhiteboard, editPageBody, replacePageContent } from "@/lib/collab-events";
import { insertChildPage } from "@/lib/page-create";
import { MAX_TITLE_LENGTH, normalizeTitle } from "@/lib/page-title";
import { searchPages, type SnippetPart } from "@/lib/search";
import { resolveShortcuts, shortcutTarget } from "@/lib/shortcuts";
import { getPublicUrl } from "@/lib/site-url";
import { docNotices } from "@/lib/doc-notices";
import { readItems } from "@/lib/whiteboard";
import { imageFileIds, planWhiteboardChange } from "@/lib/whiteboard-ops";
import { MAX_CHAT_MESSAGE_LENGTH } from "@/lib/chat";
import { postChat, siteChatWords } from "@/lib/chat-post";
import type { SectionError } from "@/lib/body-edit";
import { childProperties } from "@/lib/api/child-properties";
import { MAX_TABLE_ROWS, listPageTables, readPageTable } from "@/lib/api/page-tables";
import {
  MAX_BLOCKS,
  type BlockWriteResult,
  blockProblem,
  createGridTable,
  deleteBlock,
  deleteGridPart,
  insertBlocks,
  insertGridColumn,
  insertGridRows,
  listPageBlocks,
  updateBlock,
} from "@/lib/api/blocks";
import { MAX_GRID_COLUMNS, MAX_GRID_ROWS } from "@/components/editor/grid-table-config";
import { cellValue, columnRule, gridTitle, toRule } from "@/lib/api/grid-input";
import { pagePeople } from "@/lib/page-people";
import { type PageDeleteError, trashPage } from "@/lib/api/page-delete";
import { sendPageMessage } from "@/lib/page-message";
import { MAX_MESSAGE_LENGTH, MAX_MESSAGE_RECIPIENTS } from "@/lib/page-message-text";
import { recordUsage } from "@/lib/usage";
import { type ExportError, createPageExport } from "@/lib/page-transfer/export";
import { type ImportError, importPages } from "@/lib/page-transfer/import";
import { importJson } from "@/lib/api/page-transfer";
import type { McpCaller } from "./auth";

// The MCP server's tools. Each acts as the caller (lib/mcp/auth.ts) through
// the same functions as the screens and the public API (/api/v1): the same
// access checks (lib/page-access.ts, canEditPage), page locks, block locks,
// history, search index and notifications. Nothing here decides access by
// itself. A READ caller is offered the reading tools only.
//
// Writes never replace a whole body (lib/body-edit.ts): pages are written by
// creating them, renaming them, adding at the end, or replacing one section.

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (data: unknown): Result => ({ content: [{ type: "text", text: JSON.stringify(data, null, 1) }] });
const fail = (message: string): Result => ({ content: [{ type: "text", text: message }], isError: true });

const NOT_FOUND = "The page doesn't exist, or you can't see it.";
const MAX_LIST = 500;
const MAX_TODOS = 100;

const pageId = z.string().min(1).max(64).describe("The page's id");
const markdown = z
  .string()
  .max(MAX_MARKDOWN_BYTES)
  .describe(
    "Markdown. \"## \" is a level-2 heading (\"# \" becomes one too: the title is the page's only H1); \"- [ ] \" makes a TODO; ```mermaid makes a diagram; a quote starting \"> [!NOTE]\", \"> [!TIP]\" or \"> [!WARNING]\" makes a callout (text after the marker is its heading; the quote's other lines are its content, as Markdown).",
  );

const snippet = (parts: SnippetPart[] | null) => (parts ? parts.map((p) => (p.hit ? `**${p.text}**` : p.text)).join("") : null);

async function pageUrl(id: string): Promise<string> {
  return `${await getPublicUrl()}/pages/${id}`;
}

// The page as a writer reaches it: visible, a document, editable, not locked.
async function editableDocument(userId: string, id: string): Promise<{ rootId: string } | Result> {
  const access = await getPageAccess(prisma, userId, id);
  if (!access) return fail(NOT_FOUND);
  if (!atLeast(access.access, "EDIT")) return fail("You can't edit this page.");
  if (!canEditPage(access)) return fail("The page is locked.");
  const page = await prisma.page.findUniqueOrThrow({ where: { id }, select: { kind: true } });
  if (page.kind !== "DOCUMENT") return fail("The page isn't a document (a whiteboard or a shortcut).");
  return { rootId: access.rootId };
}

const EXPORT_ERRORS: Record<ExportError, string> = {
  not_found: NOT_FOUND,
  slide: "A slide is copied with its presentation: export the presentation.",
  too_many_pages: "Too many pages to copy at once (at most 500, slides included). Copy a part of them.",
};

function importErrorText(error: ImportError): string {
  switch (error.code) {
    case "not_allowed":
      return "The page to copy under doesn't exist, or you can't edit it.";
    case "locked":
      return "The page to copy under is locked with its child pages.";
    case "not_here":
      return "Pages can be copied under a document or a whiteboard only.";
    case "too_deep":
      return "The pages would be nested too deep there.";
    case "bad_url":
      return "That isn't a link from export_page (\"https://<site>/api/v1/exports/knx_…\").";
    case "unreachable":
      return "The link couldn't be fetched: it's unknown, expired or used already (each works once, for 10 minutes; make a new one with export_page), or its site can't be reached from here.";
    case "bundle":
      return error.problem === "too_many_pages"
        ? "Too many pages to copy at once (at most 500)."
        : "What the link gave isn't pages this site can read (another version of knowlective?).";
    case "too_many_slides":
      return "A presentation in it has more slides than allowed.";
  }
}

function blockResult(result: BlockWriteResult): string | null {
  if ("problem" in result) return blockProblem(result.problem);
  if ("error" in result) {
    switch (result.error) {
      case "not_found":
        return NOT_FOUND;
      case "forbidden":
        return "You can't edit this page.";
      case "page_locked":
        return "The page is locked.";
      case "not_document":
        return "The page isn't a document (a whiteboard or a shortcut).";
    }
  }
  return null;
}

function sectionProblem(error: SectionError): string {
  switch (error.code) {
    case "heading_not_found":
      return "No top-level heading with that text (and level / occurrence) in the page. Read the page with get_page for its headings.";
    case "heading_ambiguous":
      return `${error.count} headings have that text. Pass "level" or "occurrence" (1-based) to choose one.`;
    case "custom_blocks":
      return `The section holds blocks Markdown can't carry back unchanged (${error.types.join(", ")}), so it isn't replaced. Edit it in the page, or add to the page with append_to_page.`;
    case "blocks_locked":
      return "Some blocks in the section are locked.";
  }
}

// Counts each tool call for the usage dashboard (lib/usage.ts): a tool
// annotated read-only as a read, any other as a write.
function countCalls(server: McpServer, caller: McpCaller) {
  type Register = (name: string, config: { annotations?: { readOnlyHint?: boolean } }, callback: (...args: unknown[]) => unknown) => unknown;
  const register = server.registerTool.bind(server) as unknown as Register;
  const counted: Register = (name, config, callback) =>
    register(name, config, (...args: unknown[]) => {
      const metric = config.annotations?.readOnlyHint ? "read" : "write";
      recordUsage(prisma, { userId: caller.userId, channel: "MCP", metric, via: caller.via, detail: name });
      return callback(...args);
    });
  (server as unknown as { registerTool: Register }).registerTool = counted;
}

export function registerTools(server: McpServer, caller: McpCaller) {
  countCalls(server, caller);
  const { userId } = caller;
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    "search",
    {
      title: "Search pages",
      description:
        "Search the pages you can open, by words or by meaning (chosen from the query unless `mode` is given): their text, chats and attachments. Returns up to 50 pages with where they matched (**hits** in bold).",
      inputSchema: z.object({
        query: z.string().min(1).max(100),
        mode: z.enum(["keyword", "semantic"]).optional().describe("\"keyword\": pages with every word; \"semantic\": also pages close in meaning"),
      }),
      annotations: readOnly,
    },
    async ({ query, mode }) => {
      const outcome = await searchPages(userId, query, mode);
      const origin = await getPublicUrl();
      return json({
        mode: outcome.mode,
        results: outcome.results.map((r) => ({
          id: r.id,
          title: r.title,
          path: r.path,
          url: `${origin}/pages/${r.id}`,
          snippet: snippet(r.snippet),
          chat: snippet(r.matchedChat),
          file: r.matchedFile ? { name: r.matchedFile.name, snippet: snippet(r.matchedFile.snippet) } : null,
          updatedAt: r.updatedAt,
        })),
      });
    },
  );

  server.registerTool(
    "list_pages",
    {
      title: "List pages",
      description:
        "The page tree you can see: knowledge roots and their pages, or the pages under `parentId`, down to `depth` levels. A page with more pages below than shown has `more` set (list again with it as `parentId`).",
      inputSchema: z.object({
        parentId: pageId.optional().describe("List the pages under this one (default: from the top of every knowledge root)"),
        depth: z.number().int().min(1).max(10).optional().describe("Levels to go down (default 2)"),
      }),
      annotations: readOnly,
    },
    async ({ parentId, depth = 2 }) => {
      const trees = resolveShortcuts(await getVisibleTrees(prisma, userId));
      const all = trees.flatMap((t) => t.pages.map((p) => ({ ...p, rootId: t.rootId, personal: t.personal })));
      const byId = new Map(all.map((p) => [p.id, p]));
      if (parentId && !byId.has(parentId)) return fail(NOT_FOUND);
      const children = new Map<string, typeof all>();
      for (const p of all) {
        if (p.parentId && byId.has(p.parentId)) children.set(p.parentId, [...(children.get(p.parentId) ?? []), p]);
      }
      const start = parentId ? (children.get(parentId) ?? []) : trees.flatMap((t) => t.entryIds.map((id) => byId.get(id)!));
      const out: unknown[] = [];
      let truncated = false;
      const walk = (pages: typeof all, level: number) => {
        for (const p of pages) {
          if (out.length >= MAX_LIST) {
            truncated = true;
            return;
          }
          const below = children.get(p.id) ?? [];
          out.push({
            id: p.id,
            title: p.title,
            kind: p.kind,
            parentId: p.parentId && byId.has(p.parentId) ? p.parentId : null,
            ...(p.kind === "SHORTCUT" ? { opens: p.shortcut?.targetId ?? null } : {}),
            access: p.access,
            ...(p.lock ? { locked: true } : {}),
            ...(p.personal && p.parentId === null ? { personal: true } : {}),
            ...(level >= depth && below.length > 0 ? { more: below.length } : {}),
          });
          if (level < depth) walk(below, level + 1);
        }
      };
      walk(start, 1);
      return json({ pages: out, ...(truncated ? { truncated: true } : {}) });
    },
  );

  server.registerTool(
    "get_page",
    {
      title: "Read a page",
      description:
        "A page's title and content: a document as Markdown (child page views as links, attachments as links that need a login, callouts as \"> [!NOTE] heading\" quotes), a whiteboard as its items. Also its chats (for get_chat) and its child pages.",
      inputSchema: z.object({ pageId }),
      annotations: readOnly,
    },
    async ({ pageId: id }) => {
      const access = await getPageAccess(prisma, userId, id);
      if (!access) return fail(NOT_FOUND);
      const page = await prisma.page.findUniqueOrThrow({ where: { id }, select: { kind: true, shortcutTargetId: true } });
      if (page.kind === "SHORTCUT") {
        return json({ id, kind: page.kind, opens: await shortcutTarget(userId, page.shortcutTargetId) });
      }
      const detail = await pageDetail(userId, id, access.rootId);
      const tree = await getVisibleTree(prisma, userId, access.rootId);
      const children = (tree ? resolveShortcuts([tree])[0].pages : [])
        .filter((p) => p.parentId === id)
        .map((p) => ({ id: p.id, title: p.title, kind: p.kind }));
      const { markdown: body, ...meta } = detail;
      const head = { ...meta, url: await pageUrl(id), children };
      if (page.kind === "PRESENTATION") return json({ ...head, children: undefined, slides: await slideList(userId, id) });
      if (page.kind === "WHITEBOARD" || page.kind === "SLIDE") {
        const doc = new Y.Doc();
        const state = await currentPageState(id);
        if (state) Y.applyUpdate(doc, state);
        return json({ ...head, items: readItems(doc) });
      }
      return {
        content: [
          { type: "text", text: JSON.stringify({ ...head, chats: await pageChats(id) }, null, 1) },
          { type: "text", text: body || "(empty)" },
        ],
      };
    },
  );

  server.registerTool(
    "get_chat",
    {
      title: "Read a chat",
      description:
        "The latest messages of a chat in a page (its id from get_page's `chats`), oldest first. Text is Markdown; mentions are <@userId> (<@all>: everyone), named in `mentions`.",
      inputSchema: z.object({ pageId, chatId: z.string().min(1).max(64) }),
      annotations: readOnly,
    },
    async ({ pageId: id, chatId }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      if (!(await pageChats(id)).some((c) => c.id === chatId)) return fail("The page has no chat with that id.");
      return json(await chatMessages(id, chatId, (await siteChatWords()).everyone));
    },
  );

  server.registerTool(
    "list_my_todos",
    {
      title: "My TODOs",
      description: "The TODOs assigned to you in pages you can open, the earliest due first.",
      inputSchema: z.object({ includeDone: z.boolean().optional().describe("Include finished ones (default false)") }),
      annotations: readOnly,
    },
    async ({ includeDone = false }) => {
      const rows = await prisma.pageTodoItem.findMany({
        where: { assigneeId: userId, ...(includeDone ? {} : { checked: false }) },
        select: { pageId: true, blockId: true },
        take: 1000,
      });
      const visible = new Map((await getVisibleTrees(prisma, userId)).flatMap((t) => t.pages.map((p) => [p.id, p] as const)));
      const origin = await getPublicUrl();
      const todos: { pageId: string; pageTitle: string; url: string; text: string; due: string | null; done: boolean }[] = [];
      for (const pid of new Set(rows.map((r) => r.pageId))) {
        const page = visible.get(pid);
        if (!page) continue;
        const state = await currentPageState(pid);
        if (!state) continue;
        const doc = new Y.Doc();
        Y.applyUpdate(doc, state);
        const wanted = new Set(rows.filter((r) => r.pageId === pid).map((r) => r.blockId));
        for (const todo of docNotices(doc).todos) {
          if (!wanted.has(todo.blockId) || todo.assigneeId !== userId || (!includeDone && todo.checked)) continue;
          todos.push({ pageId: pid, pageTitle: page.title, url: `${origin}/pages/${pid}`, text: todo.text, due: todo.due, done: todo.checked });
        }
      }
      todos.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
      return json({ todos: todos.slice(0, MAX_TODOS), ...(todos.length > MAX_TODOS ? { truncated: true } : {}) });
    },
  );

  server.registerTool(
    "get_child_properties",
    {
      title: "Read child pages' properties",
      description:
        "A page's child pages (those you can see, in their order) with their values in the columns of the page's child page table (its properties): all columns, or only those named in `properties`. A select value is its option's name, a person { id, name }, a date \"YYYY-MM-DD\", an auto number a number; a masked value can't be read here ({ masked: true }). Each child also has createdAt / updatedAt (ISO 8601) and createdBy / updatedBy ({ id, name }). Columns sharing a name are \"name (2)\", ….",
      inputSchema: z.object({
        pageId,
        properties: z.array(z.string().min(1).max(100)).max(30).optional().describe("Column names to return (default: all)"),
      }),
      annotations: readOnly,
    },
    async ({ pageId: id, properties }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      const result = await childProperties(userId, id, properties && properties.length > 0 ? properties : undefined);
      if (!result) return fail(NOT_FOUND);
      if ("unknown" in result) return fail(`The page's child pages have no property named ${result.unknown.map((n) => JSON.stringify(n)).join(", ")}.`);
      return json(result);
    },
  );

  server.registerTool(
    "list_tables",
    {
      title: "List a page's tables",
      description:
        "The tables in a page's body, in order: tables, extended tables and child page tables (linked views too), each with its id, kind, title, the heading above it, its columns and number of rows. `available: false`: a child page table whose pages you can't read. Read one with get_table.",
      inputSchema: z.object({ pageId }),
      annotations: readOnly,
    },
    async ({ pageId: id }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      return json({ tables: await listPageTables(userId, id) });
    },
  );

  server.registerTool(
    "get_table",
    {
      title: "Read a table",
      description:
        "One table's values (its id from list_tables): every column, or only those named in `columns`. Each row has `values` by column name: a number, a date \"YYYY-MM-DD\", a checkbox true/false, an option's name (several: a list), a person { id, name }, text, or null when empty; a masked value can't be read here ({ masked: true }). A child page table's rows also have the page's id, title and url, createdAt / updatedAt (ISO 8601) and createdBy / updatedBy ({ id, name }). Columns sharing a name are \"name (2)\", …; without a header, \"Column 1\", …. When `nextOffset` isn't null, call again with it as `offset` for the rest.",
      inputSchema: z.object({
        pageId,
        tableId: z.string().min(1).max(64).describe("The table's id (from list_tables)"),
        columns: z.array(z.string().min(1).max(200)).max(100).optional().describe("Column names to return (default: all)"),
        offset: z.number().int().min(0).optional().describe("Rows to skip (default: 0)"),
        limit: z.number().int().min(1).max(MAX_TABLE_ROWS).optional().describe("Rows to return (default: 1000)"),
      }),
      annotations: readOnly,
    },
    async ({ pageId: id, tableId, columns, offset, limit }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      const table = await readPageTable(userId, id, tableId, { columns, offset, limit });
      if (!table) return fail("The page has no such table.");
      if ("unavailable" in table) return fail("You can't read this table's pages.");
      if ("unknown" in table) return fail(`The table has no column named ${table.unknown.map((n) => JSON.stringify(n)).join(", ")}.`);
      return json(table);
    },
  );

  server.registerTool(
    "list_blocks",
    {
      title: "List a page's blocks",
      description:
        "A page's blocks in order, with their ids: type, parent, depth, text (inline Markdown; mentions as <@userId>), and the settings (props) that update_block can change. An extended table (type gridTable, with its rowCount and columnTypes) has its cells listed as type gridCell, with their row and column counted from 0 (the header row is row 0); add or delete its rows and columns with add_table_rows, add_table_column, delete_table_rows and delete_table_column. `styledText`: the text has colors or underlines that writing it back would lose. Masked content is never included. When `nextOffset` isn't null, call again with it as `offset`.",
      inputSchema: z.object({
        pageId,
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(MAX_BLOCKS).optional().describe("Blocks to return (default: 500)"),
      }),
      annotations: readOnly,
    },
    async ({ pageId: id, offset, limit }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      return json(await listPageBlocks(id, { offset, limit }));
    },
  );

  server.registerTool(
    "list_slides",
    {
      title: "List a presentation's slides",
      description:
        "A presentation's slides in order: id, position, the number shown on it (null: none), and whether it or only its number is hidden. Read or change a slide's content with get_page and edit_whiteboard on its id.",
      inputSchema: z.object({ pageId }),
      annotations: readOnly,
    },
    async ({ pageId: id }) => {
      const slides = await slideList(userId, id);
      return slides ? json({ slides }) : fail(NOT_FOUND);
    },
  );

  server.registerTool(
    "list_page_people",
    {
      title: "People on a page",
      description: "The people who can open a page and can be mentioned (<@userId>) or sent a notification about it (send_notification), as { id, name }.",
      inputSchema: z.object({ pageId }),
      annotations: readOnly,
    },
    async ({ pageId: id }) => {
      if (!(await getPageAccess(prisma, userId, id))) return fail(NOT_FOUND);
      return json({ people: await pagePeople(prisma, id) });
    },
  );

  server.registerTool(
    "export_page",
    {
      title: "Make a link to copy a page",
      description:
        "Makes a one-time link to copy a page and the pages under it (those you can see) exactly as they are — content, whiteboards, presentations with their speaker notes, child page table columns and values, attachments — to another knowlective site or elsewhere on this one. Give the link to import_pages there (on another site, through that site's MCP server or API). It works once, for 10 minutes; whoever has it gets the pages, so treat it like their content. Chats aren't copied. To copy within this site, copy_page does both steps.",
      inputSchema: z.object({ pageId }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id }) => {
      const result = await createPageExport(userId, id, "mcp");
      if ("error" in result) return fail(EXPORT_ERRORS[result.error]);
      return json({ url: result.url, expiresAt: result.expiresAt.toISOString(), pages: result.pages });
    },
  );

  if (caller.scope !== "WRITE") return;

  server.registerTool(
    "import_pages",
    {
      title: "Copy pages from a link",
      description:
        "Copies the pages of a link made with export_page (on another knowlective site, or this one) under `parentId` here, as new pages at the end of its children (you need edit access there). Links between the copied pages point to the copies; links to other pages stay as they were (from another site, they open nothing). People named in them (mentions, TODO assignees, user columns) are matched to accounts here by email address among those who can open the parent page; others are removed. Attachments are copied when this site accepts them (files on, allowed types, the size limit); `files.skipped` lists the rest.",
      inputSchema: z.object({
        parentId: pageId.describe("The page to copy under"),
        url: z.string().min(1).max(2000).describe("The link from export_page"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ parentId, url }) => {
      const result = await importPages(userId, parentId, url, "mcp");
      if ("code" in result) return fail(importErrorText(result));
      return json(await importJson(result));
    },
  );

  server.registerTool(
    "copy_page",
    {
      title: "Copy a page",
      description:
        "Copies a page and the pages under it (those you can see) under another page of this site (`parentId`, where you need edit access), exactly as they are: content, whiteboards, presentations with their speaker notes, child page table columns and values, attachments. Chats aren't copied. To copy to another site, use export_page there instead.",
      inputSchema: z.object({ pageId, parentId: pageId.describe("The page to copy under") }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, parentId }) => {
      const link = await createPageExport(userId, id, "mcp");
      if ("error" in link) return fail(EXPORT_ERRORS[link.error]);
      const result = await importPages(userId, parentId, link.url, "mcp");
      if ("code" in result) return fail(importErrorText(result));
      return json(await importJson(result));
    },
  );

  server.registerTool(
    "rename_page",
    {
      title: "Rename a page",
      description: "Changes a page's title (a document or a whiteboard). Everyone with the page open sees it; the page's history keeps the title before.",
      inputSchema: z.object({ pageId, title: z.string().max(MAX_TITLE_LENGTH) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, title }) => {
      const access = await getPageAccess(prisma, userId, id);
      if (!access) return fail(NOT_FOUND);
      if (!atLeast(access.access, "EDIT")) return fail("You can't edit this page.");
      if (!canEditPage(access)) return fail("The page is locked.");
      const page = await prisma.page.findUniqueOrThrow({ where: { id }, select: { kind: true } });
      if (page.kind === "SHORTCUT") return fail("The page is a shortcut, which has no title of its own.");
      await replacePageContent(id, userId, { title: normalizeTitle(title) });
      return json({ id, url: await pageUrl(id) });
    },
  );

  const DELETE_PAGE_ERRORS: Record<PageDeleteError, string> = {
    not_found: NOT_FOUND,
    forbidden: "You can't edit this page.",
    page_locked: "The page is locked.",
    root_page: "A knowledge root's top page can't be deleted.",
    has_children: "The page has child pages. Delete them first, one at a time from the bottom up (a presentation's slides with delete_slide).",
  };

  server.registerTool(
    "delete_page",
    {
      title: "Delete a page",
      description:
        "Moves a page to the trash (people can restore it from there). Only a page without child pages: to delete a subtree, delete its pages from the bottom up. Needs edit access, and the page not locked. Make sure the person wants the page deleted.",
      inputSchema: z.object({ pageId }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id }) => {
      const result = await trashPage(userId, id, "mcp");
      return "error" in result ? fail(DELETE_PAGE_ERRORS[result.error]) : json({ ok: true, parentId: result.parentId });
    },
  );

  server.registerTool(
    "send_notification",
    {
      title: "Send a notification",
      description: `Sends people a notification about a page, from you, with a text of up to ${MAX_MESSAGE_LENGTH} characters (its http(s) URLs become links; plain text, not Markdown). They see it in their notifications (and on their devices, if they turned that on), and it opens the page. The people must be among list_page_people's; you may include yourself (to tell yourself something is done). They see the name of this app (or API key) as what sent it. Needs edit access to the page.`,
      inputSchema: z.object({
        pageId,
        userIds: z.array(z.string().min(1).max(64)).min(1).max(MAX_MESSAGE_RECIPIENTS),
        text: z.string().min(1).max(MAX_MESSAGE_LENGTH),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, userIds, text }) => {
      const result = await sendPageMessage(userId, caller.credentialId, id, userIds, text);
      if ("error" in result) {
        const e = result.error;
        switch (e.code) {
          case "not_found":
            return fail(NOT_FOUND);
          case "forbidden":
            return fail("You can't edit this page, so you can't send notifications about it.");
          case "invalid":
            return fail(e.message);
          case "unknown_recipients":
            return fail(`These users can't open the page, or can't be sent a notification about it (see list_page_people): ${e.userIds.join(", ")}`);
          case "too_many":
            return fail("Too many notifications at once. Wait a moment and try again.");
        }
      }
      return json({ recipients: result.recipients });
    },
  );

  server.registerTool(
    "create_page",
    {
      title: "Create a page",
      description: "Creates a page as the last child of `parentId` (you need edit access there). A document can start with Markdown content.",
      inputSchema: z.object({
        parentId: pageId.describe("The page to create it under"),
        title: z.string().max(MAX_TITLE_LENGTH),
        markdown: markdown.optional(),
        kind: z.enum(["DOCUMENT", "WHITEBOARD", "PRESENTATION"]).optional().describe("Default DOCUMENT"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ parentId, title, markdown: md, kind = "DOCUMENT" }) => {
      if (kind && kind !== "DOCUMENT" && md) return fail("A whiteboard has no Markdown content (draw on it with edit_whiteboard).");
      const created = await insertChildPage(userId, parentId, normalizeTitle(title), kind);
      if ("error" in created) {
        if (created.error === "lockedWithChildren") return fail("The parent page is locked with its child pages.");
        if (created.error === "tooDeep") return fail("The page would be nested too deep.");
        return fail("The parent page doesn't exist, or you can't edit it.");
      }
      if (md) {
        const body = await adoptFilesInBody(userId, created.id, await markdownToBody(md));
        await replacePageContent(created.id, userId, { body });
      }
      return json({ id: created.id, url: await pageUrl(created.id) });
    },
  );

  server.registerTool(
    "append_to_page",
    {
      title: "Add to a page",
      description: "Adds Markdown content at the end of a document. Everyone with the page open sees it; the page's history keeps what was there.",
      inputSchema: z.object({ pageId, markdown }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, markdown: md }) => {
      const page = await editableDocument(userId, id);
      if ("content" in page) return page;
      const body = await adoptFilesInBody(userId, id, await markdownToBody(md));
      await editPageBody(id, userId, { kind: "append", body });
      return json({ id, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "replace_section",
    {
      title: "Replace a section",
      description:
        "Replaces what's under one top-level heading of a document (up to the next heading of the same or a higher level), keeping the heading. Refused when the section holds blocks Markdown can't carry back unchanged (child page views, chats, masked text, TODOs, files, columns…) or locked blocks. The page's history keeps what was there. Use headings deeper than the section's own inside the new content.",
      inputSchema: z.object({
        pageId,
        heading: z.string().min(1).max(500).describe("The heading's text"),
        level: z.number().int().min(2).max(6).optional().describe("The heading's level, when several headings share the text"),
        occurrence: z.number().int().min(1).optional().describe("1-based, among the matching headings, when there are still several"),
        markdown: markdown.describe("The section's new content (empty: remove it, keeping the heading)"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, heading, level, occurrence, markdown: md }) => {
      const page = await editableDocument(userId, id);
      if ("content" in page) return page;
      const body = await adoptFilesInBody(userId, id, await markdownToBody(md));
      const problem = await editPageBody(id, userId, { kind: "section", target: { heading, level, occurrence }, body });
      if (problem) return fail(sectionProblem(problem as SectionError));
      return json({ id, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "update_block",
    {
      title: "Change one block",
      description:
        "Changes one block (its id from list_blocks), keeping its id, type and nested blocks. `content`: its text as inline Markdown (<@userId> mentions someone; a code block's or text template's text is taken as it is; a table block takes one Markdown table; a gridCell takes its column's value: a number, date, option name(s), true/false, or a person's id). `props`: settings, only those list_blocks shows for that block (e.g. a heading's level, a TODO's checked / assignee / due, a diagram's code, a child table's title). Refused for locked blocks and masked values. The page's history keeps what was there.",
      inputSchema: z.object({
        pageId,
        blockId: z.string().min(1).max(64),
        content: z.union([z.string().max(MAX_MARKDOWN_BYTES), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()]).optional(),
        props: z.record(z.string().max(40), z.unknown()).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, blockId, content, props }) => {
      const problem = blockResult(await updateBlock(userId, id, blockId, { content, props }));
      return problem ? fail(problem) : json({ id, blockId, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "insert_blocks",
    {
      title: "Insert blocks beside a block",
      description: "Adds new blocks (Markdown; <@userId> mentions someone) just before or after one block (its id from list_blocks), at the same level.",
      inputSchema: z.object({
        pageId,
        blockId: z.string().min(1).max(64),
        position: z.enum(["before", "after"]),
        markdown: markdown.describe("The new blocks"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, blockId, position, markdown: md }) => {
      const problem = blockResult(await insertBlocks(userId, id, blockId, position, md));
      return problem ? fail(problem) : json({ id, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "delete_block",
    {
      title: "Delete one block",
      description: "Removes one block (its id from list_blocks) with the blocks nested in it. Refused if it or anything in it is locked. The page's history keeps it.",
      inputSchema: z.object({ pageId, blockId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, blockId }) => {
      const problem = blockResult(await deleteBlock(userId, id, blockId));
      return problem ? fail(problem) : json({ id, url: await pageUrl(id) });
    },
  );

  // Extended tables (gridTable): made and grown here, as Markdown can't
  // carry them. A cell's value is as update_block takes it.
  const cellValues = "A cell: inline Markdown for a text column (<@userId> mentions someone); for a typed column its value: a number, a date (YYYY-MM-DD), option name(s), true/false, or a person's id. A masked column's cells stay empty (they're sealed in the browser); an autoNumber column's too (each row gets the next number by itself).";
  const tableId = z.string().min(1).max(64).describe("The extended table's block id (type gridTable, from list_blocks)");

  server.registerTool(
    "create_extended_table",
    {
      title: "Create an extended table",
      description:
        "Adds an extended table: a table whose cells hold any blocks, with typed columns (number, date, options, checkbox, person). Placed beside one block (its id from list_blocks), or at the end of the page. Returns the new table's id. A Markdown table (append_to_page) makes a plain table instead. " +
        cellValues,
      inputSchema: z.object({
        pageId,
        blockId: z.string().min(1).max(64).optional().describe("Put it beside this block (omitted: at the end of the page)"),
        position: z.enum(["before", "after"]).optional().describe("Before or after the block (default: after)"),
        rows: z.array(z.array(cellValue).max(MAX_GRID_COLUMNS)).min(1).max(MAX_GRID_ROWS).describe("The rows' cells, the header row first when headerRow; short rows are filled with empty cells"),
        headerRow: z.boolean().optional().describe("The first row as column headings (default: true)"),
        headerColumn: z.boolean().optional().describe("The first column as row titles (default: false)"),
        title: gridTitle.optional(),
        columns: z.array(columnRule).max(MAX_GRID_COLUMNS).optional().describe("The columns' types, left to right (default: all text)"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, blockId, position, rows, headerRow, headerColumn, title, columns }) => {
      const result = await createGridTable(userId, id, { blockId, position, rows, headerRow, headerColumn, title, columns: (columns ?? []).map(toRule) });
      const problem = blockResult(result);
      return problem ? fail(problem) : json({ id, tableId: result.tableId, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "add_table_rows",
    {
      title: "Add rows to an extended table",
      description:
        "Adds rows to an extended table, at a row index (rows are counted from 0, the header row being row 0; omitted: at the end). Each row's values go left to right; missing ones are empty. " +
        cellValues,
      inputSchema: z.object({
        pageId,
        tableId,
        at: z.number().int().min(0).max(MAX_GRID_ROWS).optional().describe("The index the first new row gets (omitted: after the last row)"),
        rows: z.array(z.array(cellValue).max(MAX_GRID_COLUMNS)).min(1).max(MAX_GRID_ROWS),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, tableId: table, at, rows }) => {
      const problem = blockResult(await insertGridRows(userId, id, table, at ?? null, rows));
      return problem ? fail(problem) : json({ id, tableId: table, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "add_table_column",
    {
      title: "Add a column to an extended table",
      description:
        "Adds one column to an extended table, at a column index (counted from 0; omitted: at the right end), with its type and its cells top to bottom (the heading first when the table has a header row; missing ones are empty). " +
        cellValues,
      inputSchema: z.object({
        pageId,
        tableId,
        at: z.number().int().min(0).max(MAX_GRID_COLUMNS).optional().describe("The index the new column gets (omitted: after the last column)"),
        type: columnRule.optional(),
        cells: z.array(cellValue).max(MAX_GRID_ROWS).optional().describe("The column's cells, top to bottom"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, tableId: table, at, type, cells }) => {
      const problem = blockResult(await insertGridColumn(userId, id, table, at ?? null, cells ?? [], toRule(type)));
      return problem ? fail(problem) : json({ id, tableId: table, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "delete_table_rows",
    {
      title: "Delete rows of an extended table",
      description:
        "Removes rows of an extended table with what's in their cells: `count` rows from the row index `at` (rows are counted from 0, the header row being row 0). Refused if anything in them is locked; a table keeps one row. The page's history keeps them.",
      inputSchema: z.object({
        pageId,
        tableId,
        at: z.number().int().min(0).max(MAX_GRID_ROWS),
        count: z.number().int().min(1).max(MAX_GRID_ROWS).optional().describe("Rows to delete (default: 1)"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, tableId: table, at, count }) => {
      const problem = blockResult(await deleteGridPart(userId, id, table, "row", at, count ?? 1));
      return problem ? fail(problem) : json({ id, tableId: table, url: await pageUrl(id) });
    },
  );

  server.registerTool(
    "delete_table_column",
    {
      title: "Delete a column of an extended table",
      description:
        "Removes one column of an extended table (counted from 0) with what's in its cells, its type and its summary. Refused if anything in it is locked; a table keeps one column. The page's history keeps it.",
      inputSchema: z.object({ pageId, tableId, at: z.number().int().min(0).max(MAX_GRID_COLUMNS) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, tableId: table, at }) => {
      const problem = blockResult(await deleteGridPart(userId, id, table, "column", at));
      return problem ? fail(problem) : json({ id, tableId: table, url: await pageUrl(id) });
    },
  );

  const slideFailure = (result: { error: SlideError; message?: string }) => fail(result.message ?? SLIDE_ERROR_MESSAGES[result.error]);

  server.registerTool(
    "add_slide",
    {
      title: "Add a slide",
      description: "Adds an empty slide to a presentation, after `afterId` (default: at the end). A presentation has at most 200 slides.",
      inputSchema: z.object({ pageId, afterId: z.string().max(64).optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, afterId }) => {
      const result = await addSlideTo(userId, id, afterId ?? null);
      return result.error ? slideFailure(result) : json({ id: result.id });
    },
  );

  server.registerTool(
    "update_slide",
    {
      title: "Hide or move a slide",
      description:
        "Hides a slide from presenting and the PDF (`hidden`), hides only its number (`numberHidden`), moves it before another slide (`beforeId`, null: last), or into another presentation (`presentationId`). Its files are copied there only if listed in `copyFiles`: the answer's `pendingFiles` names those left, for the person to approve (then call this again with `copyFiles` alone).",
      inputSchema: z.object({
        pageId,
        slideId: z.string().min(1).max(64),
        hidden: z.boolean().optional(),
        numberHidden: z.boolean().optional(),
        beforeId: z.string().max(64).nullable().optional(),
        presentationId: z.string().max(64).optional(),
        copyFiles: z.array(z.string().max(64)).max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, slideId, hidden, numberHidden, beforeId, presentationId, copyFiles }) => {
      if (hidden === undefined && numberHidden === undefined && beforeId === undefined && presentationId === undefined && copyFiles === undefined) {
        return fail("Nothing to change.");
      }
      if (hidden !== undefined) {
        const result = await setSlideFlagFor(userId, id, slideId, "hidden", hidden);
        if (result.error) return slideFailure(result);
      }
      if (numberHidden !== undefined) {
        const result = await setSlideFlagFor(userId, id, slideId, "numberHidden", numberHidden);
        if (result.error) return slideFailure(result);
      }
      let pendingFiles: { id: string; name: string }[] = [];
      if (beforeId !== undefined || presentationId !== undefined) {
        const result = await moveSlideTo(userId, id, slideId, beforeId ?? null, presentationId ?? id, copyFiles ?? []);
        if (result.error) return slideFailure(result);
        pendingFiles = result.pendingFiles;
      } else if (copyFiles !== undefined) {
        const result = await approveSlideFiles(userId, id, slideId, copyFiles);
        if (result.error) return slideFailure(result);
        pendingFiles = result.pendingFiles;
      }
      return json({ slides: (await slideList(userId, presentationId ?? id)) ?? [], pendingFiles });
    },
  );

  server.registerTool(
    "delete_slide",
    {
      title: "Delete a slide",
      description: "Moves a slide to the trash.",
      inputSchema: z.object({ pageId, slideId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ pageId: id, slideId }) => {
      const result = await removeSlide(userId, id, slideId, "mcp");
      return result.error ? slideFailure(result) : json({ ok: true });
    },
  );

  server.registerTool(
    "post_chat",
    {
      title: "Post to a chat",
      description:
        "Posts a message to a chat in a page, as you. Markdown; mention someone with <@userId> (<@all>: everyone who can open the page). Those mentioned and those in the chat are notified.",
      inputSchema: z.object({
        pageId,
        chatId: z.string().min(1).max(64),
        text: z.string().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
        replyToId: z.string().max(64).optional().describe("The message replied to"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, chatId, text, replyToId }) => {
      const access = await getPageAccess(prisma, userId, id);
      if (!access || !(await pageChats(id)).some((c) => c.id === chatId)) return fail("The page doesn't exist, you can't see it, or it has no chat with that id.");
      if (!atLeast(access.access, "EDIT")) return fail("You can't edit this page.");
      if (!canEditPage(access)) return fail("The page is locked.");
      const words = await siteChatWords();
      const result = await postChat(userId, id, chatId, text, replyToId ?? null, null, words);
      if ("error" in result) {
        const e = result.error;
        switch (e.code) {
          case "locked":
            return fail("The chat is locked.");
          case "invalid":
            return fail(`The text must be 1 to ${MAX_CHAT_MESSAGE_LENGTH} characters.`);
          case "reply_gone":
            return fail("The message replied to isn't in this chat.");
          case "too_many":
            return fail("Too many messages at once. Wait a moment and try again.");
          case "everyone_too_soon":
            return fail(`<@all> can be used once every ${e.minutes} minutes in a chat.`);
          case "not_allowed":
            return fail("You can't post here.");
        }
      }
      return json({ id: result.id });
    },
  );

  const item = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
  server.registerTool(
    "edit_whiteboard",
    {
      title: "Edit a whiteboard",
      description: [
        "Adds, changes and removes a whiteboard's items at once (get_page shows them). Items:",
        "- boxes: { type: sticky | rect | ellipse | diamond | hexagon | text, x, y, w, h, text, color, border, borderColor, fontWeight }; color: yellow, orange, pink, purple, blue, green, gray, white, transparent; border: none | solid | bold | dashed | double; borderColor: red, brown, green, blue, purple, pink, gray; fontWeight: 100 to 900 in hundreds",
        "- connectors between boxes: { type: connector, from, to, text, arrows: end | both | start | none, route: straight | elbow, stroke: solid | bold | dashed | double }",
        "- lines: { type: line, x1, y1, x2, y2, arrows, stroke }",
        "Boxes and lines with the same `group` (letters, digits, _ and -, up to 64) are a group: picked, moved and scaled together on the board. One level only; \"\" (or null) takes an item out of its group. Connectors aren't grouped.",
        "Texts may have styles on parts of them (textMarks, startTextMarks, endTextMarks: ranges of the text that are bold, italic, underlined, struck through or colored); they're shown by get_page but can't be written here, and writing a text takes its styles away.",
        "Added items may bring their own id, so connectors in the same call can join them. Removing a box removes its connectors. `update` items are { id, ...fields to change }.",
      ].join("\n"),
      inputSchema: z.object({
        pageId,
        add: z.array(item).optional(),
        update: z.array(item).optional(),
        remove: z.array(z.string()).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ pageId: id, add, update, remove }) => {
      const access = await getPageAccess(prisma, userId, id);
      if (!access) return fail(NOT_FOUND);
      const page = await prisma.page.findUniqueOrThrow({ where: { id }, select: { kind: true, parentId: true } });
      if (page.kind !== "WHITEBOARD" && page.kind !== "SLIDE") return fail("The page isn't a whiteboard or a slide.");
      if (!atLeast(access.access, "EDIT")) return fail("You can't edit this page.");
      if (!canEditPage(access)) return fail("The page is locked.");
      const doc = new Y.Doc();
      const state = await currentPageState(id);
      if (state) Y.applyUpdate(doc, state);
      const plan = planWhiteboardChange(doc, { add, update, remove }, randomUUID);
      if ("error" in plan) return fail(plan.error);
      // Images: attachments of this page only, as in the API.
      const fileIds = [...new Set(imageFileIds(plan.ops))];
      if (fileIds.length > 0 && (await prisma.fileObject.count({ where: { id: { in: fileIds }, pageId: { in: page.kind === "SLIDE" && page.parentId ? [id, page.parentId] : [id] } } })) !== fileIds.length) {
        return fail("An image's \"src\" must be an attachment of this page.");
      }
      await changeWhiteboard(id, userId, plan.ops);
      return json({ added: plan.added });
    },
  );
}

