# Changelog

Notable changes to knowlective, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/).

Until 1.0.0, a MINOR version (0.**x**.0) may contain changes that need attention when updating; they're listed under **Upgrade notes**. From 1.0.0 on, those come only with a MAJOR version: removed or renamed environment variables, database migrations that need manual steps, incompatible changes to `/api/v1`, and higher minimum Node.js or PostgreSQL versions.

Add each change under "Unreleased" as it's made. `pnpm release <version>` turns that section into the release's.

## [Unreleased]

### Added

- Text template block ("/" → Text template): text without any formatting, with a button at its top right that copies all of it to the clipboard as plain text (for viewers too). "/", "@" and Markdown signs are just characters in it; Enter is a new line, Ctrl/⌘+Enter leaves the block. Exported as a code block. Open pages must be reloaded after updating.
- Admin → Users: a user can be added to groups from the list. The row's "⋯" menu has "Add to groups…", a dialog with the groups they aren't in yet (filtered by name, several at once). Each addition is in the audit log.
- Images in a page can be edited: hover an image (or use its ⋮⋮ menu's "Edit image") to draw rectangles and ellipses (line color, fill and its opacity), arrows and lines, text, and mosaics, and to crop it. Saving bakes the drawing into a new attachment that the block shows, so exports, print, the lightbox and the API show it too; what was drawn is kept (encrypted) for editing it again, for those who can edit the page. Mosaics are baked into the image itself and can't be taken off later. For those who can edit the page, and only for the page's own attachments.
- Child page tables: views, as a database's. Tabs under the table's title show the same child pages, columns and values as a table, a board, a calendar, a timeline, a list or a gallery ("+ View"), each with its own filter, sort and settings for everyone (and each viewer's own filter and sort over them, as before). Editors rename, change the layout of, duplicate, reorder and delete views from the "⋯" beside the tabs; the first table stays and keeps its settings. The view shown is each viewer's own, remembered per browser. Adding a calendar or a timeline to a page without two date columns asks whether its start and end hold days or days and times, and adds "Start" and "End" columns of that kind (not from a linked view). A calendar view shows a page on every day from its start to its end, and moves it as a whole. Open editors need a reload (the editor version changes).
- Child page tables: a "Date and time" column, holding a day and a time of day (the wall clock, without a time zone). Calendars, timelines and date filters work by its day; moving a page on a calendar or timeline keeps its time, and the calendar shows the time on the page's card. Pasted text such as "2026/12/1 9:30" is read as one. The API and MCP give it as "YYYY-MM-DDTHH:mm".

- Summary rows (extended tables and child page tables): COUNTIF and SUMIF conditions can be regular expressions — `=~/pattern/flags` for cells that match, `!~/pattern/flags` for cells that don't (flags i, m, s, u). Patterns that could take exponential time (backreferences, a repeated group holding a quantifier or an alternation such as `(a+)+`, or more than three unbounded quantifiers) are refused and, like a malformed one, match no cell.
- The sidebar keeps the page trees as they were when another page is opened: pages expanded or collapsed stay so, and the path to the opened page is expanded as well (before, every tree but that path collapsed). Kept for the browser tab, and after a reload.
- The table of contents on the right of a document page can be minimized to an icon (the button beside "Contents"), giving the body the width back; the icon shows it again. Remembered per browser.
- Child page tables: an "Auto number" column. Each child page gets a number once, like a database's auto_increment: the pages already there are numbered in their order when the column is added, and pages made, moved or copied in later get the next number, however they came (the editor, the API, MCP). A page keeps its number (moved away and back, trashed and restored), and numbers aren't reused. The values can't be typed or pasted in; they sort as numbers, and the API and MCP give them as numbers.
- Extended tables: an "Auto number" column type (the column menu's "Column type"). Its body rows are numbered 1, 2, 3… at once; a new row (added in the editor, or through the API and MCP) gets the next number, a duplicated row a new one, and a deleted row's number isn't given again. The cells can't be typed or pasted into. Open editors need a reload (the editor version changes).
- Clicking an image in a page shows it over the page (the same lightbox as the chat's images: zoom, ← → through the page's images, Esc to close). In the editor the click still selects the image as well, for its toolbar.

- Image masonry block (slash menu "Image masonry"): images dropped on it (or added with its button) are laid out in 2–6 columns, each at its own aspect ratio, without gaps. Its images are ordinary image blocks inside it, so they can be moved, removed and captioned as anywhere; the order runs down each column, then to the next. Narrow screens show at most two columns. Exported as its images one after another. Open editors need a reload (the editor version changes).
- Extended tables: a name, shown above the table where the ⋮⋮ is (editors type it in place; it's left out in print when empty). It's searched, exported as a bold line before the table, kept when converting to a child page table, and can be given through the API and MCP (`title` on `create_extended_table` / `POST /api/v1/pages/<id>/tables`, and `update_block`).
- Extended tables: an options column's option can be deleted with the trash icon beside it in a cell's list. When cells have it, a dialog says how many and that they will become "None"; OK deletes it and empties them, Cancel keeps it. The column menu's "Delete option…" does the same.
- Callout block (slash menu "Callout"): a colored box with an emoji and a heading, holding any blocks (written in it as anywhere: Enter, lists, images, nesting). Three kinds — note, tip, warning — each with its default emoji and heading in the reader's language; the heading and the emoji (any emoji, searched by name) can be changed. The colors are made from the site's theme (the note takes the primary color's hue, the tip green, the warning amber), always readable (4.5:1). Exported as its emoji and heading in bold, then its blocks. Open editors need a reload (the editor version changes).
- Callouts from Markdown written through the API and MCP (creating a page, `append_to_page`, `replace_section`, `insert_blocks`, `PUT /api/v1/pages/<id>`): a quote starting with GitHub's alert marker — `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]` (`[!IMPORTANT]` makes a note, `[!CAUTION]` a warning; any case) — becomes a callout of that kind. Text after the marker is its heading; the quote's other lines are its blocks, as Markdown (callouts can nest). Markdown read from a page through the API and MCP (`get_page`, `GET /api/v1/pages/<id>`) writes callouts the same way, so it can be written back; a callout's own emoji isn't in it, and one nested in another block (a list item) is written as before (its emoji and heading in bold, then its blocks), as is the editor's "Export as Markdown".
- Child page tables: a summary row, turned on under "Columns shown". As in the extended table, each column can show a sum, an average, a count of numbers or of filled cells, the smallest or largest value, or COUNTIF / SUMIF with a condition written as in a spreadsheet (SUMIF's condition on any column). It's worked out from the rows shown (a filter's hidden rows left out) and is the same for everyone; editors choose it by clicking a column's cell in the row. Masked columns have none. Open pages need reloading once after the update (the editor version went up).
- Chats (the chat block and a block's review thread): clicking an image sent in a message opens it over the page instead of in a new tab. It fits the window, zooms (the buttons, + / - / 0, Ctrl/⌘ + wheel; drag to move a zoomed image), goes through the chat's images with ← → or the arrows, and closes with Esc, the × or a click beside it. Its bar opens the file in a new tab or downloads it; a middle or Ctrl/⌘ click on the image still opens a new tab.
- Pasting without formatting: Ctrl+Shift+V (⌘+Shift+V) in a page pastes the clipboard's text only, a paragraph per line, not read as HTML, Markdown or table data. Into an extended table's cell it stays in that cell (a typed column takes it as its value), and into a code block it's code as before.
- Extended tables and child page tables: pointing at the line between two rows or two columns shows a "+" at its start; clicking it adds a row or a column there. In a child page table a row is a child page: the "+" opens a title field in that place, and the new page goes there among its siblings (offered while the table isn't sorted); a column's "+" opens the add-column form, and the new column is shown at that place. The menus' "add row / column" and "+ New page" stay, for the keyboard and touch screens.
- Extended tables: "Convert to child page table" (the table's ⋮⋮ and ⋯ menus). Each body row becomes a child page of the page, its first cell the page's title, and the other columns the child page table's columns, of the nearest kind: text (several lines if any cell has them), a number as text, a date, an option (several options as text, their names joined with "、"), a checkbox as an option "✓", a person, a masked column with the same sealed values. Formatting, images and other blocks become their text. The header row names the columns. The table is replaced by a child page table showing the new columns, with the table's id (its lock and review threads stay).
- Extended tables: cells can be selected like a spreadsheet's (as in the child page table), by dragging from one cell into another or Shift+clicking a cell. Ctrl/⌘+C copies them, Delete empties them, Esc lets them go, and a paste goes into them: one value into every cell, as each column takes it (an options column only one of its options; the cells that can't take it are left as they are, and their number said), table data from the first cell. A column selected with its button takes a paste the same way.
- `install.sh`: a proxy to the outside, entered once. It goes into `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` in `.env.production` and is used for the image build's downloads and the app's own connections; with Docker, it can also be set on the daemon (a systemd drop-in, with a restart) so that images can be pulled. Podman uses it for pulls directly.
- `install.sh`: semantic search with a PostgreSQL of your own with pgvector (`VECTOR_DATABASE_URL`), not only the bundled vector database. The connection test checks that pgvector is there.
- An external database over SSL whose certificate is from a CA Node.js doesn't know (Amazon RDS / Aurora, an in-house CA): the app verifies the certificate even with `sslmode=require`, unlike psql, so it kept restarting with "self-signed certificate in certificate chain" while install.sh's connection test passed. The production compose now mounts `docker/ca` at `/knowlective/ca` and passes `NODE_EXTRA_CA_CERTS`. `install.sh` asks who issued the certificate when SSL is chosen (a public CA; Amazon RDS / Aurora, whose CA bundle it downloads; or a PEM file on the server), writes `NODE_EXTRA_CA_CERTS`, and tests the connection as the app makes it (`sslmode=verify-full`, so a wrong CA or a host name the certificate isn't for shows up there).
- File storage on AWS S3 without an access key: Admin → Files → File storage can sign in with an IAM role's temporary credentials, through the AWS SDK's default chain (environment variables, EKS IRSA / Pod Identity, the config files, the ECS task role, the EC2 instance profile), the EC2 instance profile only, or the ECS task role only. Access keys still work, for any S3-compatible storage. `install.sh` offers AWS S3 with the EC2 instance profile: it checks the instance's role, and once the app runs, that its container reaches the instance metadata (the PUT response hop limit has to be 2 or more).
- The app's own connections to the outside use the proxy in the standard environment variables (`HTTPS_PROXY` / `HTTP_PROXY`, with `NO_PROXY`) when none is set in the admin console; the admin console shows it.
- `install.sh`: with file storage on AWS S3 through the EC2 instance's IAM role and a proxy set, `.amazonaws.com` is added to the hosts reached without the proxy (`NO_PROXY`), so S3 is reached directly (through the VPC's S3 gateway endpoint).

### Changed

- Admin console: the users and groups lists show 20 at a time, with page links and a name filter (users also by email address). Both work in the page, without loading another one.
- Admin console: the "Admin console" label at the top left has a line of its own under the site's name.
- A child page table's or extended table's title counts as a heading for the table of contents (the table of contents block, the headings on the right of the page, and the exported table of contents): a titled table is listed one level below the heading above it, and a click scrolls to the table. Untitled tables aren't listed.
- The "/" menu is twice as wide (700px, never wider than the window), so the items' descriptions fit.

- In the sidebar's footer, one's own avatar and name open the account screen; the separate account icon is gone.
- The extended table's buttons are easier to see and to hit: the column's and the cell's menu buttons are larger, with drawn dots (no longer cut off above the first row), and the "+" on a table's borders is larger. Pointing at a cell's menu button marks the row and column its menu acts on (in the open menu, just the row or the column of the item pointed at); a column's button marks its column.
- Emails name the site by its name (Admin → Overview), not "knowlective": the subject and text of invitations, registration, password reset, confirmation codes, address changes and the test email.
- The headings of the login, invitation and app-connection (OAuth consent) screens, and the empty home screen, name the site by its name too.

- Opening a page you can't open while logged in (it doesn't exist, you don't have permission, it's in the trash, or it's a shortcut to such a page) no longer shows a "not found" screen: you're taken to your usual page, and a dialog says the page doesn't exist or you don't have permission to view it. Every one of those cases gets the same answer, so it doesn't tell which pages exist. The same for a page's history and permission settings. Not logged in, it's the login screen as before.
- Admin → Users → Single sign-on: "Let accounts that log in with single sign-on change their name" can't be ticked while "Update the display name at every log-in" is on, and says why (it had no effect then, as the name would be overwritten at the next log-in). Its saved value is kept.
- The slash menu: in Japanese, "表" (and "hyou") finds the child page table too.
- Export as PDF: smaller text (10.5pt body, headings scaled to match).

### Fixed

- Tables: the name label on another person's cursor was cut off when they were in the first row.
- The name label on another person's cursor goes on the cursor's left where it doesn't fit on the right (the last columns of tables and extended tables, narrow columns, the window's edge), instead of being cut off. It has a little more padding, and its text is white on middle colors (teal, orange, green…), where black was hard to read; so on whiteboards too.
- The tab's title of an open page ends with the site's name set in the admin console ("Page title | Site name"), not always "knowlective".
- Admin console: a row's "⋯" menu, opened right after scrolling, sometimes closed again at once.
- Turning on desktop notifications in the account screen no longer spins without end. It says what it waits for: the permission (Edge asks quietly, with only a bell icon in the address bar) or the browser's push service, which it stops waiting for after 30 seconds with a note that a network or proxy may be blocking it.
- Images could no longer be made larger than 600px with their resize handles: the cap on an image's width on screen (600px) applied to resized images too. It now applies only to images that were never resized.
- Links in a page being edited that aren't in its text (a link preview card, a chat message's link, a video embed's link) opened a new tab even when they led to this site; they now open in the same tab, as elsewhere.

- Japanese input: "・" turned into "/" with F10 (or another conversion to half-width) gave "・/" in a page, the "/" added after the "・" instead of replacing it, and the slash menu opened. It now gives "/" (and opens the menu, as typing "/" does). The same for "@".
- MCP sign-in from Codex (ChatGPT's desktop app) failed after "Allow" with "Authorization server response missing required issuer". The OAuth metadata no longer advertises `authorization_response_iss_parameter_supported`: Codex then requires `iss` on the redirect but its callback drops it. Every response to the app still carries `iss` (RFC 9207), so apps that check it can.
- The headings on the right of a page: the one marked as being read could stay on a heading in a closed toggle wherever the page was scrolled (a heading out of view counted as at the top of the window). Headings in a closed toggle are now passed over, and opening or closing a toggle updates the mark.
- Japanese input in the editor (the body and table cells): Backspace while composing committed the kana typed so far ("かん" of "かんじ") instead of taking back the last one and going on composing. Seen in Chrome and Edge.
- Lists in the admin console and the account screen (users, invitations, knowledge roots, group members, API keys, passkeys, connected apps, the trash and others): the cells are centered vertically. The text sat at the top of each row, out of line with the row's avatar and buttons. The audit log and the claims of a single sign-on test, whose text wraps over several lines, stay top-aligned.
- Adding members to a group: people without an email address (accounts single sign-on made with "allow sign-in without an email address") weren't suggested, so they couldn't be added. They're now found by their name.
- `install.sh`: behind a proxy, the check that the app started could go through the proxy (when the address the app is bound to isn't in `NO_PROXY`) and report "Couldn't confirm it started" although it had. The check now never uses the proxy.
- Before the first setup, the log repeated "[notifications] recording the existing pages failed … Instance setup has not been completed yet" every minute. That's expected then and is no longer logged.
- Export as PDF: a table could run off the page (columns set wider than the page in the editor), and a long URL or word without spaces could spill out of its cell.
- A knowledge root's favicon: the site's icon could come back in the tab after the page was refreshed (for one, right after setting the favicon).
- Admin → a group's members: typing in the search box right after adding people (or after leaving it for a moment) could show no suggestions.

### Security

- The Docker image no longer carries the node-gyp (and the `tar` package it uses) bundled in pnpm, which only builds native modules while installing packages, done before the image is finished. That `tar` (7.x) has a denial of service in extracting archives (CVE-2026-140252), fixed only in `tar` 8, which node-gyp can't use yet. Recovery commands (`pnpm admin:recover` and the like) work as before.
- DOMPurify, which Mermaid uses to sanitize diagrams, is updated to 3.5.1 (GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q: a `SAFE_FOR_TEMPLATES` bypass, an option this app doesn't use).
- semver, used by sharp, onnxruntime-node and others, is updated to 6.3.2 / 7.8.6 (GHSA-rfgr-cjwv-66j6: a regular expression denial of service in parsing version ranges).
- mysql2 (used only by Prisma's command-line tool; this app doesn't use MySQL), parse5 (through jsdom) and es-toolkit (through Mermaid) are updated to 3.27.0, 8.1.1 and 1.54.0 (GHSA-f763-mv98-7rv9: SQL injection in a server mode; GHSA-wp8c-jm64-5g84: denial of service; GHSA-mc5p-3gj7-h877: code injection through template options).

## [0.8.4] - 2026-12-01

### Added

- Pages can be pinned to the top of one's own sidebar: with the pin shown when a page's row in the sidebar is pointed at, or "Pin" beside "Follow" on the page. They stay in their place in the tree too, and are reordered by dragging (or Alt+↑↓). Only pages one can open are listed.
- Account → "Text size": the size of the app's text, from 70% to 200% (100% is the usual size), tried out on the whole screen as it's chosen and kept on one's account when saved. Text in whiteboards and slides, printing and exported PDFs keep their size.

### Security

- The `cross-spawn` package that Prisma's command-line tool uses is raised to 7.1.2, fixing a command injection on Windows (GHSA-ghv9-86vm-4v8m). The Docker image runs on Linux, which isn't affected.

## [0.8.3] - 2026-12-01

### Changed

- Adding a Markdown or PDF file: the dialog says how "Expand into the page" (adds to what's there) and "Replace this page" (takes its place, title included) differ.

### Fixed

- Document pages: the headings listed on the right of a wide screen are shown as soon as the page is opened, to people who can only view it and to people who aren't logged in too. They only appeared once the page was changed.

## [0.8.2] - 2026-11-30

### Changed

- Extended tables: filters. "Filter" above the table, looking and working as a child page table's (also for people who can only view the page), takes a condition per column by its type: words, a range of numbers or dates, options, people, checked or not (masked columns can't be filtered). It's one's own, kept encrypted on one's account (for someone not logged in, while the page is open), and follows its columns when they move. Those who can edit the page can make theirs everyone's default; it's shown to all who have no filter of their own, who can also go back to it. The summary row is of the rows shown. While a table is filtered, a row changed or added stays shown on that screen until the filter changes; ↑, ↓, Tab, pasted tables, and copying, emptying or styling a column pass over the hidden rows; and a change over a selection that includes hidden rows is refused. A filter isn't access control: every row is still in the page, its search, exports and API.
- Child page tables, boards and calendars: those who can edit the page can make their filter everyone's default, as with the sort. It's shown to all who have no filter of their own; clearing it is kept as one's own choice (every page shown), and one can go back to the default. Boards and calendars now say, as tables do, whose filter it is and how many pages it shows. Options that have been deleted no longer count in a filter (it could hide every page), and a filter on a hidden column is in the panel.
- Extended tables and child page tables: text pasted into an options cell (its option button or select focused, or the caret in an extended table's typed cell) chooses the options it names, when they're the column's (several, a line or a comma between them, in a multiple-options column). Text that isn't one of the column's values changes nothing, and that's said. In an extended table, the same goes for a number, date or checkbox column's cell; before, plain text pasted with the caret in a typed cell went into its hidden blocks.
- Child page tables: a table pasted into them (from a spreadsheet, or tab-separated text) fills the cells from the one pasted into (or the selected cells' top left) rightward and downward; one value pasted with cells selected fills each of them. Each cell takes its value where it's one of its column's: an option or a person named by it, a date ("2026/12/1" too), text. What isn't, the title and built-in columns, masked columns, rows that can't be changed and what goes beyond the table's rows (pasting doesn't add child pages) are left out, and that's said.
- Child page tables, boards and calendars: while filtered, a page changed or added there stays shown on that screen until the filter changes, even when it doesn't match any more (it went away at once).
- The Docker image installs Debian's security updates when it's built, instead of waiting for the Node.js image to include them.

### Upgrade notes

- Pages open before the update have to be reloaded to keep editing (the editor's version changed).

## [0.8.1] - 2026-11-27

### Added

- Whiteboards and slides: groups. Boxes and lines are grouped with Ctrl/⌘+G (ungrouped with Ctrl/⌘+Shift+G, or from the selection bar and the new menu); a click picks the whole group, a second click one of its items. Copies of a group are a new group. The API and MCP (`edit_whiteboard`) can set an item's `group`.
- Whiteboards and slides: several selected boxes and lines are resized together, keeping their proportions, from the corner of the frame around them (their text keeps its size).
- Whiteboards and slides: a menu on the right button (a right-button drag still moves the view), the menu key or Shift+F10: cut, copy, paste, duplicate, group, ungroup, bring to front, send to back and delete.
- Whiteboards: a chat about an item, like the chat about a document's block: "Start a chat" in the board's menu opens it over the board's right side, and each item with messages has a mark with their number (a click opens it). It can be resolved and reopened; the messages are not part of the board.
- Public pages: a page under a public page (or under a public knowledge root) can be kept out of it, with the pages under it, from its permission settings ("Keep out of the publishing"); people who aren't logged in can no longer open them. Undone from the same place; both are recorded in the audit log.
- Admin console → Overview → "Favicon": the icon in the browser's tab for the whole site (PNG, ICO or SVG up to 200 KB; SVGs are checked as logos are). A knowledge root's own favicon still takes its place on that root's pages; the home-screen and app icons stay the default ones. Setting it and going back to the default are recorded in the audit log.
- Document pages: on a wide screen, the page's headings are listed on its right, the one being read marked; a click scrolls to it. Not printed or exported, and not shown while a review chat is open.
- Going back to a screen after following a link on it (a child page table, board or calendar, an extended table, a page's text, search results…) briefly marks the row, card, cell or link that was followed, scrolled into view if needed.
- Whiteboards: a whiteboard block in a document can show only a part of the board: "Part shown" opens the board to pick items (a click, with its group, or a frame drawn around them). A group picked is shown with whatever is put in it later; connectors between the items shown are shown with them. "Show the whole board" goes back. Grouping a whole group with more items now keeps that group (the others join it) instead of making a new one.
- Whiteboards: links to objects. "Copy link" in the board's menu copies the page's address naming the objects picked (`?items=…&groups=…`); opened, the whiteboard shows them in the middle, picked (a note if none of them is there any more). Someone who can only view the board can pick objects too (a click; a drag still moves the view), to copy a link to them or export them.
- Whiteboards: the page menu exports the board as a PDF too (its text stays text, as in a presentation's PDF), and the board's menu exports the items picked (with the connectors between them) as PNG, SVG or PDF.
- API and MCP: copying a page and the pages under it as they are, to another knowlective site or elsewhere on the same one: content and block locks, whiteboards, presentations with their speaker notes, child page table columns and values, attachments. `POST /api/v1/pages/<id>/export` (MCP `export_page`) makes a one-time link (10 minutes, usable once), and `POST /api/v1/pages/<parent>/import` (`import_pages`) on the site to copy to fetches it, server to server. `POST /api/v1/pages/<id>/copy` (`copy_page`) does both on one site. Links between the copied pages point to the copies. On another site, people are matched by email address (sent only as salted hashes) among those who can open the parent page; the others are removed. Chats and history aren't copied. Making a link and copying are recorded in the audit log. Admin console → Users → API: "Accept page copies from sites at private (intranet) addresses" (off: public https sites only).

### Changed

- Images in pages are shown at most 600px wide on screen (their saved width is kept; print and the PDF export are unchanged).

### Fixed

- Whiteboards: connectors meeting a box at one point are spread along its side in the order of the way they come from (not only where their other ends are), so two from the same side no longer cross where they turn in.
- Whiteboards: where the connector in front has no room to hop at a crossing (too near one of its corners), the one behind hops instead.
- Whiteboards shown in a document: full screen covers the whole window (it kept the block's height, with the rest of the page showing below), and the board is fitted again to the space it has when going in and out of it.
- Extended tables: the ⋮⋮ of a block in a cell can be grabbed with the mouse. It's left of the block, over the cell's padding and the column before, and moved to another block (or went away) on the way to it.

### Upgrade notes

- Pages open before the update have to be reloaded to keep editing (the editor's version changed).

## [0.8.0] - 2026-11-25

### Added

- Admin console → Overview → "Page history": a retention period in days. Versions older than it are deleted hourly, keeping each page's newest version from before the period (so a page can still be restored to any moment in the period), along with presentation history from before it. Off (kept forever) by default; setting it and each deletion are recorded in the audit log.
- Admin console → "Usage": a dashboard for site admins (auditors read-only). It shows the data the site holds now (database, vector database, attachments, page bodies and history, by knowledge root) and activity over the last 7, 30, 90 or 365 days: edits in the editor, API calls and MCP calls per day, and per person (edits, pages created, chat messages, uploads, API and MCP reads / writes, stored files, last active), per API key or connected app, and per MCP tool. Counts start when this version is installed and are kept for two years. Only counts are stored, not what was read or written.

### Changed

- API and MCP: a child page's row now tells who created and last changed the page (`createdBy` / `updatedBy`, `{ id, name }`), in `get_child_properties` / `GET /api/v1/pages/<id>/children` and in a child page table's rows from `get_table` / `GET /api/v1/pages/<id>/tables/<id>`, which also get `createdAt` / `updatedAt`.
- Extended tables: the bar above the table (header row, row titles, summary row, adding a row or column, deleting the table) is now a ⋯ menu on the right of the table's header, as on child page tables. It also duplicates the table.
- Extended tables: a masked column's menu items now read "Show the values" / "Hide the values" (was "Show" / "Hide the column", which sounded like hiding the column itself).

### Upgrade notes

- A database migration adds the `UsageDaily` table; it's applied on startup.

## [0.7.1] - 2026-11-24

### Added

- Child page calendars can be shown as a Gantt chart over a week, a month, three months, a year or three years, from a start and an end date column. Bars can be moved and resized.
- Whiteboards and slides: a box's outline can be removed, drawn thick, dashed or double, and given a color, and its text can be set to any font weight from 100 to 900.
- Whiteboards and slides: double-clicking the handle that moves a box's text puts the text back in its default place.
- MCP: extended tables can be created (`create_extended_table`, with typed columns) and their rows and columns added and deleted (`add_table_rows`, `add_table_column`, `delete_table_rows`, `delete_table_column`). `list_blocks` gives an extended table's row count and column types. The same through the API: `POST /api/v1/pages/<id>/tables`, and `POST` / `DELETE` on `…/tables/<table id>/rows` and `…/columns`.
- MCP and the API can move a page to the trash (`delete_page`, `DELETE /api/v1/pages/<id>`), to be restored from there as usual. Only a page without child pages: a subtree is deleted from the bottom up (a presentation's slides with `delete_slide` first). Needs edit access, and the page not locked; a knowledge root's top page can't be deleted. Recorded in the audit log.
- Editor: a table can be turned into an extended table from the ⋮⋮ menu ("Convert to extended table"), keeping its text, colors, header row and column, and column widths. Merged cells are split.

### Changed

- Moving a page to the trash (the page menu, the sidebar, a presentation's slides, and the API and MCP) is now recorded in the audit log, with how many pages under it went too. Its title is shown to those who could open the page were it not in the trash.
- Whiteboards and slides: holding Shift while drawing a line or dragging its end now snaps it to 15° steps instead of 45°.

### Fixed

- A presentation's full-screen button now fills the window with the slide, with nothing of the page showing behind it.
- The space below a slide's background color bar was missing.

## [0.7.0] - 2026-11-23

### Added

- Presentation pages (the sidebar's "＋" menu). Each slide is a 16:9 canvas edited like a whiteboard, with up to 200 slides: add, delete and drag them to reorder or into another presentation in the sidebar; text sizes and a background color or image; page numbers (position, start number, hidden on single slides); slides hidden from presenting and the PDF. Slides aren't pages of their own: they're left out of the sidebar and page lists, and their address opens them in their presentation.
- Presenting: on your own screen, or asking everyone viewing to switch. Each person chooses whether to; those who do follow the presenter's slide. Anyone who can view the presentation can present.
- A presentation's PDF, with real, selectable text placed as on screen (Korean and emoji through extra fonts, loaded only when needed).
- Speaker notes per slide, only for people with edit access, and not searched.
- A presentation's history: restore the whole of it (slides, order, content, notes and settings) to an earlier point.
- Slides are searched (one result per presentation, opening the slide found) and can be listed in linked tables and boards. The API and MCP can list, add, hide, move and delete slides and edit their content.

### Changed

- Page versions are now stored as differences from the previous version, with a whole version every 20, for all pages. Existing versions are left as they are.

### Upgrade notes

- Run the migrations (done on start in the Docker image). Back up the database first: **once versions have been saved as differences, an older release can't read them**, so going back to one means restoring that backup.
- Editors left open across the update are asked to reload (the collaboration version changed).

## [0.6.0] - 2026-11-23

### Added

- The API and MCP can read the tables in a page's body (tables, extended tables and child page tables, linked views too): list them (`GET /api/v1/pages/<id>/tables`, MCP `list_tables`), and read one whole or only some of its columns (`GET /api/v1/pages/<id>/tables/<table id>` with `?column=<name>`, MCP `get_table`). Values come by column name and by the column's type; masked values can't be read

- The API and MCP can change a single block: list a page's blocks with their ids (`GET /api/v1/pages/<id>/blocks`, MCP `list_blocks`), change one's text or settings (`PATCH …/blocks/<block id>`, `update_block`), insert blocks beside it (`POST …/blocks`, `insert_blocks`) or delete it (`DELETE …/blocks/<block id>`, `delete_block`). A block keeps its id, type and nested blocks; settings include those of knowlective's own blocks (a TODO's state, a diagram's code, a child table's title…), each value checked; an extended table's cells take their column's value. Page and block locks, the page's history and notifications apply as for other writes; masked values can't be read or written

### Fixed

- MCP's `replace_section` replaced a section holding a mention, losing the mention; it's now refused, as for the other blocks Markdown can't carry back

## [0.5.0] - 2026-11-22

### Added

- Extended tables' columns can have an input rule, as child page tables have: number (shown with thousands separators and a set number of decimals), date, option (one or several, with colors), checkbox, person, or masked with the column's passphrase. A typed column's cells hold its value only, put in with a control, and stay text for search, exports and the summary row. Changing a column's type turns its cells into values, asking before emptying those that can't be. Masked values are sealed in the browser and left out of search and exports

- Other people's cursors (in documents and on whiteboards) show their avatar and name on a badge in their avatar color, the name in a light shade of it on a dark color and a deep one on a light color. Chat names take the same color

- Without a picture, a person's avatar is a mosaic of triangles in shades of one color, with their initial on it (as written: upper or lower case). The color (a suggested one or any other) and another pattern can be chosen on the account screen; until then, their cursor's color is used

- Whiteboard text can be highlighted, in yellow, green, blue, pink or orange: from the highlight button of the bar above the selection (for the selected words while typing, or the whole text of the selected items), or Ctrl/⌘+Shift+H for yellow (again takes it off). Shown in PNG and SVG exports too

- Whiteboards have hexagons (the hexagon tool, X): level top and bottom, corners at the middle of the left and right, every inner angle 120°. Their width and height can be anything but taller than a regular hexagon (Shift: a regular one). Connectors meet them at a corner or the middle of a side (elbow connectors: the left and right corners and the middles of the top and bottom)

- People can set a picture of themselves on the account screen (made a small square in the browser; PNG, JPEG or WebP). It's shown by their name: at the bottom of the sidebar, on their chat messages, in the "@" menus, as a TODO's assignee and in the admin console's user list. Without one, the first letter of their name is shown. Like names, only to people who are logged in

- Review chats beside the page, like comments: "Start a chat" in a top-level block's ⋮⋮ menu opens a chat about that block in a pane on the right, which stays in view as the page scrolls. Blocks with a chat show a mark with the number of messages; a chat can be resolved (the mark goes) and reopened, and a new message reopens it. They aren't part of the page: not printed, exported or searched. Anyone who can open the page reads them; those who can edit it post and resolve. Everything a chat block has works in them (replies, reactions, mentions, files, notifications)

- Cells of a child page table can be selected like a spreadsheet (drag across them, or click one and Shift+click another) and copied with Ctrl/⌘+C as a table, for spreadsheets and documents: what they show (an option's or a person's name, a date, a masked value only while its column is shown). Ctrl/⌘+C in a single cell copies that cell

- The API and MCP can read a page's child pages with their properties (the values in its child page table's columns): `GET /api/v1/pages/<id>/children` (all columns, or `?property=<name>` for some) and the MCP tool `get_child_properties`

- The API and MCP can send people a notification about a page, with a text of up to 2,000 characters whose links work: `POST /api/v1/pages/<id>/notifications` and the MCP tool `send_notification`. Only to people who can open the page (`GET /api/v1/pages/<id>/people`, MCP `list_page_people`), by someone who can edit it. They appear in the notification list (a new kind, "messages", that can be turned off on the account screen) and as desktop notifications. The sender may send one to themselves (a script or an AI app telling its owner it's done), and the notification names what sent it: the connected app, or the API key

- MCP can rename pages (`rename_page`), as the API's `PATCH /api/v1/pages/<id>` already could

- Whiteboard boxes can be made transparent (a new color in the selection bar): the board shows through, and shapes keep their outline. Exports draw them without a fill

- Parts of a whiteboard's text can be made bold, italic, underlined or struck through, and given a text color (the selection bar's buttons, or Ctrl/⌘+B, I, U and Ctrl/⌘+Shift+S): select words while typing, or select items to style their whole text. The text colors are dark ones that stay readable (a contrast of 4.5:1 or more) on every item color. Exports keep the styles; text written through the API or MCP loses them

- Public pages' link cards (Open Graph and Twitter / X) show an image: the knowledge root's favicon when it's a PNG and the root page is public, otherwise the app icon

- Single sign-on can let in people the identity provider has no email address for (admin console → single sign-on → "Allow accounts without an email address"): their account is made without one, only while no email domains are listed. An address that isn't verified isn't kept. They can add one later on the account screen, or a site admin can ask for one from the user list

- Site admins can change another user's email address from the admin console (the user list's "⋯" menu): a code is mailed to the new address, and the address changes when the user signs in and enters it on their account screen. The user can turn it down, and the admin can cancel it. Needs mail sending to be set up

### Changed

- A click in a child page list, table, board or calendar, a chat, an embedded whiteboard (and the other blocks of their own like them) is for what was clicked: the editor no longer selects the whole block first. Such a block is selected, moved or deleted with its ⋮⋮ handle

- The whiteboard's toolbar has one button for the shapes drawn by dragging (rectangle, ellipse, diamond, hexagon): it draws the last one chosen, and its corner mark opens the others. Their keys (R, O, D, X) still work and change the button too

- The product's name is written in lower case, "knowlective", everywhere: the default site name (and "powered by knowlective"), screen titles, emails, the admin console, the authenticator app and passkey names given to new registrations, and the documentation. A site name or email sender name still set to the old default "KNOWLECTIVE" is changed to it; one set to anything else stays as it is. Environment variable names (`KNOWLECTIVE_…`) don't change

- A mention in a chat message has more room around the name, in a slightly smaller font

- A whiteboard text item is as tall as its text: its handle (now on its right edge) changes only the width, and the height follows as you type

- Tab and Shift+Tab in an extended table work as in a table: to the next or previous cell, with its content selected, also from a cell with text in it. Where the block has a Tab of its own, that comes first: a code block indents, a list item or TODO with one above it nests under it, and Shift+Tab takes a nested block back out

- Pages in your personal knowledge root (My Page) can be moved out into other knowledge roots, to share a draft: from the page menu's "Move" or by dragging in the sidebar. Like any move, what changes in who can see it is confirmed first. Pages from other roots still can't be moved into a personal root

- New whiteboard connectors are drawn like the last connector you styled (arrowheads, straight or elbow, line style), remembered in your browser

- Tab in an empty cell of the last column of an extended table goes to the first cell of the next row, instead of the cell below

- Choosing the whiteboard for a document's whiteboard block lists whiteboards only, each after the titles of the pages above it, instead of every page with the others greyed

- The sidebar lists every child page by default. Folding pages with many child pages is now each person's choice, with how many are listed (account screen → "Sidebar"), and the "N more pages" row lists the rest in place instead of opening a dialog

- Every save button in the admin console is on the right, with its message beside it (site name and logo, desktop notifications, auditors, API, adding files and network access were on the left)

- Shapes and text pasted from Miro without a fill come in transparent instead of white (frames without a color stay white)

- The whiteboard's selection bar shows one button for the shape, with the shapes in its menu, so the bar fits on one row with the new text buttons

### Fixed

- A new whiteboard shape's placeholder ("Type here") was cut off at the bottom

- Security: the `effect` package that Prisma's configuration uses is raised to 3.22.4, fixing a ReDoS (GHSA-7589-6fvf-x4pw)

- On a whiteboard, the placeholder of a new item's text stayed over Japanese (or other IME) input until it was confirmed

- Links in a table's cells looked like plain text: they're now bold and underlined with a link icon, like links in the rest of the page

- A whiteboard connector inside a transparent box (a frame around boxes and their connectors) couldn't be clicked: the frame was selected. Clicking its line now selects the connector, and elsewhere in the frame, the frame

- ↑ / ↓ in a TODO stopped on a line between blocks, then at the start of the next TODO's text. They now go straight to the block above / below (a nested TODO first) with the caret at the end of its text, also when coming into a TODO from another block

- Tab in a TODO that can't be indented could move the focus to its checkbox after some text had been selected and the selection was gone

### Upgrade notes

- Pages left open from before the update ask to be reloaded before they can be edited again (the collaborative editor's version changed)
- With single sign-on, accounts linked to the identity provider (other than site admins) can no longer log in with a password or a passkey, nor reset their password: they log in through the identity provider. Someone used to logging in with a password after their account was linked has to use single sign-on

### Security

- Fixes for security issues; please update to it. Published as GitHub security advisories:
  - GHSA-5v55-rm2q-mmhg (medium): with single sign-on alongside passwords, someone disabled at the identity provider could still log in with a password or a passkey
  - GHSA-66cf-j2rg-7rfq (medium): when single sign-on took over an account with an unconfirmed address, AI apps connected to it through OAuth (MCP) stayed connected
  - GHSA-675g-7c8c-jpfq (medium): without a public URL set, the OAuth discovery documents for MCP were built from the request's Host and could be kept by a shared cache
  - GHSA-9782-44xm-3w45 (low): the OAuth consent screen fetched an app's metadata document from any address before the visitor logged in, without a limit

### Changed

- On the account screen, the MCP section is titled "MCP", and "Copy the address" copies the MCP server's address straight to the clipboard (a dialog to copy it by hand only where the browser doesn't allow it, such as on plain http)

## [0.4.0] - 2026-11-18

### Upgrade notes

- Behind a reverse proxy with `KNOWLECTIVE_BASE_PATH`, AI apps that connect over OAuth look for `/.well-known/oauth-authorization-server<base path>` at the root of the domain: pass that path on to KNOWLECTIVE as well if you turn the MCP server on

### Added

- An MCP server at `/api/mcp`, for AI apps (Claude, ChatGPT, Cursor…) to search, read and write pages as the person who connected them, with their permissions. Part of the API: turned on in the admin console's API settings (off by default). Apps connect with OAuth (this site is the authorization server: the person signs in and agrees, choosing read-only or read and write; dynamic registration and client ID metadata documents) or with a personal API key; connected apps are listed, and disconnected, on the account screen. Writes create pages, add to their end or replace one section under a heading — never a whole page, and not a section holding blocks Markdown can't carry back unchanged

### Security

- The dependency audit ignores GHSA-fc5q-39xc-vjpf (picomatch, no fixed version yet): it's reached only through next-intl's message extraction, which isn't used

## [0.3.2] - 2026-11-17

### Added

- A knowledge root can have its own favicon (PNG, ICO or SVG), set from its root page's menu by those who manage it: shown in the browser's tab on its pages and by its name in the sidebar, to everyone who can open the root page
- The sidebar can be hidden (its button at the top right) and shown again (a button at the top left), remembered per browser
- The sidebar marks pages that are public on the internet (readable without logging in) with a globe

### Security

- Next.js updated to 16.4.6 (GHSA-mfr8-8qww-v76h)

### Changed

- The sidebar folds a page's child pages into "N more pages" from 6 of them on (was 31): the 5 most recently changed stay listed, newest first, with the one on the way to the open page
- Opening a page no longer covers the screen with a loading overlay (it made pages show more slowly)
- Choosing someone from the "@" menu (in a page and in a chat) puts a line break after the mention, not a space
- Whiteboard: Shift held while dragging keeps the drag straight across or straight down (whichever way it went further); with Ctrl/⌘ also held as it ends, the drag leaves a copy there and the original stays, as Alt does
- Extended table: Tab in an empty cell goes to the next cell (the one to the right, else the one below; nowhere from the last), and in a cell with text it nests the block under the one above, as elsewhere in the page (Shift+Tab takes it back out)

## [0.3.1] - 2026-11-16

### Security

- Fixes for several security issues found in a review of the source code; please update to it. Published as GitHub security advisories:
  - GHSA-v98x-r7j4-vmmc (medium): moving a page could make its trashed sub-pages readable to the mover
  - GHSA-x8h8-c4f7-9cwr (medium): an address registered through an invitation without a recipient could be linked to that person's single sign-on, sharing the account
  - GHSA-q24v-2p79-6p32 (medium): copying files from another page in someone else's editor could expose files of pages the copier can't open
  - GHSA-h6fx-j7j8-ch9p (medium): search could show excerpts and names of attachments from pages the searcher can't open
  - GHSA-f8c6-wgqc-27hr (low): concurrent requests could exceed the limit of 5 tries for a 6-digit confirmation code
  - GHSA-p95g-7f3q-pw5j (low): many simultaneous sign-ins could slow the whole server (scrypt)

### Added

- Extended table: a ⋮⋮ handle on its left, as other blocks have, to drag the table elsewhere or duplicate or delete it; table data pasted into a cell (from a spreadsheet or another table) fills the cells from there, adding the rows and columns it needs (up to 200 rows and 20 columns); a column can be selected with its button at the top, then copied, emptied (Delete), given a text color, background or alignment, moved left or right (or dragged), or deleted
- A URL pasted into text becomes a link reading as its page's title: a page of this site (if the person pasting can open it), or another site's page while link previews are on (the title fetched as for a preview). A URL alone on an empty line still becomes a preview card
- A linked view's page can also be chosen by pasting its address in the page picker
- Linked views: "リンクテーブル", "リンクボード" and "リンクカレンダー" in the slash menu show another page's child pages, with that page's columns, as a table, board or calendar. The page is chosen when the block is inserted (and can be changed later). Each viewer sees what their own access allows: those who can't open the page see only that it can't be shown, without its title. Values can be changed and child pages added (under that page, with edit access there) from the linked view; columns are added and changed only on that page. Changes show on pages with linked views as they're made, and a child page shows its values under its title while a linked view shows them, even without a table on its own parent
- Opening a page shows a loading overlay over the whole screen while its data is read and its content arrives (after a moment, so a quick load doesn't flash). Before, the previous page stayed as it was until the new one appeared
- Images and files in chats: attach them with the 📎 button, or paste or drop them on the chat (up to 10 per message, with or without text). They're stored as the page's attachments, with the same checks as other uploads (file uploads on, allowed extensions, size limit). Images show in the message, other files are links to download them, and attached files are searchable like messages. Taking a message back takes its files with it
- The child page list and board can be sorted (list: by title, creation or last change; board: the cards in each lane, by any column). As in the child page table, each person's order is their own and kept on their account; those who can edit the page can make theirs the order for everyone
- A code block's "Format" lays out code in more languages, code written on one line (minified) included: C, C++, Java, C#, Objective-C (clang-format), Python (Ruff), shell scripts (shfmt), Lua (StyLua), PHP, XML and Pug, with the chosen indent. The formatters run in the browser and load the first time they're used (clang-format is a few MB). Other languages still only have their indentation changed
- Code pasted into a code block takes the indent chosen in its picker (2 spaces, 4 spaces or a tab), each line keeping its level
- Memory settings for the bundled PostgreSQL and vector database in `.env.production` (`POSTGRES_SHARED_BUFFERS`, `POSTGRES_EFFECTIVE_CACHE_SIZE`, `VECTORDB_SHARED_BUFFERS`; PostgreSQL's defaults if unset). Raising `shared_buffers` (about a quarter of the memory) makes reading faster, since the encrypted database decrypts each page it reads from disk
- An access log: one line per request on standard output (the container's log) with the time, client IP, method, path (without the query string; tokens in invitation, password reset and email change links left out), status, milliseconds and the X-Forwarded-For header as received. On by default in production; `KNOWLECTIVE_ACCESS_LOG=0` turns it off
- More reactions in chats: 👌 🙆 (got it), 🙇 (thanks) and 💯, in two rows
- Shortcuts to a page ("ショートカットを作成" in the page menu, below "移動"): an entry in the page list, under any page one can edit (one's own root too), that opens the page. It's placed with the same dialog as a move, and is moved, reordered and removed (with the "×" on its row, to the trash) like a page; the page itself stays where it is. What it shows depends on each viewer's own access to the page: those who can't open it see "(開けないページ)", without its title, and its address is "not found" for them. Nothing can be added under a shortcut, and the child page blocks, the API's Markdown and the sitemap leave shortcuts out
- A list of a page's child pages ("子ページの一覧" in the page menu, when it has child pages one can open), filtered by title
- In a PDF block's full screen, the page can be zoomed (50–400%, with the buttons beside the page number, +, - and 0, or Ctrl/⌘ + the wheel) and dragged around when it's larger than the window
- The move dialog filters the pages by title, each match shown after the titles of the pages above it
- Knowledge roots in the admin console ("ナレッジルート", site admins; auditors view it): every knowledge root but the users' own, with its name, number of pages, the groups with access and when it was made, and nothing of what's in it. A knowledge root can be deleted there (typing back a code to confirm): nobody can open any of its pages any more, nor find them in search, and pages open in it are closed. Nothing is removed, and it can be restored on the same screen, with the same access. Both are recorded in the audit log
- Copy, cut and paste on a whiteboard (Ctrl/⌘+C, X, V): the selected items, with the connectors between them, paste under the pointer (or in the middle of the screen), also on another whiteboard; pasting again there puts each copy a little further down and to the right, and one undo takes a paste back. Images pasted on another page become that page's own attachments, as for blocks. Other apps get the items' text. Items copied in Miro paste as the board's own: sticky notes (their color matched to the nearest of the board's), rectangles, ellipses, diamonds, text, connectors with their labels and the sides they're attached by, lines, and frames (a rectangle with the title above); Miro's images, drawings and other kinds are left out, with a note saying how many. Text from elsewhere becomes a text box
- CSV files (and TSV) dropped or pasted into a page can be attached or expanded into a table, its first row the header row (UTF-8 or Shift_JIS; quoted fields may hold commas and line breaks; up to 1,000 rows and 50 columns, more is cut off with a note). Like Markdown and text files, they can be expanded with adding files turned off

### Changed

- Pages and the page list on the left load faster: a page's permissions are read in fewer steps, and the knowledge roots in the page list are read all at once instead of one after another
- A page with more than 30 child pages doesn't list them all in the page list on the left any more: only the one on the way to the open page, with "ほか N ページ" (or "N ページ", when none of them is open) for the rest, which opens the list of its child pages
- A wrong passphrase for a masked column is said in the passphrase dialog, to type again, instead of a second dialog; the dialog stays open, saying it's checking, while the passphrase is checked
- A whiteboard's two boxes can be joined by more than one connector, through different sides: a connector is refused only where one already joins them by the same sides (a connector drawn without choosing a side matches any side)
- Code blocks have a little room above and below them

### Fixed

- In the extended table, ↓ went to the cell on the right instead of the one below; ↓ and ↑ now move within the column, and out of the table from its last and first row
- A date typed as digits (20261116) didn't become 2026/11/16: the browser took up to six digits of year
- A new page under one whose child page table, board or calendar has columns showed those (empty) columns under its title; they now show once the page has a value in one
- Quoting selected text in a chat no longer makes the message a reply (a reply already started, to any message, stays one)
- Quoting selected text of a chat message worked only some of the time: pressing the "引用" button could clear the selection (and the button with it), and a triple click didn't offer it at all. Over one's own message the button is now inverted, as it was hard to see on the message's color
- Tab (or Shift+Tab) in a list item or TODO that couldn't be indented (an empty first item, for one) moved the focus out of the text, to the next control on the page such as a TODO's checkbox. It now does nothing
- After a wrong passphrase (a masked column, for one), selecting the field's text with the mouse and letting go outside the dialog closed it. The field is now also cleared for the next try
- A deleted block could come back a few seconds later, multiplied (#41): an editor that had missed someone else's change (seen in tabs left open a long time) wrote its whole, older content back on its next edit, adding the deleted blocks again as new ones, once per such tab. An editor now checks for that before writing, and instead of writing, redraws itself from the shared document (the edit that set it off is lost); it also checks when its tab comes back into view
- In a chat, someone whose name has an "@" in it (such as "山田@営業部") could not be mentioned: the "@" list closed at the second "@". An email address in a message (ann@example.com) could also turn into a mention of someone whose name followed the "@"
- Confirming a dialog with Enter in its text field (the code typed back to delete a knowledge root or unlock a page, a passphrase) also pressed the button that had opened it, so the same dialog came straight back (the first one had already done its work) until cancelled
- A page showed its parent's columns (such as the date a calendar block made) under its title even when the parent no longer had a child page table, board or calendar (or had only the plain child page list). They now show only while the parent has one of those blocks; the columns and their values are kept
- The change log in the admin console showed site admins the titles of pages they can't open (pages moved, locked, their permissions changed, published, masked in the history, or chosen as the landing page). Such titles are now hidden ("閲覧できないページ") from those who can't open the page; an entry recorded before this one, naming such a page, is shown only as hidden. Knowledge roots' names still show
- A PDF block's full screen took only the window's width, staying where the block was, when the block was selected (as clicking it does): the editor's style for a selected block won over it
- In an HTML code block, CSS in a `<style>` element and JavaScript in a `<script>` element weren't highlighted, and everything after them was colored as invalid. Every language's grammar is now used as written (Shiki's precompiled grammars lose the `\G` anchor these rules rely on)
- Dragging a block by its ⋮⋮ handle with Ctrl (Option on a Mac) held copied it when dropped onto another block, but moved it when dropped in the margins or below the last block. It's copied there too now
- In a chat's message box, typing right after picking someone from the "@" list could put the first letter at the end of the message, after what was typed next
- Attachments (images, videos, files, PDFs) in a block copied from another page could only be opened by those who could open the page they were uploaded on: everyone else got 404 for them (a block copied from one's own root showed its file to oneself only). When someone who can edit the page, and can open the file's page, has the page open, the file is now copied to the page as its own and the block points to the copy, for everyone. Blocks pasted before this are fixed the same way, the next time such a person opens the page. Markdown written through the API gets the same, and the absolute attachment URLs the API's Markdown export writes are taken back as this site's attachments (before, a page written back with them lost track of its files, which were deleted 30 days later)

### Upgrade notes

- A database migration adds `ChatMessage.attachmentIds` (applied on start)
- Editors open before the update must be reloaded (the child page list and board blocks have a new setting): until then they show "reload" instead of the page
- A database migration adds the page kind `SHORTCUT` and `Page.shortcutTargetId` (applied on start)
- Database migrations add `User.emailUnconfirmed` and empty the search index, which is rebuilt in the background on start: until it's done, search finds fewer pages than usual. The semantic search index is rebuilt too
- A database migration adds `KnowledgeRoot.deletedAt` and `deletedById` (applied on start)
- A database migration adds `FileObject.copiedFromId` (applied on start)

## [0.3.0] - 2026-11-11

### Added

- A child page calendar block ("子ページカレンダー" in the slash menu): the page's child pages on a month's calendar, each on the day in a date column (or when it was created or last changed). Drag a card to another day to change its date, or onto "no date" to clear it; "+" on a day adds a child page dated that day; pages without a date wait in a tray below, with a date field. A page with no date column yet offers to make one ("日付"). Each viewer moves between months and filters for themselves (the filter kept on their account, as for the table and board). Markdown and PDF export write it as links to the child pages

- A summary row for the extended table ("集計行" on the table's bar): under each column, its sum, average, count of numbers or of filled cells, minimum, maximum, or, with a condition written as in a spreadsheet ("完了", ">=10", "<>保留", "*" wildcards), how many cells meet it (COUNTIF) or the sum of the rows that do, tested on this column or another (SUMIF). Editors click a column's summary to choose; it follows the cells as they change. Numbers may have separators, currency signs or "%" and be in full-width digits. Markdown and PDF export add it as a last row
- A PDF's text can be expanded into a page or replace the page (title included), as for Markdown files: the choices offered for a PDF now include "ページに展開" and "このページを置き換える". The text is read in the browser (nothing is uploaded for it, so it also works with adding files turned off), larger text becomes headings and lines starting with a bullet or a number list items; images, tables and columns aren't kept. PDFs without text (scanned images) and password-protected ones are refused with a message
- API for chats and whiteboards: `GET /api/v1/pages/<id>/chats` lists a page's chats, `GET`/`POST …/chats/<chat id>/messages` reads and posts messages (as in the chat block: Markdown, mentions as `<@user id>`, replies; the same access, lock and rate limits; those mentioned are notified), `GET`/`POST /api/v1/pages/<id>/whiteboard` reads the board's items and adds, changes and removes them in one request, live on open boards. `POST /api/v1/pages` takes `"kind": "WHITEBOARD"`. See the README's API section
- Filters for the child page board, as for the child page table: by title, any column, who made or changed a page and when. Each viewer's own, kept on their account

- Quoting part of a chat message: select text in a message and a "Quote" button appears above it; it starts a reply with the selected text as a quote in the message box
- In code, a new line keeps the indentation of the line it's made from: Enter in a code block, and Shift+Enter inside ``` fences in a chat message. In a code block, Enter on an indented empty last line drops the indentation, so a third Enter still leaves the block
- Full screen for PDF blocks (the button by the page numbers): the PDF fills the window on the page being read; ← → turn pages and Esc leaves
- Adding files can be turned off for the whole site (admin console → "Files" → "ファイルの追加", site admins; recorded in the audit log). Off, nothing can be uploaded (attachments, images, video, PDFs, whiteboard images, the images in Word files); files already attached still open, and Markdown and text files can still be expanded into a page

### Changed

- Links to this site (pages, search, …) open in the same tab, in the text, chat messages, link previews and read-only pages; links to other sites still open a new tab
- Backspace at the start of an indented block takes it back out one level and keeps its type, undoing Tab; list items, headings and TODOs used to turn into paragraphs first
- A code block's preview is set apart from the code: a light card with a border and a "Preview" badge
- The chat's formatting buttons sit on a darker bar and use the same line icons as the whiteboard (as do the chat's title, lock and poll marks)
- The whiteboard's org chart template: members are stacked under each team and joined from the team's bottom into their left side, with the head's and teams' connectors joined at one point

### Fixed

- Videos (and audio) attached to pages didn't play in Safari and on iPhone and iPad, and couldn't be seeked: attachments now answer range requests (206). `.mov` files and media whose type the browser didn't give are served as playable media

### Upgrade notes

- Pages opened before the update must be reloaded before they can be edited again (the editor's version changed for the extended table's summary row and the child page calendar)
- A database migration adds the setting for adding files (`InstanceConfig.uploadsEnabled`, on); it's applied at startup

## [0.2.2] - 2026-11-08

### Added

- A table of contents block ("目次" in the slash menu): the page's headings (H2–H6), indented by level, each scrolling to its heading. It follows the headings as they're typed. Markdown and PDF export write it as a list of the headings
- The order of the knowledge roots shown to people who aren't logged in can be set in the admin console ("Overview" → "公開しているナレッジルートの並び順", site admins; recorded in the audit log). Roots not placed there, such as one made public later, come first, newest first. Signed-in users keep their own order
- Formatting in chat messages, a part of Markdown: **bold**, *italic*, ~~strikethrough~~, `code`, [links](https://…), bulleted and numbered lists, quotes and code blocks (no headings or tables). Buttons above the message box and Ctrl/⌘+B, I, E format the selection. Messages are kept as typed; search, notifications and reply quotes use the words without the marks

### Changed

- The sidebar lists knowledge roots newest first by default, and roots not yet placed by dragging (a new one) come above the ones placed

### Upgrade notes

- Pages opened before the update must be reloaded before they can be edited again (the editor's version changed for the table of contents block)
- A database migration adds the public knowledge roots' order (`InstanceConfig.publicRootOrder`); it's applied at startup

## [0.2.1] - 2026-11-08

### Added

- Mentioning everyone in a chat: "@" offers "everyone" ("全員") first. Everyone who can open the page is notified of the mention (as for a mention by name, by their own notification settings). Anyone who can post may use it, once every 5 minutes in a chat; sooner is refused, the message kept in the box. Search finds it as "@everyone" in the site's default language
- README: rebuilding the Docker image (`build --pull --no-cache`) for Node.js security updates
- `pnpm release` takes `--trailer "<Key: value>"` lines for the release commit

## [0.2.0] - 2026-11-08

### Added

- Whiteboard pages: a new kind of page (the + next to a page in the sidebar now opens a menu: a block page or a whiteboard) with a canvas of sticky notes, rectangles, ellipses, diamonds, text, lines and connectors, edited together in real time with everyone's pointers shown. Rectangles and ellipses are drawn by dragging (with Shift for a square or a circle), and an item can be changed into another kind (sticky note, rectangle, ellipse, diamond, text). An item's text can be moved by its handle (outside the item too), and text longer than the item runs out below it instead of being cut off. Connectors meet a diamond at its corners only, and an ellipse at eight points 45° apart (at the middles of the sides around it for right-angle connectors). Text can hold bulleted and numbered lists (lines starting with "- " or "1. ", or the buttons; Enter goes on with the list). Connectors are drawn from the dots that show on the sides of a box under the pointer (or with the connector tool), their ends can be dragged onto other boxes, they run straight or turn at right angles (rounded corners, as few turns as it takes, in and out of the sides their ends are dropped by), and they take text halfway along and by each end (double-click where it should go), and they have an arrowhead at the end, at the start, at both ends or at neither (lines too; lines are drawn by dragging, with Shift at 45° steps, and a double-click makes one level or upright). Where connectors cross, the one on top hops over the other. The zoom buttons stop at fixed steps (100% among them), and clicking the zoom shown goes back to 100%. Pan (drag with the right button, scroll) and zoom (Ctrl/⌘ + scroll, pinch), select several items (drag a frame, Shift+click), colors, bring to front / send to back, duplicate (Ctrl/⌘+D, or end a drag with Alt held: a "+" marks what will be copied, and a dashed outline where it started), undo (Ctrl/⌘+Z), keyboard shortcuts for the tools, and a full screen view over the whole window, sidebar included (the button by the zoom, or Esc with nothing selected to leave). Permissions, moving, the trash, locks, history (restore and masking), public pages and search work as for documents
- An auditors group (built in, "監査"; it can't be deleted): its members, added by a site admin on the group's page, can view every page except those in personal knowledge roots, whatever the pages' permissions say, and can sign in to the admin console (with an authenticator app, like admins) to see every section of it without being able to change anything. The group can't be granted on pages or joined by invitation. A site admin can also let them view everyone's personal knowledge root (admin console, "Overview" → "監査"; off by default): read-only, opened from the users list, every page they open there recorded in the audit log, and each person's own root page saying that auditors may view it
- The proxy in the admin console is now for all of the server's connections to the outside, not just link previews: desktop notifications, single sign-on, mail (through an HTTP CONNECT tunnel) and file storage set in the admin console go through it too. It has its own section ("外部への接続（プロキシ）") and a list of hosts reached without it (host names, domains, addresses and ranges); this server itself and the bundled file storage are always reached directly
- Chat blocks have a title (set by anyone who can edit the page; empty shows "Chat", and search finds the page by it), and can be folded to the title alone with the ▾ next to it. Folding is each viewer's own and kept in their browser, as for toggles. Screens opened before this update are asked to reload
- Reactions to chat messages: someone who can edit the page can react to another person's message with one of eight emoji (the ☺+ under the message; a click on a reaction of one's own takes it away). Each reaction shows how many, with who on hover (no names on public pages). Not on one's own messages; a locked chat takes none, and taking a message back removes its reactions
- Polls in chat blocks ("投票" by the message box): a question with 2–10 choices, one or several per person as its author chooses. Votes are named (who chose what shows on hover; only counts on public pages) and can be changed until the poll's author closes it, which can't be undone. The question and choices can't be changed once posted. A locked chat keeps its votes but takes no more; taking a poll back deletes it with its votes. Search finds the page by the question and the choices
- Whiteboards can be shown in documents: the "Whiteboard" block (slash menu) shows a whiteboard page read-only, to be panned, zoomed and opened. Each viewer sees it with their own access: someone who can't open the whiteboard sees only that it can't be shown, not its title. Others' changes to the board (and its title) show as they're made for those signed in
- Images on whiteboards: drop (or paste) them onto the board. They're attachments of the page (PNG, JPEG, GIF, WebP and AVIF), keep their shape when resized (Shift: freely) and can be connected like the other items
- Whiteboard items can link to a page (chosen from the pages you can see; opened with the viewer's own access) from the 🔗 at their corner
- Whiteboard boxes snap to the edges and centers of the others while dragged or resized, with guides showing where (hold Ctrl/⌘ not to snap), or, with "Grid" on, to the board's dots. Several selected boxes can be aligned (left, center, right, top, middle, bottom) or spread out evenly
- Whiteboard templates: KPT retrospective, brainstorm, org chart and 2 × 2 matrix, put in the middle of the screen (one undo takes a template back)
- Whiteboards can be exported as an image (PNG) or SVG from the page menu, in the colors on screen, images included
- A whiteboard says so when a connector is drawn (or an end moved) between two objects another connector already joins
- A connector drawn from a whiteboard object and dropped on the empty board makes a new object of the same kind, size and color there, connected to it
- Whiteboard connectors and lines can be drawn thick, dashed or double, as well as normal (also in the PNG and SVG export), with arrowheads of one size whatever the line
- Several whiteboard objects are lined up with the one selected first, marked with a red dashed outline; clicking another of the selected makes it the one instead (the selection stays)
- Connector ends meeting a whiteboard object at the same point are spread a little apart along its side, so each can be told apart; an object can keep them together instead (its selection bar)
- The public API's page details have a `kind` (`DOCUMENT` or `WHITEBOARD`); replacing a whiteboard's content with Markdown is refused (`not_document`, 409)

### Changed

- The whiteboard's buttons share one set of icons, drawn for it (the buttons that had words too, their names shown on hover), and Ctrl/⌘ + the mouse wheel zooms in smaller steps (a trackpad's pinch as before)
- The people offered as a TODO's assignee or to mention (`@`) are those who can open the page and have a name. People without a name aren't offered any more (their email address was shown instead, to everyone who could open the page)
- A chat message is changed in the message box below the chat (marked "Editing message", Esc or × to stop), not in its bubble. What was being written is put aside meanwhile and comes back after; starting a reply stops the change, and the other way round
- The tables on a page's sharing screen center their cells vertically, so the names, counts and buttons of a row line up

### Fixed

- Chat messages sent before 0.1.4 are now found by search after the server starts, without the page being edited first
- Part of a chat message can be selected and copied (Ctrl/⌘+C). Before, the editor took the selection back as soon as it was made, and copying copied the whole block instead
- On a child page board split into sub-groups by a person column, a long name in a card's picker no longer widens the card's contents: the title stays inside the card instead of spilling into the next lane

### Security

- Someone who loses access (their account disabled, taken out of a group, the group deleted, groups synced from single sign-on, their password reset, their passkeys removed) also loses the editors they have open. Before, an editor already open kept receiving and sending changes until it disconnected
- A mention written by hand into a chat message (`<@id>`) names only someone who can open the page; before, it showed anyone's name (or email address)
- Session cookies are `Secure` when the public URL is https, even if the reverse proxy doesn't send `X-Forwarded-Proto`

### Upgrade notes

- If the public URL (admin console, "Overview") is https, signing in over plain http no longer works (the browser drops the `Secure` cookies)
- A proxy set for link previews is now used for all the connections the proxy now covers (see Added). If the mail server or a file storage set in the admin console is inside your network and the proxy can't reach it, add it to "プロキシを通さない宛先" (admin console, "Overview") right after updating, or mail and attachments will fail
- Pages and whiteboards opened before the update must be reloaded before they can be edited again (the editor's version changed for the whiteboard's new items and fields); edits not yet saved in them are lost

## [0.1.4] - 2026-11-06

### Added

- Search finds chat messages: by their words, and by meaning. Only the chats still in the page count, messages taken back don't, and mentions are found by the name
- Semantic search (by meaning) covers the text of attachments, not only their names

### Changed

- Ticking a TODO also ticks the TODOs nested under it (at any depth). Unticking it leaves them as they are; ones already done keep who completed them, and ones locked against editing are left out

### Fixed

- The Docker image didn't build since 0.1.2 (`pnpm install` couldn't find the patch for `@blocknote/core`)

### Upgrade notes

- The semantic search index is rebuilt from scratch on the first start (every page, its chats and its attachments are embedded again, in the background). Until it has caught up, search by meaning finds fewer pages; search by words works as before

## [0.1.3] - 2026-11-06

### Added

- The site can be installed as an app (the browser's "Install", or "Add to home screen" on a phone): an app icon, the site's name, and its background color for the window's bars. Pages aren't kept for offline use, so nothing decrypted stays on the device

### Fixed

- On an iPhone or iPad, a page in the left pane opened only on the second tap (the first one showed the row's "+" button). On touch screens that button is now always shown

### Security

- Mermaid 12.3.0, with KaTeX 0.18 (a prototype pollution that could get past KaTeX's trust setting). `pnpm audit --prod` finds nothing

## [0.1.2] - 2026-11-05

### Added

- Chat blocks: replies (the message replied to is quoted above, and a click on the quote shows it), mentions ("@" offers the people who can open the page; they're notified of the mention), links for the URLs in messages, and the messages' text can be selected and copied
- Chat blocks can be locked by anyone who can edit the page: no new messages, and messages can't be changed or taken back, until it's unlocked
- Code blocks: "Format" at the top right, with the indent to use (2 or 4 spaces, or a tab; remembered in the browser). JavaScript, TypeScript, JSON, CSS, HTML, Vue, Markdown, YAML and GraphQL are formatted with Prettier, SQL with sql-formatter; other languages have their indentation changed to the one chosen
- Child page tables: a "Masked text" column type. Its values are encrypted in the browser with the column's passphrase (chosen with the first value), so the server only ever has the encrypted form; "Show" in the column's header asks for the passphrase
- Child page boards: sub-groups, a board per value of a second column (a select or a user column), one under another; a card moves to another sub-group with its own picker
- The ⋮⋮ menu: "Copy" (to the clipboard: pasted into a page, the blocks come back as they were) and "Duplicate"
- Code blocks: a preview of HTML (with its CSS and JavaScript), Markdown, Mermaid and LaTeX code, below the code or in its place (chosen by an editor, shown to everyone). HTML and Markdown are shown in a sandboxed frame that can't reach the page, the site or the network
- Extended tables: a table whose cells hold any blocks (paragraphs, lists, images, code…), with a header row and row titles. Rows and columns are added and deleted from the bar above the table or a cell's menu, and columns are made wider by dragging their edge. Exported as a table of the cells' text
- Block locks, from the ⋮⋮ menu: "Can't be deleted" (the block can still be edited and moved) or "Content can't be changed" (nor deleted; the blocks nested in it included). Anyone who can edit the page can lock and unlock (loosening asks first); a label beside the block shows the lock. Like page locks, they prevent mistakes and aren't access control. Through the API, a page with locked blocks can't have its body replaced (`blocks_locked`, 423)
- Search engines (once allowed in the admin console): /robots.txt points to /sitemap.xml, which lists the public pages; a public page has a description (the start of its text), its canonical URL, Open Graph and Twitter card tags, and structured data (an article)

### Changed

- Code blocks list their languages A to Z (plain text first)
- Every screen's title, and the app's name when added to the home screen, end with the site's name (the one at the top left) instead of "KNOWLECTIVE"
- A screen opened before the app was updated can no longer edit pages: it's asked to reload instead (an editor that doesn't know a new kind of block would remove it from the page for everyone, and one that doesn't know block locks would ignore them)

### Fixed

- Enter in the title of a toggle (or a toggle heading) with blocks inside moved those blocks out, into a new toggle below. They now stay: an open toggle continues with a new first block inside, a closed one with a new toggle below
- Deleting the block of one of three columns, while another column was empty, turned the layout into a single column. It now keeps two

### Upgrade notes

- Two database migrations (chat replies and locks, the masked column type), applied on start as usual
- Screens left open over the update can't connect to the pages any more and ask to be reloaded (their edits not yet saved are lost on reload). This also applies to screens of the previous version, which only say the page couldn't be opened

## [0.1.1] - 2026-11-05

### Added

- Attachments are deleted, stored file included, 30 days after no page shows them any more (their block was removed). Undoing, pasting the block back or restoring the page from the trash within that time keeps them; old versions don't, so restoring one after that shows the file as missing
- Files dropped outside the blocks (onto the title, the margins or below the last block) go at the end of the page, with the same choices as a paste: expand or attach a Markdown or text file, attach anything else
- Chat blocks: a thread of messages with a box to write in below it. Your own messages are on the right, everyone else's on the left with their name. You can change your own messages (shown as edited, with when) or take them back (the text is removed and "Unsent" stays in its place); nobody can change someone else's. Posting needs edit permission; people who can view the page read along
- Masked text: text locked with a passphrase, encrypted in the browser, so the page (and the server, the history and search) holds only the encrypted form. A forgotten passphrase can't be recovered
- Two- and three-column layouts, each column holding its own blocks (also by dropping a block at another's side). On a phone-width screen the columns are shown one under another
- Child page tables: a "Text (several lines)" column type, showing at least its first 200 characters whole
- Child page tables: filters (words in text, ticked options or people, a date range; every condition must match). Filters and sorting by a column are each person's own, saved to their account so they follow them to other devices; an editor can make their sort the table's sort for everyone, and "Back to the table's view" drops their own
- File paths in a page's text (`C:\…`, `\\server\share\…`, `file://…`) are marked, and a click copies them: a browser can't open files or folders on your computer. A path runs to the end of its line, spaces included (`\\server\共有 フォルダ\…`); one in quotes or 「」 ends at the closing quote
- Code blocks: syntax highlighting by language (Perl included), picked on the grey label at the block's top left or with ```` ```python ````; no spellcheck; Ctrl/Cmd+A selects the block's code (press again for the whole page)
- TODO blocks in place of the check list (in the slash menu, the block type menus, `[ ] ` and pasted Markdown check lists): an assignee from the people who can open the page, a due date (marked once it's past), and who ticked it and when. Check lists already in pages stay, and can be turned into TODOs from the ⋮⋮ menu
- A page in a child page table shows its values in the table's columns under its title, and they can be changed there (by those who can edit the page)
- Inherited access can be narrowed on a child page's "Permissions": Edit to View or No access, View to No access, for that page and the pages below. Never made stronger; groups managing the pages above can't be changed. "Inherit again" undoes it. Open editors reconnect when access changes

- Notifications: new messages in chats you're in (you posted in it, follow its page or are mentioned there), TODOs given to you or past their date, changes to pages you follow (once until you open the page again), and mentions. A bell in the sidebar with the unread count, a list under it, and settings on the account screen to choose which ones, or turn them all off
- Desktop notifications, also when the site isn't open: turn them on per browser on the account screen. Each person chooses whether they show who, which page and an excerpt, or only the kind of event. On iPhone and iPad they need the site added to the home screen
- Following a page (the "Follow" button at the top of a page)
- Mentions: type "@" in a page to mention someone who can open it

### Changed

- The log out icon is now a box with an arrow pointing out of it, to the right

### Fixed

- An open, empty toggle showed its "Toggle" placeholder in the middle of the line instead of where its title goes
- On iPad (and phone browsers), the bottom of the left pane (account, trash, log out) was hidden behind the browser's toolbar; dialogs and the history list could run under it too
- After saving a setting, a drop-down list or a checkbox showed the old value until the page was reloaded (the admin console, the account's language, a page's permissions)

### Development

- Continuous integration on GitHub Actions (`.github/workflows/ci.yml`): types, lint, access checks, unit tests, `pnpm audit`, gitleaks, the Docker image with trivy, and the end-to-end tests on a fresh database, on every push to `staging`, pull requests to `master`, and weekly
- `KNOWLECTIVE_E2E_SETUP=1 pnpm e2e:seed` sets up a fresh database before making the test accounts

### Upgrade notes

- Desktop notifications are sent from the server to the browsers' push services (fcm.googleapis.com, updates.push.services.mozilla.com, *.push.apple.com, *.notify.windows.com) over HTTPS. If the server can't reach them, turn desktop notifications off in the admin console's overview; the notifications in the app work either way
- The database gets a new access level (`NONE`), a table of the attachments each page shows, a column type for child page tables, a table for chat messages (with when each was edited or taken back), and one for each person's filters and sort of child page tables; the migrations run at startup. Notifications add tables of their own, a per-person setting and a site setting. Existing pages' attachments are worked out at startup; until every page has been, nothing is deleted

### Security

- After logging in, a `next` path containing a tab or line break is no longer followed: browsers drop those characters, so `/<tab>/evil.example` would have led to another site (an open redirect)
- Uploaded logos: namespaced elements (`<svg:script>`), `handler` / `listener` / `feImage`, and event attributes right after a quote, slash or colon are refused too
- PDF blocks only load the app's own attachments (`/api/files/<id>`): the URL comes from the shared document, and anything else would make every viewer's browser fetch an address of an editor's choosing
- Unit tests for the checks on untrusted input (`pnpm test:unit`: link-preview addresses, logos, URLs from the document, attachment names, the post-login path), and an end-to-end check that page bodies, attachment text and email addresses never reach the database in plain text
- Collaborative editing: the name and color on a person's cursor are set by the server from who is logged in (a browser could show itself as someone else), and a connection can't send cursor states for anyone else's editor
- Searching for members to add to a group: at most 120 searches a minute per admin
- New tests: an access matrix (every screen and route of a page, as each kind of account; the share screen's Server Actions posted directly by people who mustn't use them) and the collaboration server (forged, expired, other-page and not-logged-in tokens; edits from a read-only connection; cursors claiming to be someone else)
- Next.js 16.3.1 → 16.4.3 (fixes several unauthenticated remote code execution advisories, among them one in the image optimization endpoint), nodemailer 10.2.1, Prisma 7.10.1, and patched indirect dependencies (Tiptap, ProseMirror, DOMPurify, sharp and others). `pnpm audit --prod` is down to one low-severity advisory (KaTeX through Mermaid, not fixable within Mermaid's range yet)
- Security headers on every response: framing by the site itself only, no MIME sniffing, `base-uri` / `object-src` restricted, Referer limited to the origin for other sites, camera / microphone / location / payment APIs off. The admin console keeps its stricter ones
- Reading attachments' text (Word, Excel, PowerPoint) stops at 64 MB unpacked, so a "zip bomb" can't exhaust the server's memory
- `pnpm check:auth`: fails when a Server Action or Route Handler doesn't check access, or app code bypasses the network policy. `pnpm security:scan`: that, `pnpm audit`, gitleaks, and (optionally) trivy on the image


### Changed

- Links in a page's text are bold and underlined, with a link icon after them, so they stand out from the text
- Child page tables: saving a select column's options says "Saved" (and "Not saved yet" while there are changes)
- Adding members to a group in the admin console: suggestions while typing, by display name or email address; several people can be picked (shown as badges) and added at once

## [0.1.0] - 2026-10-28

### Added

- The first version: a self-hostable document and knowledge sharing tool with a block editor and real-time collaborative editing.
  - Knowledge roots and page trees, personal "My pages", group permissions (view / edit / manage), publishing pages to the internet, page locks, history with restore and masking, trash
  - Editor: Markdown, Word and text import, attachments, PDF viewer, Mermaid diagrams, link previews, video embeds, child page lists, tables and boards; Markdown and PDF export
  - Full-text search (pages and attachment contents, with an encrypted index) and search by meaning (on the server)
  - Login with passwords, passkeys and single sign-on (OpenID Connect); invitations and self-registration; password reset
  - Admin console with roles, groups, audit log, IP and network restrictions, email, file storage, theme, site name and logo, and version information
  - Public API with personal API keys (pages as Markdown)
  - Encryption of page content, history, attachments, search index, email addresses and the audit log; the bundled PostgreSQL is encrypted as a whole (pg_tde)
  - Docker Compose / Podman installation (`install.sh`)
