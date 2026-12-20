# Technical Contract: REST API Specification

## 1. General API Conventions

- **Base URL Prefix**: `/api/v1`
- **Request / Response Format**: All requests and responses use `Content-Type: application/json; charset=utf-8` (unless performing multipart file uploads for imports).
- **Authentication**: Bearer token via HTTP Header:
  ```http
  Authorization: Bearer <jwt_access_token>
  ```
- **Standard Success Response Envelope**:
  ```json
  {
    "success": true,
    "data": { ... },
    "meta": { ... }
  }
  ```
- **Standard Error Response Envelope**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Human-readable explanation",
      "details": [
        {
          "field": "title",
          "message": "Title must be at least 1 character"
        }
      ],
      "timestamp": "2026-10-13T03:30:00.000Z",
      "path": "/api/v1/workspaces"
    }
  }
  ```
- **Pagination Conventions**:
  - Query parameters: `?page=1&limit=20` (maximum limit: 100).
  - Metadata envelope:
    ```json
    "meta": {
      "page": 1,
      "limit": 20,
      "total": 45,
      "totalPages": 3,
      "hasMore": true
    }
    ```

---

## 2. Endpoint Groups Catalog

### 2.1 System & Health
- `GET /health`: Quick root liveness probe.
- `GET /api/v1/health`: Detailed API service status.

### 2.2 Authentication & User Profile
- `POST /api/v1/auth/register`: Create user account (`email`, `password`, `fullName`); returns `{ user, accessToken }` and sets `HttpOnly` `conote_refresh_token` cookie.
- `POST /api/v1/auth/login`: Authenticate; returns `{ user, accessToken }` and sets `HttpOnly` `conote_refresh_token` cookie.
- `POST /api/v1/auth/logout`: Invalidate current session using `conote_refresh_token` cookie and clear cookie (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`, else `403 CSRF_ORIGIN_MISMATCH`).
- `POST /api/v1/auth/logout-all`: Revoke all active sessions for authenticated user and clear cookie (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`).
- `POST /api/v1/auth/refresh`: Rotate `conote_refresh_token` cookie and return `{ user, accessToken }` (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`, else `403 CSRF_ORIGIN_MISMATCH`).
- `GET /api/v1/auth/me`: Get authenticated user profile.
- `PATCH /api/v1/users/me`: Update display name or preferences.

#### Frontend Auth Integration
- Include `credentials: 'include'` on `/api/v1/auth/*` `fetch()` calls so the browser sends/receives the `conote_refresh_token` cookie.
- Do not store refresh tokens in JavaScript or `localStorage`; keep the short-lived `accessToken` in memory.
- On `401` from an API call, call `POST /api/v1/auth/refresh` once and retry the request; if refresh fails, redirect to login.

### 2.3 Workspaces & Memberships
- `POST /api/v1/workspaces`: Create a new workspace (`name`, `slug`).
- `GET /api/v1/workspaces`: List workspaces the authenticated user belongs to.
- `GET /api/v1/workspaces/:id`: Retrieve workspace details.
- `PATCH /api/v1/workspaces/:id`: Update workspace settings (Admin/Owner only).
- `DELETE /api/v1/workspaces/:id`: Soft-delete or archive workspace (Owner only).
- `GET /api/v1/workspaces/:id/members`: List workspace members and roles.
- `POST /api/v1/workspaces/:id/members`: Invite user to workspace (`email`, `role`).
- `PATCH /api/v1/workspaces/:id/members/:userId`: Change member role.
- `DELETE /api/v1/workspaces/:id/members/:userId`: Remove user from workspace.

### 2.4 Hierarchical Pages
- `GET /api/v1/workspaces/:wId/pages`: Flat paginated list of workspace pages.
- `GET /api/v1/workspaces/:wId/page-tree`: Hierarchical nested tree of pages for navigation.
- `POST /api/v1/workspaces/:wId/pages`: Create page (`title`, `parentPageId`, `icon`).
- `GET /api/v1/pages/:id`: Retrieve page metadata.
- `PATCH /api/v1/pages/:id`: Update page (`title`, `icon`, `coverUrl`, `parentPageId`).
- `DELETE /api/v1/pages/:id`: Soft delete page (and cascade to descendants).
- `POST /api/v1/pages/:id/restore`: Restore soft-deleted page from trash.
- `POST /api/v1/pages/:id/duplicate`: Duplicate a page (`{ includeChildren?: boolean, parentPageId?: string | null, title? }`, member+). Copies beside the original (or into `parentPageId`) with limits: 100 pages, 2,000 blocks, max nesting depth 8 (`400 DUPLICATE_LIMIT_EXCEEDED` / `MAX_PAGE_DEPTH_EXCEEDED`). Emits `server:page_created` per new page and returns `{ page, pagesCreated, blocksCreated }`.
- `DELETE /api/v1/pages/:id/permanent`: Permanently delete a trashed page subtree (owner/admin only; `400 PAGE_NOT_DELETED` if the page is active). Cascades blocks, comments, share links, versions, notifications, import records, chat import records, and batch receipts. Emits workspace `server:trash_updated`.

### 2.5 Block Management
- `GET /api/v1/pages/:id/blocks`: Fetch all blocks for a page sorted by `orderKey`.
- `POST /api/v1/pages/:id/blocks`: Create new block (`id`, `type`, `content`, `orderKey` or `afterBlockId`/`beforeBlockId`, `properties`); new blocks start at `version: 1`.
- `PATCH /api/v1/blocks/:id`: Update block content, type, or properties (`expectedVersion`, `type`, `content`, `properties`; returns `409 VERSION_CONFLICT` with `details: { currentVersion, currentBlock }` on mismatch).
- `DELETE /api/v1/blocks/:id`: Soft-delete block (`expectedVersion` in JSON body or `?expectedVersion=` query).
- `POST /api/v1/blocks/:id/move`: Update block position (`expectedVersion` plus `orderKey` or `afterBlockId`/`beforeBlockId`; returns `409 VERSION_CONFLICT` on mismatch).

### 2.6 Discussions & Comments
- `GET /api/v1/blocks/:id/comments`: Fetch all comments/replies for a block sorted chronologically (with populated `author` summary). Each comment DTO includes `parentId` (`null` for a thread root, root comment ID for a reply) and structured `mentions` (user ID array).
- `POST /api/v1/blocks/:id/comments`: Add a root comment or a one-level reply (`{ content, parentId?, mentions? }`; content 1..2000 chars, up to 20 mention IDs). Replying to a reply attaches the new comment to the thread root (`parentId` in the response is always the root ID). Every mention ID is validated as a member of the workspace (`400 INVALID_MENTIONS` otherwise). Member+ only (`403` for guests). Emits `server:comment_created` to `page:<pageId>` and broadcasts updated counts to `workspace:<workspaceId>`.
  - Notifications: explicit `mentions` receive `mention` notifications; thread participants (root author, block author, reply authors) receive `comment` notifications for replies. Per event, recipients are deduped, the actor is never notified, mentioned recipients are skipped for comment notifications, and fan-out is capped at 50 recipients.
- `PATCH /api/v1/comments/:id`: Edit comment text (`content`, author only) and/or toggle `isResolved` (`member+`; applies to the given comment, normally the thread root); emits `server:comment_updated` and, when resolution changes, updated unresolved counts.
- `DELETE /api/v1/comments/:id`: Delete comment message (author or `admin`/`owner`). Deleting a thread root deletes its replies as well; emits `server:comment_deleted` per removed comment and updated counts.
- `GET /api/v1/pages/:id/comments?includeResolved=true|false`: List all comments for a page (threaded, ordered by creation time), including resolved threads unless `includeResolved=false`. Response `meta` is `{ unresolvedThreads, total }`; `unresolvedThreads` counts open root comments. Any workspace member including guests may read.
- `GET /api/v1/workspaces/:id/comments/unresolved-counts`: Return a `{ [pageId]: unresolvedThreads }` map for the workspace (open root comments only), used for sidebar/page badges.

### 2.7 Sharing & Access Links
- **Two modes only:** public read-only (`isPublic: true`) and workspace members only (`isPublic: false`). The web UI creates only `view` links. `permission` (`view | comment | edit`) is accepted for backwards compatibility but is **reserved and ignored** — stored `comment`/`edit` values never grant anonymous or cross-workspace writes. All comments, block mutations, and Socket.IO room joins/writes require an authenticated workspace member.
- `POST /api/v1/pages/:id/share-links`: Generate share link (`{ permission?: 'view' | 'comment' | 'edit' (reserved), isPublic?, expiresAt? }`, `admin`/`owner` only). Emits workspace `server:share_links_updated { workspaceId, pageId }`.
- `GET /api/v1/pages/:id/share-links`: List active (non-expired) share links for a page (`admin`/`owner` only).
- `GET /api/v1/pages/:id/access`: Return page access data for the share dialog (`admin`/`owner` only; members/guests get `403`): `{ pageId, workspaceId, members: [{ userId, fullName, email, avatarUrl, color, role }], shareLinks: ShareLink[] }`.
- `GET /api/v1/share-links/:token`: Retrieve `{ share, page, blocks }` via share token. Public links allow anonymous access; private links require Bearer JWT + workspace membership (`401 UNAUTHORIZED`/`403`); expired links return `410 SHARE_LINK_EXPIRED`; revoked/unknown tokens return `404 SHARE_LINK_NOT_FOUND`. Token lookups are rate-limited per IP (`SHARE_LINK_RATE_LIMIT_*`, default 60 requests / 15 minutes).
- `POST /api/v1/share-links/:token/duplicate`: Authenticated user duplicates the shared page into a target workspace (`{ workspaceId }`, edit access required in target; private links additionally require source workspace membership). Returns `{ page, pagesCreated: 1, blocksCreated }` and emits `server:page_created` in the target workspace; expired links return `410`, duplicate limits apply.
- `DELETE /api/v1/share-links/:id`: Revoke share link (`admin`/`owner`). Emits workspace `server:share_links_updated`.

### 2.8 Version Snapshots & Restoration
- `GET /api/v1/pages/:id/versions`: List paginated snapshot metadata history (`?page=1&limit=20`). Summaries include `isAutomatic`, `isPreRestore`, and an optional hydrated `author` summary.
- `POST /api/v1/pages/:id/versions`: Create manual snapshot (`{ title? }`) of active blocks in `version_snapshots` (`isAutomatic: false`). Rejected with `409 VERSION_LIMIT_REACHED` when the page already has 100 manual/named versions.
- `GET /api/v1/versions/:id`: Retrieve snapshot metadata and serialized `blocksData` array (with optional `author`).
- `PATCH /api/v1/versions/:id`: Rename/named a snapshot (`{ title }`, 1..200 chars, member+). Naming an automatic snapshot exempts it from automatic pruning but counts toward the 100 manual/named cap; renaming an unnamed automatic snapshot when the cap is already reached returns `409 VERSION_LIMIT_REACHED`. Emits `server:version_updated`.
- `POST /api/v1/pages/:id/versions/:vId/restore`: Restore page blocks to target snapshot (`member+`, incrementing existing block versions, recreating missing blocks, soft-deleting removed blocks, and broadcasting `server:block_applied` + `server:version_restored`). Before mutating blocks, the server saves a pre-restore snapshot (`isAutomatic: false`, `isPreRestore: true`, `title: null`) of the current page. `server:version_restored` includes `{ pageId, versionId, versionNumber, actorId }`.
- **Retention policy:** Automatic snapshots are pruned after every snapshot creation. Candidates are snapshots with `isAutomatic: true`, `title: null`, and `isPreRestore: false`. The newest 10 automatic snapshots are kept unconditionally; beyond the newest 10, at most one automatic snapshot per UTC calendar day is kept; only the newest 50 automatic snapshots are considered (older automatic snapshots are deleted). Pre-restore snapshots are capped separately: the newest 10 pre-restore snapshots per page are kept and older pre-restore snapshots are pruned. Manual snapshots (`isAutomatic: false`, `isPreRestore: false`) and named versions (`title != null`) are not automatically pruned but are capped at **100 per page**; creating a manual snapshot or naming an automatic snapshot beyond that cap is rejected with `409 VERSION_LIMIT_REACHED` (the history dialog explains the limit). Pruning is bounded and idempotent.

### 2.9 Search & Discovery
- `GET /api/v1/workspaces/:id/search?q=:query`: Search non-deleted page titles and active block content within workspace `:id` (`?q=...&type=all|pages|blocks&page=1&limit=20`).

### 2.10 AI & File Imports
- Body limits: Global JSON/urlencoded bodies are capped at `1 MB`; import routes allow up to `5 MB` (`MAX_IMPORT_FILE_SIZE_BYTES`) and return `413 PAYLOAD_TOO_LARGE` when exceeded.
- `POST /api/v1/pages/:id/import-ai-chat`: Import ChatGPT, Claude, or Gemini JSON export (`multipart/form-data`, raw JSON export, or `{ sourceType?, fileName?, data }`), converting turns into sanitized `callout` and Markdown blocks (`400 INVALID_IMPORT_PAYLOAD` on prototype-pollution keys/excessive depth, `400 INVALID_IMPORT_FORMAT` on unrecognized exports).
- `POST /api/v1/pages/:id/import-markdown`: Import `.md` content (`multipart/form-data`, `text/markdown`, `text/plain`, or JSON `{ content | markdown, fileName? }`) into sanitized CoNote blocks.
- `GET /api/v1/pages/:id/import-records?page=1&limit=20`: List recent import provenance records, newest first (1–100 per page). Requires page view access; guests can read, outsiders cannot. The response uses `data` for records and `meta` for standard pagination. Records expose source, filename, block count, importing user ID, and timestamp; original chat payloads are not retained.

### 2.11 Notifications
- `GET /api/v1/notifications`: List current user notifications (`?page=1&limit=20&unreadOnly=true|false`, `meta.unreadCount` included). Notification DTOs include `type` (`mention | comment | invite | permission_change`), `pageId`, `workspaceId`, optional `blockId`, optional `commentId`, `actorId`, `message`, `isRead`, and timestamps.
- `PATCH /api/v1/notifications/:id/read`: Mark single notification as read.
- `POST /api/v1/notifications/read-all`: Mark all unread notifications for the user as read.

### 2.12 Realtime Yjs Ticket
- `POST /api/v1/pages/:id/yjs-ticket`: Issue a single-use, in-memory ticket (`{ ticket, expiresAt }`) bound to the authenticated user and page, valid for ~30 seconds. Requires page view access (`guest+`); non-members get `403`, deleted pages `404`. The client passes the ticket as `?ticket=<ticket>` when opening `/yjs/<pageId>`. Tickets are single-use and never long-lived access tokens. The WebSocket upgrade re-checks page/workspace membership, derives awareness identity (`userId`, `name`, `color`) server-side, ignores client-supplied identity, caps connections per user (5), rooms per workspace (100), messages per frame (64 KB) and message rate (120 per 10 s), and closes sockets on permission revocation.

### 2.13 Trash & Lazy Purge
- `GET /api/v1/workspaces/:wId/trash?page=1&limit=20&q=`: List trashed root pages (paginated; each item is a `Page` plus `descendantCount`). Any workspace member including guests may read. Before listing, pages deleted more than 30 days ago are lazily purged in bounded, idempotent batches (50 pages per batch, up to 4 batches per call; `TRASH_PURGE_BATCH_SIZE` / `TRASH_PURGE_MAX_BATCHES`). Emits `server:trash_updated` when pages are purged.
- `DELETE /api/v1/pages/:id/permanent`: Permanently delete a trashed page subtree (owner/admin). See §2.4.
- `DELETE /api/v1/workspaces/:wId/trash`: Empty the workspace trash (owner/admin). Deletes trashed pages in bounded batches and returns `{ deletedPages, deletedBlocks, hasMore }`; repeat if `hasMore` is true. Emits `server:trash_updated`. Idempotent.
- Soft-deleted pages remain restorable via `POST /api/v1/pages/:id/restore` (member+). Databases join trash in Phase 3.

### 2.14 Export
- `GET /api/v1/pages/:id/export?format=markdown|json`: Export active page content (any workspace member including guests; `default=json`). Markdown returns sanitized `text/markdown` with an attachment filename; JSON returns the envelope `{ success: true, data: { page, blocks } }`. No server-side PDF: the web Page menu downloads Markdown/JSON and offers browser **Print / Save as PDF** via a print stylesheet.

## Database routes

Under /api/v1, GET or POST /workspaces/{id}/databases lists or creates databases. Use trash=true for deleted entries. GET /databases/{id} accepts viewId, limit (1–100), cursor or legacy page and returns database, rows, views, total and nextCursor. Omit viewId for unfiltered export. PATCH accepts changed metadata and the ordered columns array. DELETE moves the database to trash. POST /restore and DELETE /permanent act on a trashed database. Only admins and owners may purge.

POST /databases/{id}/rows accepts properties, optional pageId or duplicateId. GET /rows/{rowId} under that database returns database and row. PATCH merges properties, can move before beforeId (null appends), and requires expectedVersion. DELETE also requires expectedVersion in the JSON body. Stale writes return 409. POST /views and PATCH or DELETE /views/{viewId} manage shared views. Config uses mode and groups of rules with field, op and value. Writes require an active workspace and edit access.

## Editor resources

All routes require bearer authentication. POST /api/v1/pages/{id}/files accepts application/octet-stream up to 5 MiB from editors in active workspaces. The server checks signatures for PNG, JPEG, WebP, GIF and PDF, or validates UTF-8 text. Success returns 201 with id, mime and size. A size or quota failure returns 413, unsupported bytes return 415. GET /api/v1/pages/{id}/files/{fileId} checks page access and workspace ownership of the object, then streams an attachment with nosniff and private, no-store caching. The binary download is outside the JSON envelope.

GET /api/v1/pages/{id}/backlinks returns an array of active source page IDs and titles. Advanced blocks and marks use the existing create, update and batch routes.
