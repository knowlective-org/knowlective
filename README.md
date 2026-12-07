# knowlective

English | [日本語](README.ja.md)

A self-hostable, open-source tool for sharing documents and knowledge, with a block editor and real-time collaborative editing. It is not a fork of an existing tool: the application is written from scratch, on top of open-source libraries such as BlockNote (editor), Yjs and Hocuspocus (collaborative editing).

## About the name

knowlective combines knowledge and collective: a place where a team's knowledge gathers and grows together.

## Structure

- `apps/web` — Next.js. The screens, Server Actions and collaborative editing (Hocuspocus) run together in one process on one port, through a custom server (`apps/web/server/`)
- `packages/shared` — Shared package with the Prisma schema and types

The editor is [BlockNote](https://www.blocknotejs.org/) (based on Tiptap/ProseMirror), collaborative editing uses [Yjs](https://github.com/yjs/yjs) + [Hocuspocus](https://tiptap.dev/docs/hocuspocus), the database is PostgreSQL, and Redis pub/sub is used for horizontal scaling.

## Setup

These steps set up a development environment. To install on a production server, use `install.sh` from "[Running in production](#running-in-production)" instead (it needs only Docker or Podman, not Node.js or pnpm).

### 1. Install the prerequisites

- [Node.js](https://nodejs.org/) 20 or later (24 recommended, the same as the production image)
- [Docker](https://docs.docker.com/get-docker/) (including Docker Compose v2)
- git
- pnpm (after Node.js, with one of these)

```bash
npm install -g pnpm        # or: corepack enable pnpm
pnpm --version             # must be 11 or later
```

### 2. Get the code and start

```bash
git clone https://github.com/knowlective-org/knowlective.git
cd knowlective
cp .env.example .env
pnpm gen:server-key        # Put the output in KNOWLECTIVE_SERVER_KEY in .env
pnpm gen:storage-key       # Run twice; put the outputs in SEAWEEDFS_ACCESS_KEY / SEAWEEDFS_SECRET_KEY in .env (letters and digits only)
docker compose up -d       # Postgres + Postgres for semantic search (pgvector) + Redis + SeaweedFS (file storage)
pnpm install
pnpm db:generate           # Generate the Prisma client
pnpm db:migrate            # Prisma migrations in packages/shared
pnpm db:seed               # Create a demo knowledge root and page ("demo")
pnpm dev                   # Open http://localhost:3000 for the first-time setup (below)
```

> The development PostgreSQL is encrypted with pg_tde too (the same setup as the bundled production database). If you have an older development database (PostgreSQL 16, volume `knowlective_postgres_data`), move it with `bash docker/postgres/move-to-tde.sh`.
>
> The app reads the `.env` at the repository root. Values in `apps/web/.env.local` and the like take precedence.
> Restart the development server after changing the root `.env`.

## First-time setup and encryption

The first visit goes to `/setup`, where you set the master password, the site's public URL and the default language. The public URL is used in emails and invitation links, and can be changed later under "Site settings" in the admin console.
A key for encrypting page content (the data key) is generated at the same time.

- The data key is never stored in plain text. It is stored in the database encrypted in two ways (envelope encryption):
  - with a key derived from the master password (scrypt) … for recovery and key rotation
  - with the server key `KNOWLECTIVE_SERVER_KEY` … so the key can be unlocked automatically at startup
- Page content (the Yjs state) is stored encrypted with AES-256-GCM. A leaked database or backup alone doesn't reveal it.
- Email addresses and the audit log (who changed what) are stored encrypted too. To look up an address (login, invitations, etc.), the app compares hashes made with a key derived from the data key, not the address itself.
- The bundled PostgreSQL also encrypts the whole database (pg_tde in Percona Server for PostgreSQL: tables, indexes and WAL). Data the app doesn't encrypt itself (page titles, file names, group names, etc.) can't be read from a copy of the disk or volume either. The keys are in a separate volume (`postgres_tde_keys`): **back it up separately from the data** (without it the database can't be read). Anyone who can connect to the database still sees plain text, so this doesn't replace the app's encryption. With a PostgreSQL of your own, this encryption is up to your environment.
- If `KNOWLECTIVE_SERVER_KEY` is lost or leaked, or you want to replace it, issue a new server key with the master password:

  ```bash
  pnpm rotate-server-key
  ```

> **If both `KNOWLECTIVE_SERVER_KEY` and the master password are lost, page data can't be recovered.**
> Keep both somewhere safe.

## Knowledge roots and pages

Pages are organized in trees, one per "knowledge root". On screen, a knowledge root appears as its root page (the knowledge root's name is the root page's title).

```
Knowledge root (root page page1)
 └ page1-1
     └ page1-1-1
```

Root pages can't be deleted.

### Screens

Opening `/` reopens the page you opened last (the first time, or if you no longer have access to it, the root page of the first knowledge root you can see). The left sidebar lists every knowledge root you can see (only the open page's tree is expanded), followed by "Shared with you", "+ New knowledge root", a link to the admin console (content managers and site admins only), and log out.

### Page permissions

Permissions to view and edit pages are always given to groups (never to individuals, so they aren't forgotten when people come and go). Site roles don't matter: even a site admin can't see pages without a permission.

- Giving a page "group × view / edit / manage" carries down to its child pages
- For the same group, the first permission found walking up from the page to its parents applies ("edit" on the root and "view" on a page in between makes everything below that page view-only)
- On a child page's "Permissions", under "Permissions from the pages above", inherited access can be narrowed: "Edit" to "View" or "No access", "View" to "No access" (for that page and the pages below). It can't be made stronger, and groups that manage the pages above can't be changed. "Inherit again" undoes it. Groups with inherited access aren't offered under "Give a group permission". Changes are recorded in the audit log, and open editors reconnect with the new access
- Someone in several groups gets the strongest permission
- "Manage" allows changing the permissions of that tree
- When someone can see a child page but not its parent, the page appears under "Shared with you" on the home screen (the hidden parent's title and the knowledge root's name aren't shown)
- The built-in "All users" group contains every enabled user automatically (including people who register later). To show a page to every registered user, give this group "view" in "Permissions". Its members can't be edited and it can't be deleted
- People with "manage" can add, change and remove a page's group permissions from "Permissions" in the "⋯" menu at the top right of the page. A root page needs at least one group with "manage"

### Publishing pages (viewing without logging in)

A wider audience than "All users": pages can be shown to people who aren't logged in.

- **Only available when a site admin allows it under "Public pages" in the admin console's overview** (not allowed by default). Withdrawing the permission makes published pages need a login again at once (the publish settings stay, and come back if it's allowed again)
- Once allowed, people with "manage" can publish a page from "Publish to the internet" in its permissions. The page and every page under it (including ones created later) are published. Pages below can't be unpublished on their own
- A published page can be viewed (not edited) by anyone who knows the URL. Visitors aren't connected to collaborative editing: they get the page as it is when they open it (edits show when they reload or come back to the tab), and no cursors or names go either way. The left pane lists only published pages, with a "Log in" link. Images, attachments, and child page lists, tables and boards can be seen, but people's names (assignees, etc.) aren't shown. Search, history and the page menu aren't available
- Opening a page that isn't published shows the login screen as before (without revealing whether the page exists)
- Personal knowledge roots ("My pages") can't be published. Publishing, unpublishing and changing the permission are recorded in the audit log
- **Top page**: choosing a page under "Top page" in the admin console's overview shows it to anyone who opens the top of the site (`/`) with nowhere else to go (one setting, whether or not they're logged in).
  - Logged in: the page they opened last, if any. Otherwise (e.g. right after signing up), the top page. If they can't see it, the first page they can see
  - Not logged in: the top page every time (usable as a landing page), but only while the page is published. If it isn't (never published, unpublished, in the trash, or publishing no longer allowed), the login screen
  - The choices are the pages the admin making the setting can see, and the published pages (titles of pages the admin can't see aren't shown, not even to admins). "None" keeps the previous behavior
- **Search engines**: while "Keep out of search engines" in the same section is on (the default), every response of the site (pages and attachments) carries `X-Robots-Tag: noindex, nofollow`, telling search engines not to list them. Turned off, published pages may appear in search results. robots.txt isn't used to stop crawling (stopping it would keep the noindex instruction from reaching search engines, and URLs linked from other sites could be listed without content). Whether search engines follow the instruction is up to them, so don't publish pages you don't want seen

### Page menu

"Share" at the top right of a page copies its URL (using the site's public URL). The "⋯" next to it shows the creator, creation time, last editor, last update time and owners (groups with "manage" on the page, including ones inherited from pages above), and opens the page menu (history, lock, permissions, export, move, delete).

### Moving and reordering pages

Drag pages in the page list on the left to change their order or place.

- Dropping on the top or bottom edge of a row puts the page before or after it; dropping in the middle makes it that page's last child. Hovering over a collapsed page for a moment expands it. Pages can also move to another knowledge root
- "⋯" → "Move" on a page lets you choose the destination from a list of the pages you can see (the page goes last among the chosen page's children)
- Reordering within the same parent needs edit permission on the parent
- Moving to another parent needs edit permission on the page and every page under it, and on the destination. Knowledge root pages can't be moved. A page can't be moved into itself or a page under it
- A moved page takes its permissions from the destination (permissions given directly to the page stay). If who can see it changes, the change per group is shown for confirmation before moving. Moves to another parent are recorded in the audit log
- Editors open on a moved page reconnect and have their access checked again (people who lost access can no longer open it)
- The order is reflected in child page lists and tables. New pages go last. Reordering and moving don't change a page's update time

### Full-text search

The search box at the top of the sidebar (or `/search`) searches the titles, text and attachments (names and contents) of the pages you can see.

- Attachments' contents are read for text files, PDF, Word, Excel and PowerPoint (images and the like by name only). They're read in the background after uploading; files from before are read gradually too. The text is stored encrypted with the data key
- Only the files a page shows now are searched: removing a file's block takes its name and contents out of search

- Partial matches. Full-width/half-width and upper/lower case are ignored. Separating words with spaces finds pages containing all of them
- Results with a title match come first, then the most recently updated (top 50). The matching parts of the text are highlighted
- Pages you can't see and pages in the trash never appear
- The index is encrypted: the text is cut into 1–2 character fragments, and only their values (hashes) under a search key derived from the data key are stored. A leaked database doesn't reveal the text (at most, which pages share a sequence of characters could be guessed). Results are shown only after decrypting the candidate pages to confirm them
- The index is updated on every save. At startup, pages with an outdated index are re-indexed

#### Search by meaning

Pages close in meaning can be found even without the same words (e.g. "what do I do when I want a day off" finds the page on applying for paid leave). There's one search box, and the kind of search is chosen from the query.

- Sentence-like queries show pages close in meaning in addition to pages with the same words (results found by the words alone aren't marked "Close in meaning"). Short queries (up to 4 characters in Japanese and the like, or 2 words in English), queries with digits or symbols (model numbers, URLs, etc.) and queries in brackets or quotes are searched as typed. The screen says which search was used and offers the other one
- Page text is cut into passages of about 300 characters, each turned into a vector representing its meaning, and the passages closest to the query's vector are found. The model is the multilingual multilingual-e5-small (MIT license), run on this server's CPU. **Neither queries nor page text are sent outside** (the Docker image includes the model, and nothing is downloaded while running)
- The vectors are kept in a separate database (PostgreSQL + pgvector) from the content database. Vectors can't be encrypted by the app (the database computes distances), and they roughly represent page content, so they're kept apart from the content database, and this database is encrypted as a whole with pg_tde too. It holds only page IDs, passage positions and vectors, never the text. It can always be rebuilt from the content database, so it needs no backup
- Saved pages are reflected a little later (a few to a dozen or so seconds after editing settles). At startup, pages not yet reflected are processed
- To go without it, don't set up the vector database (with `VECTOR_DATABASE_URL` empty, only word search is used)

### Page history

"⋯" → "History" at the top right of a page shows its past versions.

- While a page is being edited, a version is saved every 10 minutes, and when everyone has closed the page (if there were edits). Pages that existed before the history feature get a "Start of history" version the first time they're opened
- Each version shows its time and who edited in that period. Choosing one shows its content read-only
- With edit permission, "Restore this version" puts the page's content (title and text) back to that version. The content just before is kept as a "Before a restore" version, so the restore itself can be undone. It shows on the screens of people who have the page open too
- Version content is stored encrypted with the data key. Child page table values (column values) aren't part of the history
- Old versions aren't deleted automatically yet
- **Masking confidential text**: if something that mustn't be there (a password, etc.) was written, enter the text (one per line) under "Mask confidential text" on the history screen to replace it with "●●●●" in every version of the page. Available with edit permission
  - "Search" first shows how many versions and places were found. It can't run while the current page (text or title) still contains the text (remove it from the page first)
  - Text split by formatting (e.g. bold in the middle), link URLs and block settings (table titles, etc.) are covered too
  - Versions are rebuilt and saved, so the original text doesn't remain in the stored data. Masked versions stay in the history (shown masked) but can't be restored. Versions are never deleted (for auditing)
  - The text entered isn't saved or logged. The audit log only records how many places in how many versions of which page were masked
  - Browsers that had the page open can still bring it back with Ctrl+Z until reloaded. It also remains in (encrypted) database backups, so handle that operationally if needed

### Deleting and the trash

"⋯" → "Delete" at the top right of a page moves it to the trash along with its child pages (it isn't removed completely).

- Deleting needs edit permission on the page and every page under it (a page with child pages you can't see or edit can't be deleted). Knowledge root pages can't be deleted
- Screens showing the page switch to "This page was moved to the trash"
- "Trash" at the bottom of the sidebar lists the pages you can restore (those you can edit). "Restore" puts them back where they were, child pages included
- Pages whose original parent is also in the trash (deleted separately, before the parent) are shown grayed out with "The parent page is in the trash". "Choose where to restore" puts them back under a page you can edit in the same knowledge root (by default, the nearest remaining page above). They take their permissions from the new place, so this is recorded in the audit log
- Attachments and child page table values are kept, so restored pages work as before. Deleting from the trash completely isn't available yet

### Creating knowledge roots

Content managers and site admins can create one from "+ New knowledge root". The group to get "manage" is either a new group (the creator joins it automatically) or an existing one.

### Headings

The page title is the page's only H1, so headings in the text are H2–H6 only (the slash menu has no Heading 1, and `# ` doesn't make a heading). Headings pasted from outside (HTML or Markdown) move down one level (H1→H2 … H5→H6, H6 stays H6). Copy and paste within knowlective keeps them as they are. H1s left in older pages become H2 when someone who can edit opens the page.

### Child page lists and tables

Press `/` in the editor to insert blocks for pages. Both show only the pages the viewer can see, and adding child pages, renaming them and changing values show at once on everyone's screen.

- **Child page list**: links to child pages with their last update time (1–3 levels). A title can be given at the top left
- **Child page table**: a table with a row per child page. Columns (text, date, user, select) can be added, and creation time, creator, update time and last editor can be shown
  - A title can be given at the top left of the table (saved in the page's document). "+ New page" in the bottom row creates a child page from the title you type (Enter to keep creating; needs edit permission on the parent page)
  - Column definitions belong to the parent page, so every table on the same page shares the same columns. Each table can only change the column order, which columns are shown, and sorting
  - Drag the grip (⋮⋮) at the left of a column header to change the column order (automatic columns such as the creation time too; the title is always first)
  - Adding and changing columns needs edit permission on the parent page; editing a cell needs edit permission on that child page
  - User columns offer only people who can see the page
  - Column names, options and values are stored encrypted with the data key
  - The update time and last editor change when the text, title or a cell value changes

## Attachments

Drag and drop (or paste) files into the editor to attach them. Images, video and audio are shown in place; other files can be downloaded.

- Files are stored in S3-compatible storage. By default it's the SeaweedFS bundled with Docker Compose (`localhost:8333`), and the `knowlective` bucket is created automatically the first time. External S3 (AWS, Cloudflare R2, MinIO, etc.) is set up under "Files" → "File storage" in the admin console
- External S3 is signed in to with an access key and secret (works with any S3-compatible service; the secret is stored encrypted with the data key), or with an AWS IAM role's temporary credentials (no key stored; AWS's recommendation on AWS). For a role there are three choices: the AWS SDK's default (environment variables, EKS IRSA or Pod Identity, the config files, the ECS task role, then the EC2 instance profile), the EC2 instance profile only, or the ECS task role only. Allow the role `s3:GetObject` / `s3:PutObject` / `s3:DeleteObject` on the bucket's objects and `s3:ListBucket` on the bucket. To use the EC2 instance profile from inside Docker, set the instance metadata's PUT response hop limit to 2 or more (`aws ec2 modify-instance-metadata-options --instance-id <id> --http-put-response-hop-limit 2 --http-endpoint enabled`; with the default 1, containers can't reach it)
- The app encrypts files with the data key before storing them. The storage only ever holds encrypted data
- Files are served through `/api/files/<id>`, only to people who can see the page they're attached to. Anything other than images, video and audio (HTML, SVG, PDF, etc.) is downloaded rather than shown in the browser
- View-only permission can't add files
- Markdown, text and Word files (.md / .txt / .docx) can be attached or have their content expanded into the page. A Markdown file can also "Replace this page": the page's title and body become the file's content (the title is the file's leading heading `# …`, or the file name if there isn't one). The content from before the replace stays in the page's history
- The largest file size is set under "Files" → "Upload limit" in the admin console (100 MB by default, 500 MB at most). It applies wherever files are stored (bundled or external)

### Moving file storage

Changing the storage location is infrastructure work; the app doesn't move existing files. Object keys are `<key prefix>files/<file ID>` and don't depend on the settings, so copying the bucket as a whole is enough (the contents move still encrypted).

1. Copy everything under `<prefix>files/` in the current storage to the new one (e.g. `aws s3 sync`, `rclone sync`, `mc mirror`)
2. Set the new storage under "File storage" in the admin console (with existing files, you're asked to confirm they've been moved)
3. Check with "Connection test" that existing files are found in the new storage

## Users and login

Accounts are by invitation only at first. Issue an invitation link under "Invite users" in the admin console (`/admin`) and hand it over. Self-registration can also be allowed in the settings (below).

- An invitation sets the role after registering and the groups to join (access to pages comes from groups). When someone who already has an account accepts an invitation, they're only added to the groups (their role doesn't change)
- Invitation links are valid for 7 days, work once, and are shown only when issued
- With email sending set up, check "Send an invitation email" to email the link. If sending fails the link still works, so hand over the link on screen directly
- Login is by email address and password. 10 failures within 15 minutes from the same address or for the same email address lock logging in
- A page can only be opened by members of groups with permission on it

### Display language

The screens, emails and audit log support Japanese and English.

- **Screen language**: the language chosen on the "Account" screen; otherwise the browser's; otherwise the site's default language.
- **Site default language**: chosen during first-time setup and in the admin console's overview (Japanese by default).
- **Emails**: in the recipient's language. Addresses without an account (invitations) get the site default.
- **Audit log**: written in the site's default language.

#### Adding another language

For example, to add French (`fr`):

1. **Add it to the list of languages**: add `"fr"` to `LOCALES` in `apps/web/src/i18n/locales.ts`, and its name in itself to `LOCALE_NAMES` (`fr: "Français"`). It then appears in the choices on the account screen, the admin console and first-time setup, and is picked from the browser's language (Accept-Language) too.
2. **Create the text files**: copy the folder `apps/web/src/i18n/messages/ja/` to `messages/fr/` and translate. English (`messages/en/`) is the source of truth for the keys, and each file is typed `MessageShape<typeof en>`, so missing or extra keys show up in the type check.
   - The format is ICU (`{name}`, `{count, plural, one {…} other {…}}`, `{x, select, …}`). Plural forms can be written per language.
   - `editor.slash.*Aliases` are extra words (comma-separated) so the slash menu can be searched with words in that language.
3. **Register it**: add `fr` to `MESSAGES` in `apps/web/src/i18n/messages/index.ts`.
4. **Editor text**: make `apps/web/src/i18n/blocknote.ts` return BlockNote's dictionary for that language (e.g. `fr` from `@blocknote/core/locales`). Languages BlockNote has no dictionary for stay in English.
5. **Check**: run `pnpm --filter web exec tsc --noEmit` to confirm no keys are missing or extra, then look at the screens with the browser set to that language (or with it chosen on the account screen).

No database changes are needed (`User.locale` and `InstanceConfig.defaultLocale` are language-code strings). PDF export bundles only the Inter and Noto Sans JP fonts, so a language with characters they can't show (Chinese, Korean, etc.) also needs a font added to `/api/export-assets`.

### Changing the name and email address

Under "Account" in the sidebar, people change their own name and email address (recorded in the audit log).

- The name changes right away (up to 100 characters). Accounts linked to single sign-on only when "Let accounts that log in with single sign-on change their name" is on under "Users" → "Single sign-on" in the admin console and "Update the display name at every log-in" is off (by default they can't: the name follows the identity provider)
- Accounts linked to single sign-on can change their email address at once, to any address and without confirmation (no code, no link; mail sending isn't needed), when "Let accounts that log in with single sign-on change their email address without confirmation" is on in the same settings (off by default). An address another account has can't be used. Their single sign-on log-in isn't affected (it's tied to the identity provider's account, not the address); the change is recorded in the audit log, and the old address is told when mail sending is set up
- The email address: after confirming it's them (a passkey, or else a code mailed to the current address), a link (an hour, once) goes to the new address; the change is made when it's opened and confirmed. The old address is then told
- Whether the new address belongs to another account isn't shown on the screen (so registered addresses can't be probed); that address gets a mail saying it can't be used
- Without mail sending set up, the email address can't be changed

### Password reset

- Entering an email address under "Forgot your password?" on the login screen (`/forgot-password`) emails a reset link (valid for 60 minutes, works once). Needs email sending to be set up
- The screen looks the same whether or not the account exists (so it can't be used to find out who's registered). Disabled accounts and accounts that can't log in with a password (single sign-on only) aren't emailed
- Requests are limited to 5 an hour from the same address and 3 an hour for the same account (beyond that, nothing is sent and the screen doesn't change)
- Without email sending, or when the person can't receive email, a site admin issues a link (valid for 24 hours, works once) from "⋯" → "Issue a password reset link" in the user list under "Users" in the admin console, and hands it over. It's shown only when issued, and can also be emailed
- Issuing a new link makes earlier ones stop working
- Resetting ends every session of that account (the admin console's included). Links issued by admins and completed resets are recorded in the audit log

### Self-registration

Under "Users" → "Registration" in the admin console (site admins only), switch between "By invitation only" (the default) and "Anyone can register". "Anyone can register" needs email sending to be set up.

- Entering an email address under "Create an account" on the login screen (`/signup`) emails a registration link (valid for 24 hours, works once). The person sets a display name and password from the link (which also confirms the address)
- The role of people who register is either user (the default) or content manager (not site admin). They join no groups
- The email domains that can register can be limited (empty for no limit; list subdomains separately)
- Addresses already registered get an "already has an account" email instead, and the screen looks the same (so it can't be used to find out who's registered)
- Requests are limited to 5 an hour from the same address and 3 an hour for the same email address
- Going back to "By invitation only", or removing the domain or email sending, makes registration links already sent stop working. The role is the one set when registration is completed
- Changes to the settings are recorded in the audit log

### Single sign-on (OpenID Connect)

Under "Users" → "Single sign-on (OpenID Connect)" in the admin console (site admins only), logging in with an identity provider (Microsoft Entra ID, Google, Keycloak, etc.) can be enabled.

- Checking "Enable single sign-on" shows the other settings (unchecking and saving disables it; the settings are kept)
- Settings: issuer URL, client ID, client secret (stored encrypted), button name (empty: "single sign-on" in each viewer's language), and the display name (optional; an attribute, or a template of attributes and text like `{family_name} {given_name}@{department}`; empty uses name, then preferred_username). Register the redirect URI shown on screen (`<public URL>/auth/oidc/callback`) with the identity provider. "Connection test" checks that the identity provider's settings can be read. "Test login" opens the identity provider's login in a new tab with a user name filled in: logging in as that user shows the display name and groups they would get and the attributes that came, or what couldn't be had (UserInfo not read, an attribute missing, the login refused). It uses the values being entered, saved or not, and makes or changes nothing (OpenID Connect has no way to read someone's attributes without their login)
- Authorization code flow (PKCE, state, nonce). ID tokens are verified by the certified `openid-client` implementation
- People logging in for the first time: if their verified email address matches an existing account they're linked to it; otherwise an account is created (the role is user or content manager; the email domains allowed to get accounts can be limited). At the first login the identity provider's user ID (`sub`) is saved in the User's `oidcSubject` (and `oidcIssuer`), and from then on that links them, so the same account is used even if the email address changes. If another identity-provider user with the same email address tries to use an account already linked to a different user ID, it's refused
- "Verified" is the identity provider's `email_verified`. For identity providers that don't send it (Microsoft Entra ID, etc.) there's a "Treat the identity provider's email addresses as verified" setting (don't use it with identity providers where users can set any email address)
- Attributes are read from both the ID token and UserInfo (UserInfo's when both have one). With "Update the display name at every log-in" on (the default), the display name follows the identity provider at every log-in (meanwhile people can't change their name on the "Account" screen)
- With "Attribute for groups" set (e.g. groups, department; a string or a list of them), people are put in the group of each name at every log-in (made if missing; an existing group of the same name is used). Groups no longer listed are left, but only memberships single sign-on added: members added by hand stay. New groups have no permissions until given some. Membership changes are recorded in the audit log. If UserInfo can't be read, the groups are left as they are
- Password login is either "Alongside single sign-on" (the default) or "Single sign-on only". Even with the latter, site admins can log in with a password, so nobody is locked out if the identity provider fails
- Disabled users can't log in with single sign-on either
- Accounts linked to the identity provider log in only through it, so that disabling someone there keeps them out: not with a password (one set before the account was linked included) or a passkey, and they can't reset a password. Their passkeys still confirm who they are (for example when issuing an API key). Site admins are the exception, as a way back in if the identity provider fails. Sessions already open (up to 30 days) and API keys last until the user is disabled in knowlective too
- The admin console's (`/admin`) login page has the "Log in with …" button too. Site admins and content managers can log in through single sign-on instead of a password, then enter the authenticator app's code (registering the app the first time)
- Logging out of knowlective doesn't log out of the identity provider

### Access by network

Under "Security" → "Access by network" in the admin console (site admins only), choose the networks with full access to the site (IP addresses and CIDRs, one per line, as many as needed). Empty means no restriction (the default).

- From networks not in the list, only what's checked works: access at all (off refuses everything, the login screen included), reading pages, changing pages (needs reading), downloading attachments (images included) and attaching files
- These never widen page permissions; they only narrow what permissions allow. They apply to API key requests and collaborative editing too
- The admin console isn't covered (its own "Admin console IP restriction" applies), so a wrong setting can always be fixed from there
- The client IP is determined as for the other restrictions (run behind a reverse proxy and set `KNOWLECTIVE_TRUSTED_PROXY_HOPS` to match)

### Passkeys

Instead of a password, you can log in with a passkey (fingerprint, face, or the device's PIN). "Log in with a passkey" on the login screen has the browser offer its passkeys for the site (no email address needed).

- Register and remove them from "Account" in the sidebar. You can register several, one per device, each with a name (stored encrypted)
- Under "Users" → "Passkeys" in the admin console (site admins only), "Require passkeys" can be turned on (off by default: optional)
  - On: someone who logs in with a password can't open anything else until they register a passkey (they're sent to `/passkey-setup`; logging out still works)
  - Accounts with a passkey can no longer log in with their password. The last one can't be removed
  - Logging in with single sign-on is exempt (the identity provider authenticates)
- Someone who lost their passkeys gets them removed from the user list in the admin console ("⋯" → "Remove passkeys", which also ends their sessions). They log in with their password again, and register a new passkey if required
- A passkey only works at the address (host name) it was registered at. Opened at an address other than the public URL (an internal IP address, etc.), it has to be registered again for that address. Browsers also only use passkeys over https or on localhost
- With "Single sign-on only", passkeys, like passwords, log in site admins only. Accounts linked to single sign-on (other than site admins) never log in with a passkey
- Logging in to the admin console (`/admin`) still takes a password plus an authenticator app (unaffected by the passkey settings)

## API

Programs can read and change pages, chats and whiteboards over HTTP (`/api/v1`) with a personal API key.

- A site admin turns it on under "Users" → "API" in the admin console (off by default), and chooses the roles that can issue keys (all of them by default)
- Each person issues their own keys under "Account" in the sidebar: a name, the access ("Read only" or "Read and write"), and an expiry (30, 90 or 365 days, or never). Issuing asks them to confirm it's them: with their passkey if they have registered one, otherwise with a 6-digit code emailed to their address (valid for 10 minutes, once). Without a passkey and without mail sending set up, keys can't be issued. The key is shown once
- A request with a key acts as its owner: exactly the pages they can see and edit, never more. Locked pages can't be changed
- A key stops working when it expires, is revoked (by its owner, or by a site admin from the user list: "⋯" → "Revoke API keys"), its owner is disabled, their role is taken off the list, or the API is turned off. Only a hash of the key is stored
- Issuing and revoking keys and changing the API settings are recorded in the audit log. Each key is limited to 120 requests a minute

| Request | |
|---|---|
| `GET /api/v1/me` | The key's owner and the key |
| `GET /api/v1/pages` | Every page the owner can see (`id`, `title`, `parentId`, `rootId`, `access`, `locked`) |
| `GET /api/v1/pages/<id>` | One page, with its content as Markdown (`markdown`) |
| `POST /api/v1/pages` | A new page: `{ "parentId": "...", "title": "...", "markdown": "..." }` (`title` and `markdown` optional). Created last under the parent. `"kind": "WHITEBOARD"` makes a whiteboard (without `markdown`) |
| `PATCH /api/v1/pages/<id>` | Replaces the title and/or the whole body: `{ "title": "...", "markdown": "..." }` |
| `GET /api/v1/pages/<id>/children` | The child pages, in their order, with their values in the columns of the page's child page table (`properties`, by column name; `?property=<name>` (repeatable) for only some). A select value is its option's name, a person `{ id, name }`, a masked value `{ "masked": true }` |
| `GET /api/v1/pages/<id>/tables` | The tables in the page's body (tables, extended tables and child page tables, linked views too): `id`, `kind`, `title`, the `heading` above, `columns`, `rowCount` |
| `GET /api/v1/pages/<id>/tables/<table id>` | One table's values: every column, or only those named with `?column=<name>` (repeatable). `?offset=` and `?limit=` (up to 5,000; default 1,000) page through the rows. Values by column name: a number, a date, true/false, an option's name (several: a list), a person (`id`, `name`), text, or null; a masked value is `{ "masked": true }` |
| `POST /api/v1/pages/<id>/tables` | A new extended table: `{ "rows": [[...], ...], "blockId"?: "...", "position"?: "before" \| "after", "headerRow"?: true, "headerColumn"?: false, "columns"?: [{ "type": "number" }, ...] }`. Beside that block, or at the end of the page; answers with its `tableId`. A column's `type` is `text`, `number` (`grouping`, `decimals`), `date`, `select` (`options`, `multiple`), `checkbox`, `user` or `masked` (cells stay empty). A cell takes its column's value; text cells are inline Markdown |
| `POST /api/v1/pages/<id>/tables/<table id>/rows` | New rows in an extended table: `{ "rows": [[...]], "at"?: 2 }` (rows counted from 0, the header row being row 0; omitted: at the end) |
| `DELETE /api/v1/pages/<id>/tables/<table id>/rows?at=<index>&count=<n>` | Removes rows (default 1). Refused if anything in them is locked; a table keeps one row |
| `POST /api/v1/pages/<id>/tables/<table id>/columns` | One new column: `{ "at"?: 1, "type"?: { ... }, "cells"?: [...] }` (cells top to bottom; omitted `at`: at the right end) |
| `DELETE /api/v1/pages/<id>/tables/<table id>/columns?at=<index>` | Removes one column with its type and summary |
| `GET /api/v1/pages/<id>/blocks` | The page's blocks in order with their ids: `type`, `parentId`, `text` (inline Markdown, mentions as `<@user id>`), the `props` that can be changed. Extended table cells are `gridCell`s. Masked content isn't included. `?offset=`, `?limit=` (up to 2,000) |
| `PATCH /api/v1/pages/<id>/blocks/<block id>` | Changes one block, keeping its id, type and nested blocks: `{ "content": "...", "props": { ... } }` (either). A cell takes its column's value. Needs edit access; locked blocks and masked values are refused |
| `POST /api/v1/pages/<id>/blocks` | New blocks beside one: `{ "blockId": "...", "position": "before" \| "after", "markdown": "..." }` |
| `DELETE /api/v1/pages/<id>/blocks/<block id>` | Removes one block with those nested in it |
| `GET /api/v1/pages/<id>/people` | The people who can open the page and can be mentioned or sent a notification about it (`id`, `name`) |
| `POST /api/v1/pages/<id>/notifications` | Sends those people (from `…/people`) a notification about the page: `{ "userIds": ["..."], "text": "..." }` (up to 2,000 characters; http(s) URLs become links). Needs edit access |
| `GET /api/v1/pages/<id>/chats` | The page's chat blocks (`id`, `title`) |
| `GET /api/v1/pages/<id>/chats/<chat id>/messages` | The chat's latest messages, oldest first: text (Markdown, mentions as `<@user id>`), `plainText`, `mentions` (names), author, reply, reactions, poll |
| `POST /api/v1/pages/<id>/chats/<chat id>/messages` | Posts a message: `{ "text": "...", "replyToId": "..." }` (`replyToId` optional; `<@user id>` mentions someone, `<@all>` everyone who can open the page). Needs edit access, the chat not locked (`chat_locked`) |
| `GET /api/v1/pages/<id>/whiteboard` | The whiteboard's items, back to front: boxes (`sticky`, `rect`, `ellipse`, `diamond`, `text`, `image`), `connector` and `line` |
| `POST /api/v1/pages/<id>/whiteboard` | Changes the whiteboard at once: `{ "add": [...], "update": [{ "id": "...", ... }], "remove": ["..."] }`. Added items may bring their own `id` so connectors in the same request can join them; removing a box removes its connectors. Fields as `GET` returns them; an image's `src` must be an attachment of the page. Anything the board can't show is refused (`invalid_body`, with the reason) |

```bash
curl -H "Authorization: Bearer kn_..." https://<public URL>/api/v1/pages
curl -X PATCH -H "Authorization: Bearer kn_..." -H "Content-Type: application/json" \
  -d '{"markdown": "## Minutes\n\n- decided ..."}' https://<public URL>/api/v1/pages/<id>
```

- The title is separate from the body: headings in the Markdown map one to one (`## ` is the page's H2; a `# ` becomes an H2). What `GET` returns can be sent back unchanged. ```` ```mermaid ```` blocks are diagrams; child page lists and tables come out as links to the child pages the owner can see
- Changes go through the live document, so people with the page open see them at once, and the content from before is kept in the page's history
- Errors are `{ "error": { "code": "...", "message": "..." } }` (`invalid_key`, `insufficient_scope`, `not_found`, `forbidden`, `page_locked`, `blocks_locked` (the body can't be replaced while some of its blocks are locked), `chat_locked`, `not_whiteboard`, `rate_limited`, `api_disabled`, …)

## Admin console (`/admin`)

Each user has one site-wide role. Permission to view and edit pages comes from groups, not roles (even a site admin can't see pages without a permission).

| Role | Can do |
|---|---|
| Site admin | Everything in the admin console (except server-side tasks). Changing roles, disabling users. Can invite any role |
| Content manager | "Users" (inviting only) and "Groups" in the admin console. Can invite only content managers and users |
| User | Can't get into the admin console |

The admin console has the pages Overview, Users, Groups, Files, Security and About (content managers see only "Users" and "Groups"). "About" shows this knowlective's version, the commit it was built from and when it was built, the Node.js and PostgreSQL versions and the latest database migration, and the packages it depends on with their installed versions and licenses. The version and commit (`0.1.0+abc1234`) also show at the bottom of the admin console's menu. There are two ways to log in, and both need an authenticator app (TOTP), registered at the first login.

- **Log in with an account (usual):** site admins and content managers log in with their own email address, password and authenticator app. Changing their role to user or disabling them locks them out at once, even while logged in
- **Log in with the master password (initial setup and recovery):** `/admin/login?mode=master`. Used to register the first site admin, or when no admin can get in

First steps: log in with the master password → under "Users", invite yourself with the role "Site admin" and register (if already registered, change your role from "⋯" in the user list) → from then on, log in with your account. The last site admin can't be demoted or disabled.

Groups are for giving permissions on page trees. The "Groups" page creates, renames and deletes them and manages their members. To add members, type part of a display name or email address and pick from the suggestions; several people can be picked and added at once. Content managers can only handle groups whose permissions are all on pages they manage (including groups with no permissions yet). The same goes for the groups they can choose when inviting.

Changes to roles, enabling/disabling accounts, password resets, registering and removing passkeys, issuing and revoking API keys, group members, page permissions, knowledge root creation and invitations are recorded in the audit log, which can be seen on the "Security" page (newest first, 20 per page).

- **Login:** master password + the authenticator app's 6-digit code
- **Rate limit:** 5 failures within 15 minutes from the same address lock that address
- **Sessions:** separate from regular users'. They end after 30 minutes without activity, or 12 hours after logging in
- **IP restriction:** the IP addresses and CIDRs allowed into the admin console can be set. Other addresses get a 404

### Site name and logo

"Overview" → "Site name and logo" chooses what the top left of every screen shows (the sidebar, the admin console):

- "The site's name": the name in text (Newsreader, weight 600; "knowlective" by default). Japanese text falls back to the system's serif font
- Once changed from the default, "powered by knowlective" is shown under it
- "A logo (SVG)": an SVG you upload, up to 36px tall. The site's name becomes its text for screen readers
- SVGs of up to 200 KB. For safety, ones with scripts, event attributes, links, embedded images or fonts and styles from elsewhere are refused (only shapes, paths, colors and text). It's also served so that nothing in it can run
- Changes are recorded in the audit log

### Theme

"Overview" → "Theme" sets the colors of the whole site (pages, admin console, login screen): primary (text color, default #173C3C), primary (light) (sidebar background etc., #E8F2F2), background (#FAFAF8) and secondary text (#687280). There's a preview, and combinations that are hard to read (contrast ratio under 4.5) are warned about.

### Sending email

Set up the SMTP server under "Sending email" in the admin console. After saving, check it with "Send a test email".

- Fields: sender email address, sender name, SMTP server, port, encryption (STARTTLS / SSL/TLS / none), SMTP AUTH (user name and password)
- With STARTTLS, nothing is sent if the server doesn't support STARTTLS (it never falls back to sending unencrypted)
- Encryption "none" and SMTP AUTH can't be used together (the password would be sent in plain text)
- The SMTP password is stored encrypted with the data key and never shown. Saving with it empty keeps the saved password

If you're locked out of the admin console, recover on the server with the master password:

```bash
pnpm admin:recover --reset-totp          # Lost the authenticator app for the master password (register again at the next login)
pnpm admin:recover --reset-user-totp=<email address>  # A site admin lost their authenticator app
pnpm admin:recover --clear-ip-allowlist  # Locked out by the IP restriction
pnpm admin:recover --clear-lockout       # Clear the lock after failed logins
```

### Security checks

```bash
pnpm check:auth      # every Server Action and Route Handler checks access (scripts/check-auth.mjs)
pnpm test:unit       # unit tests for the checks on untrusted input (apps/web/test)
pnpm security:scan   # that, plus pnpm audit (production dependencies), gitleaks (secrets in git history)
KNOWLECTIVE_SCAN_IMAGE=knowlective:latest pnpm security:scan   # also trivy on a built image
```

Every response carries baseline security headers (framing by the site only, `nosniff`, a restricted `base-uri` / `object-src`, Referer limited to the origin for other sites, camera / microphone / location / payment off); the admin console sets stricter ones. Set HSTS in the reverse proxy.

### Production prerequisite (reverse proxy)

The client IP is taken from `X-Forwarded-For`, so **never expose Next.js directly to the internet: always put it behind a reverse proxy (Caddy, nginx, etc.).** Exposed directly, the IP can be spoofed and the rate limits and IP restriction stop working.

- The proxy must **append** the client to `X-Forwarded-For` and pass `X-Forwarded-Proto` (for nginx, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `proxy_set_header X-Forwarded-Proto $scheme;`). Without `X-Forwarded-Proto: https`, the admin console's cookies don't get Secure.
- With two or more proxies (e.g. CDN → nginx), set `KNOWLECTIVE_TRUSTED_PROXY_HOPS` to that number.

### Serving under a sub-path (`KNOWLECTIVE_BASE_PATH`)

To serve the app under a sub-path rather than the host's root, like `https://example.com/knowlective/`, set the environment variable `KNOWLECTIVE_BASE_PATH` to that path (e.g. `/knowlective`). The default is empty (served at the root).

- Pages, the admin console (`/knowlective/admin`), the API and the collaborative-editing WebSocket (`/knowlective/collab`) all go under this path. The health check is `/knowlective/api/health` too.
- **The reverse proxy must pass the path to the app unchanged** (`/knowlective/login` forwarded as `/knowlective/login`). For nginx, `location /knowlective/ { proxy_pass http://127.0.0.1:3000; }` (no `/` at the end of `proxy_pass`). Pass WebSocket upgrades through this location too.
- Enter only the origin (`https://example.com`) as the "public URL" in the admin console, without the sub-path. Links in invitation emails and the like get the sub-path automatically. The current value is shown in the admin console's overview.
- The value takes effect at startup. With Docker, edit `.env.production` and run `docker compose … up -d` again (no need to rebuild the image). Without Docker, set it before `pnpm build` (it's built in).
- With SSO, change the redirect URI registered with the identity provider to `https://example.com/knowlective/auth/oidc/callback` as well.
- Changing the sub-path makes logged-in people log in again (cookies are scoped to the path). Page content and attachments keep working.

## Running in production

### Docker Compose (recommended)

Runs the app (Next.js and collaborative editing in one container), SeaweedFS (file storage) and the bundled PostgreSQL (or a PostgreSQL of your own). It's a separate project (`knowlective-prod`) from the development `docker-compose.yml`, so they share no containers or volumes even on the same machine.

```bash
./install.sh
```

`install.sh` asks for the settings, writes `.env.production`, and builds and starts everything (needs Docker with Docker Compose v2, or Podman, and bash).

- **Podman works too**: without a working Docker, Podman is used (with both, `KNOWLECTIVE_ENGINE=podman ./install.sh` picks Podman). It needs `podman compose` (Podman 4.7 or later) with docker-compose or podman-compose (1.1 or later) as its provider. Rootless is fine (`podman info` has to work). The commands it shows are then `podman compose …`
  - To start it again after the server restarts: `systemctl --user enable --now podman-restart.service` and `loginctl enable-linger <user>` (rootless)
  - On SELinux systems (RHEL, Fedora, Oracle Linux, …) the files mounted into the databases are readable (they carry `:z`)
  - For your own PostgreSQL on the same server, `host.containers.internal` works as its host name

- For the database, choose "the bundled PostgreSQL" (Percona Server for PostgreSQL 17, with the whole database encrypted by pg_tde) or "a PostgreSQL of your own" (16 or later recommended). For your own, create the database and user first and let the user create tables (migrations create them at startup). After entering the connection, you can check that the container can actually connect. Inside a container `localhost` is the container itself, so use the server's address even for a PostgreSQL on the same server
  - On Amazon RDS and the like, one instance can hold both databases: the content one and the one for search by meaning (vectors; it needs pgvector, which RDS supports). As the admin user (the master user on RDS), run the following to create the app's user `knowlective` and make it the owner of both databases. An owner can create tables, so no stronger rights such as `CREATEDB` are needed. Use letters and digits for the password (so it goes into the connection URL as is)

    ```sql
    CREATE ROLE knowlective LOGIN PASSWORD '<password>';
    -- From PostgreSQL 16, giving a database to another user requires being able to become that user
    GRANT knowlective TO CURRENT_USER;
    CREATE DATABASE knowlective OWNER knowlective;
    CREATE DATABASE knowlective_vectors OWNER knowlective;
    REVOKE ALL ON DATABASE knowlective, knowlective_vectors FROM PUBLIC;
    \c knowlective_vectors
    CREATE EXTENSION IF NOT EXISTS vector;  -- only the admin may be allowed to add extensions, so add it beforehand
    ```

    Then in `.env.production` (without search by meaning, leave out `VECTOR_DATABASE_URL` and the second database). Don't put both in one database: it works, but the vectors can always be rebuilt, and in a database of their own they can be dropped as a whole

    ```
    DATABASE_URL='postgresql://knowlective:<password>@<host>:5432/knowlective'
    VECTOR_DATABASE_URL='postgresql://knowlective:<password>@<host>:5432/knowlective_vectors'
    ```

- If the server reaches the internet only through a proxy, enter the proxy (and the hosts reached without it) once, first. It goes into `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` in `.env.production`, used for the image build (Debian packages, pnpm, the semantic search model) and the app's own connections (link previews, single sign-on, mail, desktop notifications, S3; one set under "Connections to the outside (proxy)" in the admin console overview takes precedence). Podman pulls the images through it as well. Docker pulls images in its daemon: if the daemon has no proxy, it asks whether to write it in a systemd drop-in (`/etc/systemd/system/docker.service.d/http-proxy.conf`, or `~/.config/systemd/user/…` for rootless Docker) and restart Docker (which stops the other running containers too). Without systemd (Docker Desktop, for one), set the proxy in Docker's settings before running it
- Choose how to search by meaning: with the bundled vector database (`bundled-vectordb`; a few hundred MB more memory), with a PostgreSQL of your own with pgvector (`VECTOR_DATABASE_URL`; the connection test checks for pgvector too), or not at all
- For file storage, choose "the bundled SeaweedFS", "an S3-compatible storage of your own (access key)" or "AWS S3 with this EC2 instance's IAM role (instance profile)". With the third, it checks the instance, region and role in the instance metadata, and after starting, whether the app's container reaches the metadata (the hop limit; if not, it shows the command that fixes it). With the second or third, SeaweedFS doesn't run and `SEAWEEDFS_ACCESS_KEY` / `SEAWEEDFS_SECRET_KEY` aren't needed (set the storage under "Files" → "File storage" in the admin console after the first-time setup; until then, files can't be attached)
- The server key (`KNOWLECTIVE_SERVER_KEY`) is either generated, or entered when moving or restoring. The bundled SeaweedFS's credentials and the bundled PostgreSQL's password are generated
- Running it again remakes `.env.production` with its current values as defaults (the old file is kept as `.env.production.bak.<timestamp>`). The server key and the bundled PostgreSQL's password are kept (changing them would make the data unreadable or the database unreachable)

To configure by hand, copy `.env.production.example` to `.env.production`, fill in the values and start with:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

- The app listens on `127.0.0.1:3000` (change with `KNOWLECTIVE_BIND` and `KNOWLECTIVE_PORT` in `.env.production`, or in `install.sh`). Serve it through a reverse proxy (above), and open `https://<public URL>` for the first-time setup
  - Keep `127.0.0.1` when the proxy runs on the same server. For a proxy on another machine, use the server's private address (e.g. `10.0.0.5`; `0.0.0.0` = every address; IPv6 in brackets, `[::]`) and let only the proxy reach the port with a firewall: whoever reaches the app directly can fake `X-Forwarded-For`, which the rate limits and IP restrictions rely on
- Every start applies any pending database migrations first (`KNOWLECTIVE_SKIP_MIGRATIONS=1` stops that). To update, `git pull` and run the same `up -d --build`
- **Security updates of Node.js (and the base image's packages)**: the image is built on `node:24-bookworm-slim`, which follows the latest Node.js 24. But `up -d --build` reuses the base image already downloaded and the cached build steps, so a new Node.js release isn't picked up by itself. When one is out, rebuild from fresh and restart:

  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.production build --pull --no-cache
  docker compose -f docker-compose.prod.yml --env-file .env.production up -d
  ```

  (For just the image: `docker build --pull --no-cache -t knowlective .`.) The version in use shows with `docker compose -f docker-compose.prod.yml --env-file .env.production exec app node --version`
- On stopping (`docker compose stop`, etc.), open documents are saved before exiting
- The health check is `GET /api/health` (200 if the database can be reached; `<sub-path>/api/health` when served under a sub-path). The container has a health check set too
- Run recovery commands inside the container: `docker compose -f docker-compose.prod.yml --env-file .env.production exec app pnpm admin:recover --clear-lockout` (`rotate-server-key` likewise)
- **Updating from an earlier version**: the bundled SeaweedFS now runs only with the `bundled-storage` profile. If `.env.production` has `SEAWEEDFS_ACCESS_KEY`, add `bundled-storage` to `COMPOSE_PROFILES` (running `./install.sh` again adds it). Started without it, attachments can't be read or saved, and the log says so
- **Backups**: the PostgreSQL and SeaweedFS volumes (`knowlective-prod_seaweedfs_data`), plus `.env.production` (`KNOWLECTIVE_SERVER_KEY`). The contents are encrypted, so backups can't be restored without the key
  - The bundled PostgreSQL also needs its encryption keys (volume `knowlective-prod_postgres_tde_keys`). Keep them **somewhere separate from the data (`knowlective-prod_postgres_tde_data`)** (kept together, encrypting the whole database means nothing)
  - `pg_dump` output has the whole-database encryption removed (columns the app encrypts stay encrypted), so store the file encrypted
- **Updating from before the bundled PostgreSQL was encrypted**: after `git pull`, move the old bundled database (PostgreSQL 16, volume `knowlective-prod_postgres_data`) into the encrypted one with `bash docker/postgres/move-to-tde.sh prod` (the data flows straight from `pg_dump` into `pg_restore`, leaving no unencrypted dump file). Once it works, delete the old volume with `docker volume rm knowlective-prod_postgres_data`
- Redis is only needed to relay collaborative editing between several app containers, so it isn't bundled (not needed for one). To use it, set `REDIS_URL`

#### Database memory

The bundled PostgreSQL starts with PostgreSQL's default memory settings (`shared_buffers` 128MB), which are meant for a small machine. Because the whole database is encrypted (pg_tde), each page read from disk is decrypted, and pages kept in `shared_buffers` save that work. Set the following in `.env.production`. These values are for a 4 GB server that also runs the app, the vector database and SeaweedFS:

```bash
POSTGRES_SHARED_BUFFERS="1GB"          # about 1/4 of the memory
POSTGRES_EFFECTIVE_CACHE_SIZE="2GB"    # about 1/2: a hint for the query planner, not memory it takes
VECTORDB_SHARED_BUFFERS="256MB"        # the vector database (only with bundled-vectordb)
```

Then run `docker compose -f docker-compose.prod.yml --env-file .env.production up -d`, which recreates the database containers with the new values. The database restarts, so the site is unavailable for a few seconds. To check the value in use: `docker compose -f docker-compose.prod.yml --env-file .env.production exec postgres psql -U knowlective -c "SHOW shared_buffers"`. With your own PostgreSQL, set these in its own configuration.

#### Access log

The app writes one line per request to standard output, which is the container's log:

```
2026-11-13T01:02:03.456Z 203.0.113.5 GET /pages/abc 200 12 xff=198.51.100.7,10.0.0.1
```

Each line has the time (UTC), the client IP (taken from `X-Forwarded-For` as set by `KNOWLECTIVE_TRUSTED_PROXY_HOPS`), method, path (without the query string), status (`-` if the connection closed first), milliseconds, and `X-Forwarded-For` as received (`-` if there was none). Tokens in invitation, password reset and email change links are logged as `*`. Next.js's own files (`/_next/`) and `/api/health` aren't logged. A collaborative-editing connection is logged once, as `WS …/collab 101`. The log is on by default; set `KNOWLECTIVE_ACCESS_LOG=0` in `.env.production` to turn it off.

To follow the log (`podman compose` works the same way):

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f --tail 100 app
# Only the access log lines, without the app's other messages:
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f --no-log-prefix app | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
```

**Limiting disk use**: Docker keeps a container's log until the container is removed, and by default it never rotates the file, so it keeps growing. To cap its size, set rotation for the Docker daemon in `/etc/docker/daemon.json`. In this example, each container keeps at most 3 files of 10 MB:

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
```

Then run `sudo systemctl restart docker` and recreate the containers (`docker compose … up -d --force-recreate`): the setting applies only to containers created after the change. Rootless Podman logs to journald by default, and journald limits its own size (`SystemMaxUse=` in `/etc/systemd/journald.conf`). To keep the log for longer than that, send it to your log collector, for example with Docker's `syslog` or `fluentd` log driver.

To build just the image: `docker build -t knowlective .`. The environment variables needed are `DATABASE_URL`, `KNOWLECTIVE_SERVER_KEY` and (for the bundled SeaweedFS) `SEAWEEDFS_ACCESS_KEY`, `SEAWEEDFS_SECRET_KEY` and `KNOWLECTIVE_BUNDLED_S3_ENDPOINT`.

### Without Docker

```bash
pnpm build
pnpm --filter shared exec prisma migrate deploy
pnpm start         # Starts with NODE_ENV=production. The port is PORT (default 3000)
```

The reverse proxy must also pass WebSocket connections (the Upgrade header) to `/collab` (`<sub-path>/collab` when served under a sub-path).

The server's own Node.js is used, so its security updates are yours to install (with your package manager, nvm, etc.), then restart the app. Use a supported release (Node.js 24 is what the image and CI use).

## Versions and releases

knowlective uses [Semantic Versioning](https://semver.org/); the version is the one in the root `package.json`. Until 1.0.0, MINOR versions may need attention when updating (see **Upgrade notes** in [CHANGELOG.md](CHANGELOG.md)). Running builds show `<version>+<commit>` (e.g. `0.1.0+abc1234`) under "About" in the admin console.

To make a release: add the changes under "Unreleased" in `CHANGELOG.md`, commit, then run `pnpm release 0.2.0`. It sets the version, dates the changelog section, commits and tags `v0.2.0` (push it yourself).

## Development

```bash
pnpm dev           # http://localhost:3000 (the collaborative-editing WebSocket is /collab on the same port)
```

## License

Copyright (C) 2026 hachibay

knowlective is published under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).

- You're free to use, modify and redistribute it. If you distribute a modified version, or provide a modified version as a service over a network, you must provide its users with the modified source code under AGPL-3.0
- Dependencies are under their own licenses (BlockNote is MPL-2.0; most others are MIT / Apache-2.0)
- The admin console shows a link to the source code at the bottom left (by default https://github.com/knowlective-org/knowlective ). If you run a modified version, set the environment variable `KNOWLECTIVE_SOURCE_URL` to where the modified source code is published
