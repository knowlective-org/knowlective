import { createHmac, hkdfSync } from "node:crypto";
import * as Y from "yjs";
import { decrypt, loadDataKey, type PrismaClient } from "shared";
import { normalizeTitle } from "./page-title";
import { openChatMessage, openPollOptions } from "./chat";
import { chatMentionIds, chatMentionsEveryone, chatPlainText } from "./chat-text";
import { chatMarkdownPlain } from "./chat-markdown";
import { isLocale, FALLBACK_LOCALE } from "../i18n/locales";
import { translatorFor } from "../i18n/translator";
import { pagePeopleNames } from "./page-people";
import { whiteboardFileIds, whiteboardText } from "./whiteboard";
import { linkedViewSources } from "./child-view-blocks";
import { parseColumns } from "../components/editor/grid-types";

// Encrypted full-text search index. Used by the collab server (reindexing on
// every store) and the app (queries, reindexing on uploads / new pages).
//
// A page's text (title, body, chat messages, attachment names and text) is normalized (NFKC, lower
// case) and cut into every 1- and 2-character piece. Each piece becomes a
// 64-bit HMAC under a key derived from the data key, and only those numbers
// are stored (PageSearchIndex.tokens, GIN-indexed). A query is cut and hashed
// the same way; pages whose tokens contain all of the query's are candidates,
// which are then decrypted to confirm the match. Someone with the database
// but not the key can't read the text — though pages sharing pieces of text
// share tokens, which leaks some structure.

const SEARCH_KEY_INFO = "knowlective:search-index:v1";

export function searchKey(dataKey: Uint8Array): Buffer {
  return Buffer.from(hkdfSync("sha256", dataKey, Buffer.alloc(0), SEARCH_KEY_INFO, 32));
}

// Normalized text as code points, each remembering where it came from in
// the original string (for snippets). Whitespace runs become one space.
export function normalizeWithMap(text: string): { chars: string[]; origin: number[] } {
  const chars: string[] = [];
  const origin: number[] = [];
  let offset = 0;
  for (const cp of Array.from(text)) {
    const normalized = /\s/.test(cp) ? " " : cp.normalize("NFKC").toLowerCase();
    for (const ch of Array.from(normalized)) {
      if (ch === " " && chars[chars.length - 1] === " ") continue;
      chars.push(ch);
      origin.push(offset);
    }
    offset += cp.length;
  }
  return { chars, origin };
}

export const normalizeForSearch = (text: string) => normalizeWithMap(text).chars.join("");

// Every 1- and 2-character piece without whitespace.
function pieces(text: string): Set<string> {
  const chars = normalizeWithMap(text).chars;
  const out = new Set<string>();
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === " ") continue;
    out.add(chars[i]);
    if (i + 1 < chars.length && chars[i + 1] !== " ") out.add(chars[i] + chars[i + 1]);
  }
  return out;
}

function token(key: Buffer, piece: string): bigint {
  return createHmac("sha256", key).update(piece).digest().readBigInt64BE(0);
}

export function tokensFor(key: Buffer, text: string): bigint[] {
  return [...pieces(text)].map((p) => token(key, p));
}

// Search terms (split on whitespace) and the tokens a page must contain for
// all of them: a 1-character term needs that character, a longer one all of
// its 2-character pieces.
export function queryTokens(key: Buffer, query: string): { terms: string[]; tokens: bigint[] } {
  const terms = normalizeForSearch(query).split(" ").filter(Boolean);
  const set = new Set<string>();
  for (const term of terms) {
    const chars = Array.from(term);
    if (chars.length === 1) set.add(term);
    else for (let i = 0; i + 1 < chars.length; i++) set.add(chars[i] + chars[i + 1]);
  }
  return { terms, tokens: [...set].map((p) => token(key, p)) };
}

// Plain text of a page body (BlockNote's Yjs fragment): text runs (and the
// source of Mermaid diagrams) in document order, one line per block; then a
// whiteboard's items.
export function documentText(doc: Y.Doc): string {
  const lines: string[] = [];
  let line = "";
  const visit = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment) => {
    if (node instanceof Y.XmlText) {
      for (const op of node.toDelta() as { insert: unknown }[]) if (typeof op.insert === "string") line += op.insert;
      return;
    }
    // A Mermaid diagram block keeps its source in a prop, not in text.
    if (node instanceof Y.XmlElement && node.nodeName === "mermaid") {
      const code = node.getAttribute("code") as unknown;
      if (typeof code === "string") line += code.replace(/\s+/g, " ");
    }
    // A chat block is found by its title (its messages are added apart), a
    // callout by its heading (what's in it is its child blocks).
    if (node instanceof Y.XmlElement && (node.nodeName === "chat" || node.nodeName === "callout")) {
      const title = node.getAttribute("title") as unknown;
      if (typeof title === "string" && title) line += `${title.replace(/\s+/g, " ")} `;
    }
    // A link preview block is found by its title, description and URL.
    if (node instanceof Y.XmlElement && node.nodeName === "linkPreview") {
      for (const key of ["title", "description", "url"]) {
        const value = node.getAttribute(key) as unknown;
        if (typeof value === "string" && value) line += `${value.replace(/\s+/g, " ")} `;
      }
    }
    // An extended table: found by its name too; its masked columns' values
    // (sealed text) left out.
    if (node instanceof Y.XmlElement && node.nodeName === "gridTable") {
      const title = node.getAttribute("title") as unknown;
      if (typeof title === "string" && title) {
        if (line) lines.push(line);
        lines.push(title.replace(/\s+/g, " "));
        line = "";
      }
      const rows = node.toArray().filter((r): r is Y.XmlElement => r instanceof Y.XmlElement);
      const columns = parseColumns(node.getAttribute("columns") as unknown, Math.max(0, ...rows.map((r) => r.length)));
      const headerRow = (node.getAttribute("headerRow") as unknown) !== false;
      rows.forEach((row, r) =>
        row.toArray().forEach((cell, c) => {
          if (columns[c]?.type === "masked" && !(r === 0 && headerRow)) return;
          visit(cell as Y.XmlElement);
        }),
      );
      return;
    }
    for (const child of node.toArray()) visit(child as Y.XmlElement | Y.XmlText);
    if (node instanceof Y.XmlElement && node.nodeName === "blockContainer" && line) {
      lines.push(line);
      line = "";
    }
  };
  visit(doc.getXmlFragment("blocknote"));
  if (line) lines.push(line);
  // A whiteboard page's items (lib/whiteboard.ts).
  const board = whiteboardText(doc);
  if (board) lines.push(board);
  return lines.join("\n");
}

// The AAD of an attachment's extracted text (FileObject.textEnc).
export function fileTextAad(fileId: string): string {
  return `knowlective:file-text:${fileId}`;
}

// Attachments the page's body shows (file, image, video, audio and PDF blocks
// keep "/api/files/<id>" in their url), in document order, then a
// whiteboard's images. A file whose block (or image) was removed isn't among
// them, so it drops out of search and is deleted later (lib/file-cleanup.ts).
export function referencedFileIds(doc: Y.Doc): string[] {
  const ids: string[] = [];
  const visit = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment) => {
    if (node instanceof Y.XmlText) return;
    if (node instanceof Y.XmlElement) {
      const url = node.getAttribute("url") as unknown;
      const id = typeof url === "string" ? /^\/api\/files\/([A-Za-z0-9_-]+)/.exec(url)?.[1] : undefined;
      if (id && !ids.includes(id)) ids.push(id);
    }
    for (const child of node.toArray()) visit(child as Y.XmlElement | Y.XmlText);
  };
  visit(doc.getXmlFragment("blocknote"));
  for (const id of whiteboardFileIds(doc)) if (!ids.includes(id)) ids.push(id);
  return ids;
}

// Chat blocks in the body (their messages are ChatMessage rows keyed by the
// block's id), in document order. A removed block's messages are kept (it
// may come back), but drop out of search like a removed attachment.
export function chatBlockIds(doc: Y.Doc): string[] {
  const ids: string[] = [];
  const visit = (node: Y.XmlElement | Y.XmlFragment) => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === "blockContainer") {
        const id = child.getAttribute("id") as unknown;
        const content = child.toArray()[0];
        if (typeof id === "string" && content instanceof Y.XmlElement && content.nodeName === "chat") ids.push(id);
      }
      visit(child);
    }
  };
  visit(doc.getXmlFragment("blocknote"));
  return ids;
}

// Messages searched per page (the most recent; older ones drop out of search).
const MAX_CHAT_MESSAGES = 2000;

// The text of the chats: one message per line, oldest first, mentions as
// "@name", a poll's choices after its question. Messages taken back are left
// out (their text is gone anyway).
async function chatText(prisma: PrismaClient, dataKey: Uint8Array, pageId: string, blockIds: string[]): Promise<string> {
  if (blockIds.length === 0) return "";
  const rows = await prisma.chatMessage.findMany({
    where: { pageId, blockId: { in: blockIds }, deletedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_CHAT_MESSAGES,
    select: { id: true, bodyEnc: true, poll: { select: { messageId: true, optionsEnc: true } } },
  });
  const texts = rows.reverse().map((r) => [openChatMessage(dataKey, r), ...(r.poll ? openPollOptions(dataKey, r.poll) : [])].join(" "));
  // Mentions are found by name, as the chat shows them (lib/page-people.ts).
  const names = texts.some((text) => chatMentionIds(text).length > 0) ? await pagePeopleNames(prisma, pageId) : new Map<string, string>();
  // "@everyone" in the site's default language (the index isn't per viewer).
  const everyone = texts.some(chatMentionsEveryone) ? await everyoneLabel(prisma) : undefined;
  return texts
    .map((text) => chatPlainText(chatMarkdownPlain(text), (id) => names.get(id) ?? null, "", everyone).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

async function everyoneLabel(prisma: PrismaClient): Promise<string> {
  const config = await prisma.instanceConfig.findUnique({ where: { id: 1 }, select: { defaultLocale: true } });
  return translatorFor(isLocale(config?.defaultLocale) ? config.defaultLocale : FALLBACK_LOCALE)("editor.chat.everyone");
}

// `files`: the names of the attachments the page shows; `fileTexts`: the
// text of those that have some (lib/file-text.ts); `fileIds`: every
// attachment the body shows, other knowledge roots' included (PageFileRefs);
// `chat`: the messages of the chat blocks in the body (chatText());
// `linkedSources`: the pages its linked views show (PageLinkedView).
export type PageSearchText = {
  title: string;
  body: string;
  files: string[];
  fileTexts: { id: string; name: string; text: string }[];
  fileIds: string[];
  chat: string;
  linkedSources: string[];
};

// Title, body and attachments of a page. `state` is the document's Yjs
// state if the caller has it (the collab server); otherwise the stored one.
export async function pageSearchText(prisma: PrismaClient, pageId: string, state?: Uint8Array): Promise<PageSearchText | null> {
  const [page, stored] = await Promise.all([
    prisma.page.findUnique({ where: { id: pageId }, select: { title: true, rootId: true } }),
    state ? null : prisma.pageDocument.findUnique({ where: { pageId }, select: { state: true } }),
  ]);
  if (!page) return null;
  let body = "";
  let title = page.title;
  let fileIds: string[] = [];
  let chatIds: string[] = [];
  let linkedSources: string[] = [];
  const dataKey = await loadDataKey(prisma);
  const update = state ?? (stored ? decrypt(dataKey, stored.state, pageId) : null);
  if (update) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    body = documentText(doc);
    // The live title can be ahead of Page.title (mirrored on store).
    title = normalizeTitle(doc.getText("title").toString()) || title;
    fileIds = referencedFileIds(doc);
    chatIds = chatBlockIds(doc);
    linkedSources = linkedViewSources(doc);
  }
  // Files sent in the page's chats (lib/chat-post.ts; none on messages taken
  // back): kept from clean-up as long as their message is, the chat's block
  // in the body or not (it can be restored); searched, as the messages, only
  // in the chats the body has now.
  const chatFiles = await prisma.chatMessage.findMany({
    where: { pageId, deletedAt: null, NOT: { attachmentIds: { isEmpty: true } } },
    select: { blockId: true, attachmentIds: true },
  });
  const shownChatFiles = chatFiles.filter((m) => chatIds.includes(m.blockId)).flatMap((m) => m.attachmentIds);
  const searched = [...new Set([...fileIds, ...shownChatFiles])];
  fileIds = [...new Set([...fileIds, ...chatFiles.flatMap((m) => m.attachmentIds)])];
  // Only this page's own files: whoever finds this page could otherwise read
  // a file of a page they can't open, by putting its URL here. A file of
  // another page becomes this page's own when copied (lib/file-copy.ts).
  // (`fileIds`, all the page shows, still keeps the others from clean-up.)
  const rows =
    searched.length === 0
      ? []
      : await prisma.fileObject.findMany({
          where: { id: { in: searched }, pageId },
          select: { id: true, name: true, textEnc: true },
        });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const files = searched.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  return {
    title,
    body,
    files: files.map((f) => f.name),
    fileTexts: files.flatMap((f) =>
      f.textEnc ? [{ id: f.id, name: f.name, text: decrypt(dataKey, f.textEnc, fileTextAad(f.id)).toString("utf8") }] : [],
    ),
    fileIds,
    chat: await chatText(prisma, dataKey, pageId, chatIds),
    linkedSources,
  };
}

// Rebuilds a page's index row. Never throws: search falling behind must not
// break saving.
export async function reindexPage(prisma: PrismaClient, pageId: string, state?: Uint8Array): Promise<void> {
  try {
    const text = await pageSearchText(prisma, pageId, state);
    if (!text) return;
    const key = searchKey(await loadDataKey(prisma));
    const tokens = tokensFor(key, [text.title, text.body, text.chat, ...text.files, ...text.fileTexts.map((f) => f.text)].join("\n"));
    await prisma.pageSearchIndex.upsert({
      where: { pageId },
      create: { pageId, tokens, indexedAt: new Date() },
      update: { tokens, indexedAt: new Date() },
    });
    await saveFileRefs(prisma, pageId, text.fileIds);
    await saveLinkedViews(prisma, pageId, text.linkedSources);
  } catch (err) {
    console.error("[search] indexing failed for a page", err);
  }
}

// The attachments the page's body shows, for the cleanup of the ones no page
// shows (lib/file-cleanup.ts).
async function saveFileRefs(prisma: PrismaClient, pageId: string, fileIds: string[]): Promise<void> {
  await prisma.pageFileRefs.upsert({ where: { pageId }, create: { pageId, fileIds }, update: { fileIds } });
}

// The pages the body's linked views show (lib/linked-views.ts), for sending
// their child pages' changes here too (notifyChildrenChanged).
async function saveLinkedViews(prisma: PrismaClient, pageId: string, sourceIds: string[]): Promise<void> {
  const kept = sourceIds.filter((id) => id !== pageId);
  await prisma.$transaction([
    prisma.pageLinkedView.deleteMany({ where: { pageId, sourceId: { notIn: kept } } }),
    prisma.pageLinkedView.createMany({ data: kept.map((sourceId) => ({ pageId, sourceId })), skipDuplicates: true }),
  ]);
}

// Pages whose index is missing or older than their content (e.g. after this
// feature was added, or edits while indexing failed). Run in the background
// at server start.
export async function reindexStalePages(prisma: PrismaClient): Promise<number> {
  const pages = await prisma.page.findMany({
    select: {
      id: true,
      updatedAt: true,
      document: { select: { updatedAt: true } },
      searchIndex: { select: { indexedAt: true } },
      fileRefs: { select: { pageId: true } },
      files: { select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  // The latest message posted, changed or taken back in each page's chats.
  const chats = await prisma.chatMessage.groupBy({
    by: ["pageId"],
    _max: { createdAt: true, editedAt: true, deletedAt: true },
  });
  const chatChanged = new Map(
    chats.map((c) => [
      c.pageId,
      Math.max(c._max.createdAt?.getTime() ?? 0, c._max.editedAt?.getTime() ?? 0, c._max.deletedAt?.getTime() ?? 0),
    ]),
  );
  let count = 0;
  for (const p of pages) {
    const changed = Math.max(
      p.updatedAt.getTime(),
      p.document?.updatedAt.getTime() ?? 0,
      p.files[0]?.createdAt.getTime() ?? 0,
      chatChanged.get(p.id) ?? 0,
    );
    if (p.searchIndex && p.searchIndex.indexedAt.getTime() >= changed) {
      // Up to date, but from before PageFileRefs: only those (reindexing would
      // also redo the page's semantic-search vectors).
      if (!p.fileRefs) {
        const text = await pageSearchText(prisma, p.id).catch(() => null);
        if (text) await saveFileRefs(prisma, p.id, text.fileIds).catch(() => {});
      }
      continue;
    }
    await reindexPage(prisma, p.id);
    count++;
  }
  return count;
}
