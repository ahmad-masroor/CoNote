# CoNote Agent Reconnaissance — Phase 0

**Date:** 2026-12-17
**Branch:** `feature/phase-0-groundwork`
**Workspace on disk:** `D:\Web Project\CoNote` (several docs still reference `D:\Hackathons\CoNote`)
**Local runtime checked:** Node `v24.18.0`, npm `12.2.3`, MongoDB `9.0` on `127.0.0.1:27017` (standalone; CI uses Node 22 and MongoDB 7).

This report verifies the claims in the Phase 0 brief against the actual repository after a clean install. It is the source of truth for adjustments to the remaining phases.

---

## 1. Baseline verification results

| Command | Result | Notes |
| :--- | :--- | :--- |
| `npm ci` | Pass | 326 packages installed. The agent sandbox blocked the install scripts for `argon2@0.45.2` and `esbuild`; the build still worked. `npm audit` reports **16 vulnerabilities: 6 moderate, 6 high, 4 critical** — schedule a Phase 7 dependency pass. |
| `npm run build` | Pass | Contracts build first, then API (`tsc`) and web (`vite build`). |
| `npm run typecheck` | Pass | After `npm ci`; before that the checked-in `node_modules` was incomplete and `dist` was stale. |
| `npm test` | Pass | **99 API tests** (18 files) + **24 web tests** (6 files) at baseline. |
| `npm run test:integration` (standalone MongoDB) | Pass with skips | **30 passed, 5 skipped**. The skipped tests in `blockBatch.integration.test.ts` require a replica set. |
| `npm run test:integration` (replica set via `scripts/editor-mongo.mjs`, port 27018) | Pass | **35 passed, 0 skipped** (6 files). Temporary mongod was stopped afterward. |
| Mongoose warnings | Observed | Several `findOneAndUpdate(..., { new: true })` calls emit the Mongoose 9 deprecation warning. Non-failing; clean up opportunistically. |

**Phase 0 additions:** 6 route-table tests and 3 toast-queue tests added to the web suite (web suite now 33 tests).

---

## 2. Confirmed vs. contradicted claims in the brief

### 2.1 Confirmed

- Monorepo with npm workspaces: `apps/api` (Express + Mongoose + Socket.IO + TypeScript, Vitest + Supertest), `apps/web` (React 18 + TypeScript + Vite, ProseMirror, Yjs awareness), `packages/contracts` (Zod schemas, `@conote/contracts`), `docs/`, `scripts/`.
- Root scripts exist: `dev:api`, `dev:web` (Vite, port 3000, strict), `build` (contracts first), `test`, `typecheck`, `test:integration`, `seed`. `engines` requires Node >= 20. CI uses Node 22 with a MongoDB 7 replica set in Docker.
- Auth: register, login, logout, logout-all, silent refresh via `httpOnly` `conote_refresh_token` cookie, in-memory access token, sessions list/revocation, socket handshake auth + `client:reauth`.
- Workspaces, members, roles (`owner`/`admin`/`member`/`guest`), Members page, workspace switcher/creation (auto-creates a first workspace when the list is empty).
- Hierarchical pages: page tree, create/rename/delete, depth limit 8, cascade soft-delete and batch restore endpoints.
- Blocks: 11 canonical types, fractional `orderKey`, per-block `version`, optimistic concurrency with `expectedVersion`, `409 VERSION_CONFLICT` with `details.currentVersion` + `details.currentBlock`, inline marks (`bold`, `italic`, `underline`, `font`), and a batch endpoint (`/pages/:id/blocks/batch`) gated by `/pages/:id/blocks/capabilities`.
- Two editors coexist: `Editor.tsx` probes `atomicEdits`; on a replica set it lazy-loads `RichNoteEditor.tsx` (ProseMirror, `noteDocument.ts`, `noteSync.ts`, save phases saved/unsaved/saving/failed/conflict/resolving), otherwise it uses the per-block `LegacyEditor` in `Editor.tsx` (using `blockDrafts.ts`). Both are real and supported.
- Realtime: Socket.IO rooms (`workspace:<id>`, `page:<id>`, `user:<id>`), presence sync, cursors, block ops, permission revocation eviction, 128 KB frame cap, event rate limiting.
- Yjs client `yjs-editor.ts` connects to the API at `/yjs/<pageId>` using `y-websocket`. The API really does attach a WebSocket server at `/yjs/<room>` in `server.ts` (`modules/realtime/yjs-server.ts`, a custom `ws` + `y-protocols` server, not the full `y-websocket` server). It is only used for awareness/cursor overlay; the Yjs doc is not bound to the ProseMirror editor content.
- Search endpoint `GET /workspaces/:id/search` and the Ctrl/Cmd+K search dialog exist.
- Import: `/pages/:id/import-ai-chat` (ChatGPT/Claude/Gemini export parsers) and `/pages/:id/import-markdown`, plus the `#/import` page in the web UI.
- Shared UI: `Dialog` wrapper in `workspaceUI.tsx` (native `<dialog>`, focus target, Escape/backdrop dismissal) and CSS tokens in `apps/web/src/styles.css` + `richNote.css`.
- Backend modules present for comments, versions, sharing, exports, notifications, databases, and integrations (`/integrations/chats/import`).
- Comments support `@mention` detection in content (by `@fullName` or `@email`), mention notifications, block-author comment notifications, and `server:comment_*` broadcasts.
- Notifications generate all four types: `mention`, `comment` (comments service), `invite` and `permission_change` (workspaces service). Unread filter and `meta.unreadCount` exist.
- Versions: list, manual create with optional title, detail, restore; auto-snapshot debounced to at most once per 10 minutes after block mutations; restore broadcasts `server:block_applied` per block and `server:version_restored`.
- Exports support `markdown` and `json` (default), sanitized, with safe filenames. No PDF export.
- Soft-deleted pages have `isDeleted`/`deletedAt`; `DELETE /pages/:id` cascades to descendants; `POST /pages/:id/restore` restores the deleted batch and detaches to root when needed.
- `render.yaml` sets `COOKIE_SAMESITE=none`, `COOKIE_ALLOW_SAMESITE_NONE=true`, `COOKIE_SECURE=true` — the brief's cookie mismatch flag is valid (see §6).

### 2.2 Contradicted or materially different

| Brief claim | Reality |
| :--- | :--- |
| Trash module mounted (`/trash` or similar), restore endpoints, `isDeleted` handling | **No `trash` module/router/contracts exist.** Only page-level soft delete and `POST /api/v1/pages/:id/restore`. There is no endpoint to list trashed pages, no permanent delete, no empty-trash action, and no auto-purge. `GET /workspaces/:wId/pages?includeDeleted=true` and `GET /pages/:id?includeDeleted=true` exist as the only ways to see deleted pages. Databases also have `isDeleted`/`deletedAt` but no delete/restore UI or restore endpoint (only soft-delete via `DELETE /databases/:id`). |
| Comment threads ("threaded comments", reply box, reply notifications in threads you're in) | **Flat comments only.** A `Comment` has no `parentId`/`rootId`; `GET /blocks/:id/comments` returns a flat chronological list per block. `comment` notifications go only to the block's author; reply-to-thread notifications do not exist. There is an `isResolved` flag and `resolvedBy`, but it is per comment, not per thread. |
| Share-link `comment`/`edit` permissions let link visitors comment/edit | **Not enforced/supported.** `getSharedPageByToken` treats all public links as read-only; comment creation requires workspace `EDIT_CONTENT` (member+), and block writes require member+. The `permission` field is stored and returned for UI hints only. Docs (`FRONTEND_INTEGRATION_GUIDE.md`) explicitly describe public links as strictly read-only. |
| Version restore creates a new snapshot first; version retention cap; named versions editable | **None implemented.** `restorePageVersion` mutates current blocks without first snapshotting the pre-restore state; there is no retention/pruning cap; `title` can only be set at manual creation (no PATCH/rename endpoint). Automatic snapshots are uncompressed (documented as deferred in `DEFERRED_DECISIONS.md`). |
| Notifications for "replies in threads you're in" | **Not present** (no thread participation model). `comment` notifications only cover the block author. |
| Database typed properties/columns, filters, sorts, grouping, view configs | **Not modeled.** `DatabaseView.config` and `DatabaseRow.properties` are untyped `Record<string, unknown>`. There is no column/property definition in the database document or contracts. `DatabaseViewTypeEnum` includes `table`, `kanban`, `calendar`, `gallery`, `list`, `chart`, but none of the view behaviors (filters, sorts, group, search, column metadata) exist server-side or client-side. `viewId` in `GET /databases/:id` is accepted but ignored; rows are loaded fully and sliced in memory (response has no pagination meta). No database realtime broadcasts are emitted. No tests exist for the databases module. No row reorder/duplicate endpoints. |
| Integrations module `integrations` is chat import records for `/integrations/chats/import` | **Partially present, with a bug and two parallel systems.** `/integrations/chats/import` exists (structured `ChatImportRequest` with idempotency by `(userId, source, externalChatId)`, creates a page in the user's most recent editable workspace, stores `chat_import_records`). The UI does not call it; the UI uses `/pages/:id/import-ai-chat`, which writes `import_records`. **Bug:** two replay paths look up the page with `PageModel.findById(existingRecord._id)` instead of `existingRecord.pageId` (`integrations.service.ts:171` and `:219`), so replaying an already-imported chat returns `404 PAGE_NOT_FOUND`. There are no tests for the integrations module. |
| `versions` rename/manage UI etc. | Covered above; no UI exists for any version route. |
| Sharing "show who has access" endpoint | Not present. Share-link management returns only active links; workspace members are listed via the members endpoint. |
| Search is full-text indexed | Implementation is an in-memory regex scan over active page titles and up to 200 matching blocks, then sort/slice in memory. No Mongo text index, no cursor pagination. UI exists. |

---

## 3. Backend route inventory (and UI status before Phase 0)

Base prefix: `/api/v1`. "UI" = exists in `apps/web` before this Phase 0 branch; Phase 0 only adds a route table and placeholder views.

### 3.1 Health & readiness

| Method | Path | Auth | UI | Notes |
| :--- | :--- | :--- | :--- | :--- |
| GET | `/health`, `/health/live`, `/health/ready` (also under `/api/v1/health`, `/api/v1/ready`, root `/ready`) | public | No (not user-facing) | Liveness/readiness envelopes. |
| POST | `/auth/register` | public | **Yes** | Auth form. |
| POST | `/auth/login` | public | **Yes** | Auth form. |
| POST | `/auth/refresh` | cookie + trusted origin | **Yes** | Silent refresh in `api.ts`. |
| POST | `/auth/logout` | cookie + trusted origin | **Yes** | Sign out. |
| POST | `/auth/logout-all` | bearer + trusted origin | No | Not exposed in UI. |
| GET | `/auth/sessions` | bearer | No | Not exposed in UI. |
| DELETE | `/auth/sessions/:sessionId` | bearer | No | Not exposed in UI. |
| GET | `/auth/me` | bearer | No | Session user comes from refresh/login. |
| GET/PATCH | `/users/me` | bearer | No | Profile editing absent. |
| GET | `/users/search` | bearer (strict limiter) | No | Would power member picker / mentions. |

### 3.2 Workspaces & members

| Method | Path | Permissions | UI |
| :--- | :--- | :--- | :--- |
| POST | `/workspaces` | authenticated | **Partial** (auto-creates first workspace only; no manual create dialog) |
| GET | `/workspaces` | authenticated | **Yes** (workspace selector) |
| GET | `/workspaces/:id` | member+ | **Yes** (via page open / selector) |
| PATCH | `/workspaces/:id` | admin/owner | No (settings page absent) |
| DELETE | `/workspaces/:id` | owner | No |
| GET | `/workspaces/:id/members` | member+ | **Yes** (Members page) |
| POST | `/workspaces/:id/members` | owner/admin | **Yes** (Members page) |
| PATCH | `/workspaces/:id/members/:userId` | owner/admin rules | No (role change UI absent) |
| DELETE | `/workspaces/:id/members/:userId` | owner/admin or self | No |

### 3.3 Pages, blocks, search

| Method | Path | Permissions | UI |
| :--- | :--- | :--- | :--- |
| GET | `/workspaces/:wId/pages` | member+ | No (sidebar uses page-tree) |
| GET | `/workspaces/:wId/page-tree` | member+ | **Yes** |
| POST | `/workspaces/:wId/pages` | member+ | **Yes** |
| GET | `/pages/:id` | member+ | **Yes** |
| PATCH | `/pages/:id` | member+ | **Partial** (title only; icon/cover/reorder/parent absent) |
| DELETE | `/pages/:id` | member+ | **Yes** ("Move to trash") |
| POST | `/pages/:id/restore` | member+ | No |
| GET | `/pages/:id/blocks` | member+ | **Yes** (both editors) |
| POST | `/pages/:id/blocks` | member+ | **Yes** (LegacyEditor) |
| GET | `/pages/:id/blocks/capabilities` | member+ | **Yes** (editor mode probe) |
| POST | `/pages/:id/blocks/batch` | member+ (replica set required) | **Yes** (RichNoteEditor) |
| PATCH | `/blocks/:id` | member+ | **Yes** (LegacyEditor) |
| POST | `/blocks/:id/move` | member+ | No (rich editor reorders via batch) |
| DELETE | `/blocks/:id` | member+ | **Yes** (LegacyEditor) |
| GET | `/workspaces/:id/search` | member+ | **Yes** (Ctrl/Cmd+K dialog) |

### 3.4 Backend-only modules (no UI)

| Method | Path | Notes |
| :--- | :--- | :--- |
| GET/POST | `/blocks/:id/comments` | Flat comment list/create. `@mention` and block-author notifications. `server:comment_created`. |
| PATCH | `/comments/:id` | Author can edit text; member+ can set `isResolved`. `server:comment_updated`. |
| DELETE | `/comments/:id` | Author, admin, or owner. `server:comment_deleted`. |
| POST/GET | `/pages/:id/share-links` | admin/owner only. Token is 192-bit opaque, stored plaintext. |
| GET | `/share-links/:token` | Public links: anonymous read-only `{ share, page, blocks }`; private links require bearer + membership; expired -> `410 SHARE_LINK_EXPIRED`. |
| DELETE | `/share-links/:id` | admin/owner. |
| GET/POST | `/pages/:id/versions` | List (paginated) and create manual snapshot. `title` optional at creation only. |
| GET | `/versions/:id` | Snapshot detail incl. `blocksData`. |
| POST | `/pages/:id/versions/:vId/restore` | member+; mutates blocks, broadcasts `server:block_applied` + `server:version_restored`; does **not** snapshot current state first. |
| GET | `/pages/:id/export` | `?format=markdown` (text/markdown attachment) or `?format=json` (default). |
| GET | `/notifications` | `?page=&limit=&unreadOnly=true/false`; `meta.unreadCount`. |
| PATCH | `/notifications/:id/read` | Self only. |
| POST | `/notifications/read-all` | Self only. |
| GET/POST | `/workspaces/:wId/databases` | list/create database (name, description, icon, coverUrl). |
| GET/PATCH/DELETE | `/databases/:id` | GET returns `{ database, rows, views }` (rows in-memory paginated, no meta). PATCH updates name/description/icon/cover. DELETE soft-deletes database, rows, views. |
| POST | `/databases/:id/rows` | Creates row (`properties`, optional `pageId`); orderKey appends `0`. |
| PATCH/DELETE | `/databases/:id/rows/:rowId` | Update properties/orderKey; soft delete. No reorder/duplicate endpoints. |
| POST | `/databases/:id/views` | Create view (`name`, `type`, untyped `config`). |
| PATCH/DELETE | `/databases/:id/views/:viewId` | Update name/type/config; soft delete. |
| POST | `/integrations/chats/import` | Structured chat sync; creates a page automatically; idempotent by `(userId, source, externalChatId)`; replay bug noted above. |
| POST | `/pages/:id/import-ai-chat` | Raw ChatGPT/Claude/Gemini export parsing; UI uses this. |
| POST | `/pages/:id/import-markdown` | Markdown parsing; UI uses this. |

### 3.5 Realtime surfaces

- **Socket.IO** (authenticated handshake): rooms `workspace:<id>`, `page:<id>`, `user:<id>`; client events `client:join_page`, `client:leave_page`, `client:join_workspace`, `client:leave_workspace`, `client:reauth`, `client:cursor_move`, `client:block_op`; server events include presence/user join/leave/cursor, `server:block_applied`, `server:block_rejected`, `server:error`, `server:permission_revoked`, page/workspace/member events, plus undocumented-in-protocol `server:notification`, `server:comment_created/updated/deleted`, `server:version_restored`. Web app consumes page/workspace block/presence/revocation events only (not comment/notification/version events yet).
- **Yjs WebSocket** `/yjs/<room>` (`ws`, not Socket.IO): used by `YjsCursorOverlay` for mouse awareness only. **No authentication or authorization on upgrade; room name is arbitrary and created on demand; awareness user fields are client-supplied.** `yjs-server.test.ts` only covers happy-path two-client sync.

---

## 4. Documentation and contract drift

### 4.1 Stale architecture/process docs (vanilla-frontend era)

- `docs/ARCHITECTURE.md`, `docs/REPOSITORY_STRUCTURE.md`, `CONTRIBUTING.md`, `docs/planning/FRONTEND_UPGRADE_BACKLOG.md`, `CONOTE_MASTER_DOCUMENTATION.md` still describe a vanilla JS/HTML/CSS frontend, `store.js`, and `src/styles/tokens.css`. None of those paths exist; the app is React 18 + Vite with `styles.css` and `richNote.css`.
- `docs/planning/ROADMAP.md` and `CONOTE_MASTER_DOCUMENTATION.md` show Phase 1-5 work as unstarted or "current", even though backend Stages 1-5 (auth/workspaces, pages, blocks, realtime, comments, sharing, versions, search, imports, exports, notifications) are implemented and tested.
- `README.md` says comments/notifications/shares/versions/exports have no dedicated web views (true) and accurately lists React; most other repo docs are stale.
- `AGENTS.md` frontend rule was the only one fixed in `docs(agents)` per the brief. The `D:\Hackathons\CoNote` path reference remains (actual checkout is `D:\Web Project\CoNote`).

### 4.2 Contracts and docs missing implemented surface

- `docs/contracts/API_CONTRACT.md` omits: `/auth/sessions` endpoints, `/users/*`, `/workspaces/:wId/databases`, all `/databases/*` routes, `/integrations/chats/import`, `/pages/:id/blocks/batch` and `/blocks/capabilities`, and the exports section.
- `docs/contracts/openapi.yaml` has no entries for the databases module or the integrations route (confirmed by substring search).
- `docs/contracts/REALTIME_PROTOCOL.md` omits `server:notification`, `server:comment_created`, `server:comment_updated`, `server:comment_deleted`, `server:version_restored`, the `/yjs/<room>` WebSocket endpoint and its protocol/auth state, and the `client:reauth`-related event payloads partially (some are present; the comment/notification/version events are not). `docs/backend/FRONTEND_INTEGRATION_GUIDE.md` documents comment/version/notification events, so the two docs disagree.
- `docs/DATA_MODEL.md` says 10 collections. Actual models define 17 collections: `users`, `sessions`, `refresh_tokens`, `workspaces`, `workspace_memberships`, `pages`, `blocks`, `block_batch_receipts`, `comments`, `shares`, `version_snapshots`, `notifications`, `import_records`, `chat_import_records`, `databases`, `database_rows`, `database_views`. Undocumented fields include `pages.blockEditRevision`, `blocks.isDeleted/deletedAt`, `comments.workspaceId`, `version_snapshots.workspaceId/isAutomatic`, `notifications.workspaceId`, `shares.workspaceId/updatedAt`. The whole databases schema is undocumented.
- `docs/contracts/BLOCK_MODEL.md` describes the 11 types but not `inlineMarks`/`BlockFontEnum`, `isDeleted`/`deletedAt`, the batch edit contract, or the `expectedVersion=0` insert rule exactly as implemented.
- Design tokens differ from the brief's §6 sample palette. Live tokens in `apps/web/src/styles.css`: `--paper #fbf7f0`, `--sheet #fffcf7`, `--ink #25211e`, `--accent #9f351f` (rust), `--teal #315d4a`, `--rail #28231f`. The brief's `#f3ecdc`, `#ff5b36`, `#dbf26b`, `#a58bf2` and a separate `tokens.css` do not exist. Per §6 ("check styles.css ... reuse them"), remaining phases will use the live tokens.
- `docs/DEPLOYMENT.md` and `render.yaml` describe the single-instance API with `/yjs/<pageId>` on the same port (accurate), but do not mention that the Yjs endpoint is unauthenticated.

### 4.3 Tests gaps to fill

- No tests for the databases module or the integrations module.
- Comments/notifications/share-links/versions/search/exports/imports are covered by `integration/stage5.integration.test.ts` (5 tests) rather than dedicated unit suites. Add per-endpoint tests (including permission denials) when extending them.
- Web tests cover the pure editor/sync/draft/API logic only; no DOM/component tests (no jsdom/testing-library installed). Route table and toast queue tests were added in Phase 0.

---

## 5. Bugs / risks found during recon

1. **Chat integration replay 404** — `apps/api/src/modules/integrations/integrations.service.ts:171` and `:219` pass `existingRecord._id` to `PageModel.findById`; should be `existingRecord.pageId`. Any replay of an imported chat fails with `404 PAGE_NOT_FOUND`. (Unfixed in Phase 0; belongs to Phase 6 chat-import work.)
2. **Unauthenticated Yjs WebSocket** — `attachYjsServer` accepts any `/yjs/<anything>` upgrade with no JWT/session or workspace check, creates rooms on demand, and trusts client-supplied awareness identity. This is a presence-spoofing / resource-abuse risk. Fix in Phase 1 or Phase 7 (add token/membership verification or disable the endpoint; do not break the cursor overlay).
3. **Share-link permissions are metadata only** — brief expects `comment`/`edit` share links to act; backend/docs say public links are read-only. Needs a product decision before Phase 2.
4. **Restore does not pre-snapshot** — destructive restore overwrites current blocks without saving the current state as a snapshot. Also no per-page snapshot retention cap despite M0's 512 MB limit. Add in Phase 1 version work.
5. **Database duplicate slug** — `createDatabase` derives a slug and inserts; a duplicate slug within a workspace throws a raw duplicate-key error (likely 500). Handle during Phase 3.
6. **Database `viewId` ignored and in-memory pagination** — Phase 3 needs real query/filter/pagination design.
7. **No trash API** — Phase 2 needs new endpoints before UI.
8. **`render.yaml` cookie configuration** — `COOKIE_SAMESITE=none` + `COOKIE_ALLOW_SAMESITE_NONE=true` is set for a deployment the brief describes as sibling subdomains (`app.<domain>` / `api.<domain>`), which are same-site. `SameSite=Lax` is sufficient and safer; recommend changing `render.yaml`/`DEPLOYMENT.md` to `lax` (leave `COOKIE_ALLOW_SAMESITE_NONE=false`). Not changed in Phase 0.
9. **Missing email/invite notifications for pending invites** — invites only work for already-registered users (`USER_NOT_FOUND` otherwise); no invite token/email flow. Phase 5 member polish should account for this.
10. **npm audit** — 16 vulnerabilities (4 critical) in the current tree; address in Phase 7 (or sooner if any are runtime-exploitable).

---

## 6. Proposed ordering adjustments for remaining phases

1. **Phase 1 (collaboration core)**
   - Start with contracts + backend extensions: comment replies (`parentId`/root threading) and reply notifications, version rename, pre-restore snapshot, retention cap, and auth-gated Yjs endpoint. Then build comments UI, notifications UI (bell + page), and version history UI.
   - Retention policy proposal: keep the newest N manual/automatic snapshots per page and thin older automatic snapshots to one per day (e.g., 50 total per page, or manual unlimited with a workspace cap). Needs approval on numbers.
2. **Phase 2 (sharing, public, trash, export)**
   - Add trash backend endpoints first: list trashed pages/databases, restore (exists for pages), permanent delete (admin/owner), and a purge policy. Because Render free tier has no workers/cron and the API sleeps, prefer user-initiated "Delete forever" / "Empty trash" plus a lazy purge on trash access over a background job; document the 30-day recovery target and the lazy-purge caveat.
   - Public view: implement read-only `/s/:token` using the existing `GET /share-links/:token`. If the please-confirm decision is to support anonymous comment/edit, that requires new backend auth semantics; otherwise logged-in users see read-only and get an explanatory message.
   - Add duplicate-page endpoint (with subtree option) if still desired — it does not exist today.
3. **Phase 3 (databases)**
   - This is the largest backend extension. Order: contracts (property definitions + typed cell values + view config with filters/sorts/group + cursor pagination meta) -> models/indexes -> service endpoints + negative tests + realtime events -> UI table view -> kanban/calendar/gallery/list -> chart (SVG) -> CSV import/export -> seed "Tasks" and "Reading list".
   - Reuse existing pages/blocks for row detail pages (`DatabaseRow.pageId` already exists).
4. **Phase 4 (editor)**
   - Note that standalone MongoDB falls back to `LegacyEditor`, which only knows the 11 existing block types. Decide whether new blocks are rich-editor-only (LegacyEditor remains read-only or limited) or kept in parity. Recommend rich-editor-first with LegacyEditor hidden/read-only for unsupported types, since production uses Atlas (replica set) and `RichNoteEditor` requires atomic batch edits.
   - Every new block requires updates to `BlockTypeEnum`, `BlockPropertiesSchema`, `noteSchema`, `toNoteDocument`/`fromNoteDocument`, batch validation, Markdown parser/exporter, search snippets, and `BLOCK_MODEL.md`.
5. **Phase 5-7** as written, with the audit items above.

---

## 7. Questions / decisions needed before the next phase

1. **Share-link permissions:** Keep public share links strictly read-only (recommended; matches current backend/docs/security) or add anonymous comment/edit sessions?
2. **Comments:** Approve adding threaded replies (`parentId`) and notifications to thread participants in Phase 1?
3. **Version retention:** Approve a per-page cap (e.g., last 50 snapshots, keep one automatic per day beyond the newest 10) with pre-restore snapshots? Any preferred numbers?
4. **Trash purge:** Approve lazy purge on trash access + explicit "Delete forever"/"Empty trash" (no background worker/cron on Render free tier)?
5. **Storage (Phase 4):** Approve a `StorageProvider` interface with a MongoDB GridFS implementation, 5 MB per-file cap, image/PDF/text MIME allowlist, and auth-checked download route (with documented S3/Cloudinary swap path)?
6. **Charts (Phase 3):** Approve a hand-rolled SVG chart implementation (no new dependency) rather than adding a chart library?
7. **Date picker (Phase 3):** Approve native date inputs plus a small custom popover for ranges (no new dependency)?
8. **AI (Phase 6):** Confirm default non-LLM extractive "Key takeaways"/study tools; if optional LLM is wanted, which provider/API key env var?
9. **LegacyEditor policy (Phase 4):** Confirm rich-editor-first with new blocks unsupported in the standalone fallback?
10. **Cookie config:** Approve changing `render.yaml` and `DEPLOYMENT.md` to `COOKIE_SAMESITE=lax` (and disabling `COOKIE_ALLOW_SAMESITE_NONE`) for the sibling-subdomain deployment? Not changed yet.
11. **Playwright:** Do not add without explicit approval; confirm skipping or deferring it to Phase 7.
12. **Integrations replay bug:** Fix as part of Phase 6 chat-import work (small standalone fix earlier is also fine if you prefer).

---

## 8. Phase 0 deliverables completed in this branch

- `docs(agents)` commit updating the outdated frontend rule in `AGENTS.md`.
- `feat(web)` hash route table (`apps/web/src/route.ts`, `route.test.ts`) covering `/`, `/p/:id`, `/db/:id`, `/db/:id/v/:viewId`, `/import`, `/members`, `/trash`, `/notifications`, `/settings`, public `/s/:token`, plus 404 fallback; wired into `App.tsx` with the existing unsaved-changes guard, a public-share signed-out branch, and placeholder views for routes whose features arrive in later phases.
- `feat(web)` global app shell: `ToastProvider`/`useToast` with capped aria-live stack (`toastQueue.ts` + tests), `ErrorBoundary`, `Skeleton`, `EmptyState` (`appShell.tsx`), styles in `styles.css`, reduced-motion handling for skeletons, and existing loading/empty states migrated where it fit.

---

## Current-branch recheck (2026-12-20)

The original Phase 0 report above was written against an earlier checkout. Current source of truth: local `final-features` tracking `origin/final-features` at `83df345`. The untracked `.commandcode/` directory was left untouched; `.env` was not read or staged.

### Baseline

- `AGENTS.md` already has the requested React 18 + TypeScript + Vite architecture rule; no duplicate change was needed.
- `npm ci`: passed (329 packages installed). The first sandboxed run hit an npm cache/log failure; the install succeeded with normal cache/registry access.
- `npm run build`: passed. Vite printed removable PURE-comment warnings from installed Zod source. Main JS is about 396 kB uncompressed; database/editor/KaTeX are split into chunks.
- `npm run typecheck`: passed after `npm run build` generated current contract declarations. Running typecheck first fails because it reads stale `packages/contracts/dist`; consider making typecheck build contracts first.
- `npm test`: passed, 117 API and 44 web tests (161 total).
- Integration tests were not run: `mongod` resolves to a local mock wrapper, not a MongoDB server binary, and Docker's daemon pipe is inaccessible in this sandbox. Replica-set integration remains unverified here.

### Phase 4 verification

The claim that Phase 4 is implemented is supported by `docs/features/PHASE_4_EDITOR.md`, commits, contracts, and code. Delivered surface includes rich editing with legacy fallback, toggle/table/image/file/bookmark/embed/equation/columns/page-link/TOC/database-view blocks, GridFS uploads (5 MiB limit), links/backlinks, Markdown round-trips, block actions/list indentation, and locally bundled KaTeX. It is implemented but pending integration and two-browser/manual accessibility verification. The feature note does not prove full coverage of collaborative undo/redo, rich HTML paste, inline equation/date UX, or the keyboard/screen-reader/responsive audit.

### Current API route families and web coverage

Base prefix is `/api/v1`; route mounts are in `apps/api/src/app.ts`.

| Route family | Methods and route suffixes | UI coverage |
|---|---|---|
| Health | `GET /health/*`, `/api/v1/health/*`, `/api/v1/ready` | Operational only |
| Auth | `POST /auth/register`, `/login`, `/refresh`, `/logout`, `/logout-all`; `GET /auth/me`, `/sessions`; `DELETE /auth/sessions/:sessionId` | Auth flow yes; session list/revoke and logout-all no |
| Users | `GET/PATCH /users/me` | Profile settings absent |
| Workspace/members | Workspace `POST/GET /workspaces`, `GET/PATCH/DELETE /workspaces/:id`; members `GET/POST /workspaces/:id/members`, `PATCH/DELETE /workspaces/:id/members/:userId` | Switch/create and members list/invite/remove; workspace settings and role-change UI incomplete |
| Pages | `GET/POST /workspaces/:id/pages`, `GET /workspaces/:id/page-tree`; `GET/PATCH/DELETE /pages/:id`; `POST /pages/:id/restore`, `/duplicate`; `GET /pages/:id/access`, `/backlinks` | Core tree/page, duplicate, access/share, backlinks yes; icon/cover, favorites/recents, tree drag/reorder absent |
| Blocks/files | `GET/POST /pages/:id/blocks`, `GET /pages/:id/blocks/capabilities`, `POST /pages/:id/blocks/batch`; `PATCH/DELETE /blocks/:id`, `POST /blocks/:id/move`; `POST /pages/:id/files`, `GET /pages/:id/files/:fileId` | Rich/legacy editor and attachment controls |
| Collaboration | `POST /pages/:id/yjs-ticket`; `GET/POST /blocks/:id/comments`; `GET /pages/:id/comments`; `GET /workspaces/:id/comments/unresolved-counts`; `PATCH/DELETE /comments/:id` | Comments, mentions, counts and live UI |
| History/export/import | Page versions `GET/POST /pages/:id/versions`, `GET /versions/:id`, `PATCH /versions/:id`, restore `POST /pages/:id/versions/:versionId/restore`; `GET /pages/:id/export`; `POST /pages/:id/import-ai-chat`, `/import-markdown` | UI exists for all; export is Markdown/JSON and print-to-PDF |
| Sharing/trash | Share links `POST/GET /pages/:id/share-links`, `GET /pages/:id/access`, `GET /share-links/:token`, `DELETE /share-links/:id`, `POST /share-links/:token/duplicate`; trash `GET /workspaces/:id/trash`, `DELETE /pages/:id/permanent`, `DELETE /workspaces/:id/trash` | Share/public read-only/duplicate/trash UI exists |
| Notifications/search | Notifications `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`; search `GET /workspaces/:id/search` | Bell/full notifications page and search dialog |
| Databases | Workspace `GET/POST /workspaces/:id/databases`; `GET/PATCH/DELETE /databases/:id`; `GET /databases/:id/rows/:rowId`; `POST /databases/:id/restore`; `DELETE /databases/:id/permanent`; rows `POST /databases/:id/rows`, `PATCH/DELETE /databases/:id/rows/:rowId`; views `POST /databases/:id/views`, `PATCH/DELETE /databases/:id/views/:viewId` | Typed properties and table/board/calendar/gallery/list/chart, filters/sorts/grouping, row pages and client-side CSV import/export UI present. API emits `server:database_updated`; row/database mutations check versions. Integration tests exist in `apps/api/src/integration/databases.integration.test.ts`; confirm this suite and docs during Phase 7. Relation/rollup/templates are stretch work. |
| Chat integration | `POST /integrations/chats/import` | No; current Import UI uses page-scoped import endpoints |

Socket.IO is active for collaboration, comments, versions, page/workspace changes, trash and notifications. `/yjs/<pageId>` is ticket-authenticated awareness/cursor state, not document CRDT sync.

### Remaining stages

- **Phase 5:** favorites/recents; page icon/cover/full-width/font/last editor; page-tree drag/reorder and persisted collapse; breadcrumbs; workspace templates; command palette actions and shortcut help; dark mode; profile/workspace/member settings; pending invite lifecycle; onboarding. `/settings` is currently a routed placeholder. Existing-account-only invites have no email/token lifecycle.
- **Phase 6:** imported-content provenance/transcript/review/dedupe and real provider fixtures; Notion/Markdown ZIP import/report; extractive key takeaways and study tools; activity log; offline PWA. Keep any LLM off by default and defer provider choice.
- **Phase 7:** complete authorization matrix and denied-path tests; upload/share abuse tests; XSS/CSP review; accessibility/phone checks; large-page/database performance and index review; final error/empty states; changelog, README and screenshot checklist; deployment/docs reconciliation. `docs/security/STAGE5_AUDIT.md` is not proof this branch has a release-complete audit.

### Drift and recommended ordering

- `CONTRIBUTING.md`, `CONOTE_MASTER_DOCUMENTATION.md`, `docs/ARCHITECTURE.md`, `docs/REPOSITORY_STRUCTURE.md`, `docs/planning/FRONTEND_UPGRADE_BACKLOG.md` and early sections of `ROADMAP.md` still describe the retired vanilla client or pre-feature stages. Phase feature notes are newer.
- The brief's `SameSite=None` mismatch is already fixed in both `render.yaml` and `docs/deployment/DEPLOYMENT.md` (`lax`, allow-none false). Sibling subdomains still need to be same-site and `CLIENT_ORIGIN` exact.
- Recommended implementation order: Phase 5 settings/navigation and page/workspace polish; Phase 6 import provenance, activity, offline shell and non-LLM study tools; Phase 7 security/accessibility/performance/docs. Use existing controls/tokens and SVG charts; avoid dependencies. Defer Playwright absent approval. Start each phase branch from the preceding phase, with `feature/phase-5-polish` created from `final-features`; do not push.

### `final-features` follow-up (2026-12-20)

The active branch remains `final-features` as requested. Settings, member management, dark theme, command-palette actions, page icon/cover controls, local sidebar preferences, shortcut help, extractive takeaways, page width/font preferences, breadcrumbs with sibling navigation, built-in templates, pasted-transcript selection, page import provenance, a shell-only installable PWA, and Vercel CSP/security headers are implemented. Client display/navigation preferences do not sync between devices; the PWA does not cache private page data. `docs/features/PHASE_5_7_STATUS.md` is the current delivery record; it distinguishes delivered work from outstanding Phase 5–7 requirements. The most recent verified full suite passed typecheck, tests (117 API, 65 web), and build. The replica-set integration suite passed 46 tests across 10 files, including import provenance pagination and permission checks. Browser walkthroughs, deployed CSP connectivity checks, two-session verification, and Phase 7 audits remain outstanding.

The earlier integration limitation above described the initial Phase 0 environment only. On 2026-12-20, `npm run test:integration` passed against a temporary local MongoDB 7 replica set (46 tests across 10 files). The temporary container was stopped afterward.
