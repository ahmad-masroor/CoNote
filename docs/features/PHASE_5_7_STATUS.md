# Phase 5–7 delivery status

This note records the verified implementation state on `final-features` as of 2026-12-21. It is a progress report, not a claim that Phases 5–7 are complete.

## Delivered in this checkout

- Profile and workspace settings use existing API endpoints. Owners can archive a workspace; members can edit their own profile. Workspace member roles and membership removal are managed in the Members view.
- Light, dark, and system theme modes use local browser preferences and existing design tokens.
- The command palette includes page creation, member management, trash, settings, theme actions, and recently edited pages. A keyboard help dialog is available with `?` and from the sidebar.
- Pages support icon and cover editing. Cover URLs are restricted to HTTP(S), and the web renderer rejects unsafe historical values.
- Sidebar favorites, recent pages, and collapsed page groups sync per user and workspace through the API, with a local cache. A server copy that has been saved wins over the cache, including when it is empty.
- Page-tree reordering and nesting use a dedicated server operation that validates workspace access, cycles, and depth, then rewrites affected sibling positions in a transaction. Reordering is rejected when MongoDB transactions are unavailable. The sidebar exposes keyboard-operable move controls.
- Page full-width and serif type preferences are available from the page menu and persist in local storage per user and page. Breadcrumbs link to ancestors and provide a sibling-page selector.
- Four built-in page templates (meeting notes, study notes, project plan, and weekly review) can create starter pages through existing page and block endpoints. Editors can save a page's last persisted blocks as a workspace template, shared through the API; its creator, an owner, or an admin can delete it. Unsaved drafts and attachment blocks are excluded. Templates previously saved in a browser are uploaded the next time the dialog opens.
- Existing product areas include comments, notifications, sharing, trash, version history, database views, attachments, page links, and Markdown/chat import; see the Phase 1–4 feature notes for details.
- The default AI choice is extractive/local and no model provider is configured. No Playwright dependency was added. The rationale and revisit triggers are in ADR-008 of `docs/planning/DECISIONS.md`.
- Pasted chat transcripts support per-message selection in the import review step. Provider JSON exports are parsed by a server preview and support the same selection.
- Page provenance shows the 20 most recent Markdown/chat imports with source, filename, block count, importer ID, and date. The authenticated listing endpoint is paginated and respects page view access. Chat imports keep the selected messages (up to 200,000 characters) as an expandable original transcript; imports made before this change have none, and raw payloads are still not retained.
- Page editors offer a user-triggered local extractive **Key takeaways** action that appends a callout; it makes no external model or network request and waits for saved edits.
- Page menus offer local flashcards and a multiple-choice quiz built from headings and their content, toggles, and `Term: definition` lines. Nothing is persisted or sent to a model.
- The Vercel app has an install manifest and a service worker that caches the app shell and static assets (bounded to 100 entries), plus an offline status banner.
- Vercel headers include a CSP with scripts limited to self, frames limited to the supported YouTube/Vimeo embed hosts, and standard frame/referrer/permissions headers. The API retains its Helmet security headers.

- Pages show who last edited their blocks. An Activity view lists page creation, edits, comments, and imports.
- Invite links work for people without an account: hashed single-use token, seven-day expiry, bound to the invited email, with resend and revoke. No email is sent; the inviter shares the link.
- Users can mute notification types. A four-step welcome tour can be replayed from Settings.
- A Notion or Markdown ZIP can be imported (10 MB, 100 pages): folders become sub-pages, referenced images become attachments, and skipped items are reported.
- Up to 10 recently opened pages are kept on the device for read-only viewing when the server is unreachable. They are cleared on sign out, session expiry, and removal from a workspace.
- Route views load on demand; the main JavaScript chunk is about 374 KB (114 KB gzip).

### Added in the follow-up pass (2026-12-21)

- Chat imports from a full export: ChatGPT exports follow the visible reply branch and skip hidden system messages, every export shows its conversations by title with add and remove controls, and the first conversation is preselected. Choosing the destination page no longer resets the message selection.
- Offline editing: if a save fails because the connection is gone, the draft stays in the editor, the status explains that the device is offline, and the edit saves by itself when the browser reports it is online again. Batch IDs keep the retry safe, and a conflict still asks the user to choose.
- Invite links can be opened in the user's mail program with a prepared message. Nothing is sent by the server.
- Database row pages stay out of the sidebar tree, the recent-pages list, and the Activity feed. They still open from their database. Before this, a 2,000-row database flooded all three.
- Calendar views open on the month nearest the data and have a Today button. Chart views show values and hide empty groups.
- Read-only views (shared pages, offline copies) number list items correctly and render bookmark URLs as safe links.
- Layout fixes: the page header keeps the breadcrumb on its own row at laptop widths, long titles no longer clip beside the comments panel, notification checkboxes are normal size, table rows are compact, and the import preview heading no longer skips a level.

## Still outstanding

- Fixtures from current real ChatGPT, Claude, Gemini, and Notion exports. The parsers are tested against hand-written samples in the documented export shapes only.
- Offline editing is limited to a draft held in an open tab. A tab closed or reloaded while offline loses it (the browser warns first), and a new page cannot be opened offline unless it was saved for offline reading.
- Invite delivery by the server. This needs a mail provider and credentials the project does not have.
- A manual screen-reader pass. Automated WCAG 2 A/AA scans, including colour contrast, were clean in light and dark themes on the signed-in views listed below, but they do not replace testing with a screen reader.
- Verification on the real Vercel deployment. The production build was served locally with the headers from `vercel.json`; the deployed hosting, domain, and API origin were not tested.
- The service-worker install prompt on a phone or desktop was not exercised. The worker registers and the manifest is valid.
- Release screenshots are in the scratchpad of the verification session only and are not committed.

## Verification performed (2026-12-21)

- `npm run typecheck`, `npm test` (API 123, web 84), and `npm run build`: passed. Rollup still reports the PURE-comment warnings from Zod. The main JavaScript chunk is about 375 KB (114 KB gzip).
- `npm run test:integration` (61 tests) against a temporary MongoDB 9 replica set: passed, including a route authorization matrix (every protected route refuses anonymous requests; an outsider cannot read or change another workspace) and the new feature endpoints.
- Production build served with the headers from `vercel.json` (plus the local API origin in `connect-src`): no Content Security Policy violations on the signed-in views, share dialog, or realtime connection. The manifest and service worker load.
- axe-core (WCAG 2 A, AA, 2.1 AA, best practices) on sign-in, overview, a rich page with the page menu, history, comments and search open, flashcard and quiz dialogs, template dialog, notifications, all database views, members, settings, activity, import, trash, and a public shared page: no violations after fixes, in light and dark themes. At 375 px width the same checks passed on overview, page, database, members, settings, activity, import, and trash with no horizontal overflow.
- Performance on a local machine: a 1,000-block page rendered in about 150 ms, typing took about 33 ms, and scrolling stayed near 60 frames per second. A 2,000-row database showed its first 100 rows in about 430 ms and loads more on request. API batch write for 1,000 blocks was about 320 ms and the read about 35 ms.
- Three accounts (owner, member, guest) in separate browser contexts: presence, a member's edit reaching the owner in under a second and the guest's read-only view with the member's live cursor, guest and member views of Members without management forms.
- Offline editing: going offline mid-edit kept the draft, then saved by itself on reconnect and persisted after a reload.

## Board (post phase 7)

A workspace-level **Board** (`#/board`) shows every page as a small living card: icon, title, a three-line preview, last editor and time, and the parent page. Cards are arranged into named, coloured **spaces** that belong to one person (stored per user and workspace in `board_layouts`, synced across devices, cached locally and re-sent after an offline edit). Pages not placed yet wait in an automatic **Unsorted** tray above the spaces. A second **Teammates** view groups the same cards by who touched each page last and is read-only.

- API: `GET /workspaces/:id/board`, `GET` and `PUT /workspaces/:id/board-layout`. Cards come from one aggregation (block count, last editor, preview), exclude trashed pages and database row pages, and cap at 300 newest.
- Interaction: drag cards between and within spaces (insertion marker, animated reflow), per-card Move menu and per-space menu (rename, colour, reorder, delete with confirmation) as the keyboard and touch path, filter box, announcements for screen readers, reduced-motion support, light and dark themes, single column on phones.
- Checks: integration test for card content, privacy of layouts, validation and outsider refusal; 8 web unit tests for layout logic; browser walkthrough as owner, member and guest with axe clean in light, dark and 375 px; `GET /board` about 35 ms with 10 pages and about 70 ms at the 300-card cap; 300 cards filter in 25 to 100 ms.
- Not covered: real touch dragging on a phone (the menu is the touch path), screen reader pass by hand, boards beyond 300 pages.
