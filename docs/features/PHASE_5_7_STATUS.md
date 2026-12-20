# Phase 5–7 delivery status

This note records the verified implementation state on `final-features` as of 2026-12-20. It is a progress report, not a claim that Phases 5–7 are complete.

## Delivered in this checkout

- Profile and workspace settings use existing API endpoints. Owners can archive a workspace; members can edit their own profile. Workspace member roles and membership removal are managed in the Members view.
- Light, dark, and system theme modes use local browser preferences and existing design tokens.
- The command palette includes page creation, member management, trash, settings, theme actions, and recently edited pages. A keyboard help dialog is available with `?` and from the sidebar.
- Pages support icon and cover editing. Cover URLs are restricted to HTTP(S), and the web renderer rejects unsafe historical values.
- Sidebar favorites, recent pages, and collapsed page groups persist in local storage scoped by user ID and workspace ID. These preferences do not sync between devices.
- Page full-width and serif type preferences are available from the page menu and persist in local storage per user and page. Breadcrumbs link to ancestors and provide a sibling-page selector.
- Four built-in page templates (meeting notes, study notes, project plan, and weekly review) can create starter pages through existing page and block endpoints. Editors can save a page's last persisted blocks as a reusable template, scoped to the current user and workspace in local storage; unsaved drafts are excluded.
- Existing product areas include comments, notifications, sharing, trash, version history, database views, attachments, page links, and Markdown/chat import; see the Phase 1–4 feature notes for details.
- The default AI choice is extractive/local and no model provider is configured. No Playwright dependency was added. The rationale and revisit triggers are in ADR-008 of `docs/planning/DECISIONS.md`.
- Pasted chat transcripts support per-message selection in the import review step. The current provider JSON export path still imports the structured file as a whole.
- Page provenance shows the 20 most recent Markdown/chat imports with source, filename, block count, importer ID, and date. The authenticated listing endpoint is paginated and respects page view access. Original payloads are not retained, so a full transcript panel is not available.
- Page editors offer a user-triggered local extractive **Key takeaways** action that appends a callout; it makes no external model or network request and waits for saved edits.
- Page menus offer read-only local flashcard review, pairing a heading with the immediately following text or code block. Cards are generated only after the user opens Study and are not persisted or sent to a model.
- The Vercel app has an install manifest and a service worker that caches the app shell and static assets (bounded to 100 entries), plus an offline status banner.
- Vercel headers include a CSP with scripts limited to self, frames limited to the supported YouTube/Vimeo embed hosts, and standard frame/referrer/permissions headers. The API retains its Helmet security headers.

## Still outstanding from the brief

### Phase 5

- Server-synced page favorites/recents and collapse preferences; page tree drag/reorder; last-editor display.
- Onboarding tour, invite lifecycle polish, notification preferences, and server-synced templates.
- A broader accessibility and phone-width pass remains necessary.

### Phase 6

- Expandable original transcript and fixtures validated against current real provider exports; provider JSON per-message selection also remains pending.
- Notion/Markdown ZIP import with media and a skipped-items report.
- Quiz generation, richer flashcard generation, activity feed, offline cache of recently viewed page content, and safe offline editing remain unimplemented. The shell-only PWA does not cache authenticated API responses. Any future model provider must follow ADR-008 and the original explicit-click/feature-flag requirements.

### Phase 7

- Complete route authorization matrix and abuse tests, XSS/CSP review, and documented two-browser realtime verification.
- Screen-reader/keyboard/contrast walkthrough, responsive checks, and 1,000-block/large-database performance checks.
- Final release checklist, screenshot capture, and complete docs reconciliation remain outstanding.

## Verification performed

- `npm run typecheck`: passed.
- `npm test`: passed (117 API tests and 68 web tests).
- `npm run build`: passed. Vite reports existing removable PURE-comment warnings in the bundled Zod source.
- `node --check apps/web/public/service-worker.js`: passed. A browser install/offline walkthrough has not yet been performed.
- `apps/web/vercel.json` parses successfully. CSP behavior still needs verification on the deployed Vercel origin, especially API/WebSocket connectivity and embedded providers.
- `npm run test:integration`: passed against a temporary local MongoDB 7 replica set (46 tests across 10 files).
- Manual browser verification, two-session collaboration verification, and a release accessibility audit were not performed in this pass.
