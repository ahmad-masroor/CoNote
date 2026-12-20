# CoNote Frontend Integration Guide

This guide covers everything the frontend team (`apps/web`) needs to integrate with the CoNote REST API and Socket.IO realtime gateway.

---

## 1. Base Configuration & Security Rules

- **REST Base URL**: `/api/v1` (e.g. `http://localhost:5000/api/v1`)
- **Socket.IO URL**: Same origin/port as API server (e.g. `http://localhost:5000`)
- **Body Size Limits**:
  - Standard REST endpoints: `1 MB` max (`413 PAYLOAD_TOO_LARGE` if exceeded).
  - Import endpoints (`/pages/:id/import-ai-chat`, `/pages/:id/import-markdown`): `5 MB` max (`MAX_IMPORT_FILE_SIZE_BYTES`).
- **Standard Envelopes**:
  - Success: `{ success: true, data, meta? }`
  - Error: `{ success: false, error: { code, message, details?, timestamp, path } }`

---

## 2. Authentication & Session Refresh Flow

### Storage Policy
- **Access Token (`accessToken`)**: Short-lived JWT (`15m` default). Store **only in memory** (in the web app's `api.ts` module), never in `localStorage` or `sessionStorage`.
- **Refresh Token (`conote_refresh_token`)**: Managed exclusively as an `HttpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth`. JavaScript cannot read it.

### Required Fetch Options
- **Auth cookie routes (`/api/v1/auth/register`, `/login`, `/refresh`, `/logout`, `/logout-all`)**:
  - Must pass `credentials: 'include'`.
  - Protected state-changing cookie endpoints (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`) require a trusted `Origin` (or fallback `Referer`) matching `CLIENT_ORIGIN`, or the server returns `403 CSRF_ORIGIN_MISMATCH`.
- **Authenticated API calls**:
  - Pass `Authorization: Bearer ${accessToken}`.

### Silent Refresh Pattern on `401`
1. If an API call fails with HTTP `401` (`UNAUTHORIZED`), call `POST /api/v1/auth/refresh` once with `credentials: 'include'`.
2. Store the returned `data.accessToken` in memory.
3. If a Socket.IO connection is open, immediately send `socket.emit('client:reauth', { token: newAccessToken })` so the socket does not get disconnected when the previous JWT expires.
4. Retry the original HTTP request with the new Bearer token.
5. If `/auth/refresh` fails (`401 REFRESH_TOKEN_REUSED`, `REFRESH_TOKEN_EXPIRED`, `SESSION_REVOKED`), clear in-memory auth state, disconnect Socket.IO, and redirect to login.

---

## 3. Socket.IO Connection, Reauth, Reconnect & Resync

### Connecting
```js
const socket = io(API_ORIGIN, {
  auth: { token: accessToken },
  withCredentials: true
});
```
- Handshake failure returns `connect_error` with `"Unauthorized"` (or `"Too many concurrent connections"` if >10 open tabs/sockets for the user).

### Joining Rooms ("Zero Blind Joins")
- Workspace sidebar updates: `socket.emit('client:join_workspace', { workspaceId }, ack)`
  - Listens for: `server:page_created`, `server:page_updated`, `server:page_deleted`, `server:page_restored`, `server:workspace_updated`, `server:workspace_member_added`, `server:workspace_member_updated`, `server:workspace_member_removed`, `server:comment_counts_updated`, `server:share_links_updated`, `server:trash_updated`.
- Active document editing: `socket.emit('client:join_page', { pageId, workspaceId }, ack)`
  - Receives `server:page_joined` and `server:presence_sync` (`{ pageId, users }`).
  - Peers receive `server:user_joined` and `server:user_left`.
- Personal notifications (auto-joined on connect): listen for `server:notification`; each Notification includes optional `blockId` and `commentId` for deep-linking to the comment thread.

### Yjs Presence WebSocket Ticket Flow
The cursor-overlay WebSocket is separate from Socket.IO and lives at `/yjs/<pageId>` on the same API origin:
1. Fetch a single-use ticket with `POST /api/v1/pages/:id/yjs-ticket` (Bearer auth; 30-second TTL; bound to your user and page; guests with view access are allowed; non-members get `403`).
2. Connect `y-websocket` to `${YJS_WS_URL}/${pageId}?ticket=<ticket>` where `YJS_WS_URL` is the API origin with `http` replaced by `ws`, plus `/yjs`. Never put the JWT or a long-lived token in the WebSocket URL.
3. Tickets are single-use: configure `y-websocket` with `connect: false` / `shouldReconnect: () => false`, and on close fetch a **fresh** ticket before reconnecting (bounded backoff).
4. The server re-checks page/workspace membership on upgrade, derives `user: { id, name, color }` server-side (client-supplied identity is overwritten), rejects spoofed awareness updates for client IDs owned by other sockets, caps connections per user (5), active rooms per workspace (100), 64 KB frames, and 120 messages / 10 seconds per connection, and closes sockets when permissions are revoked (`1008`).
5. The Yjs document is ephemeral awareness/cursor state only; page content still uses the REST batch block endpoints.

### Block Edits, Cursor Presence & Comments
- Throttle `client:cursor_move` to max once per `50ms` (`{ pageId, blockId, cursorOffset }`).
- Emit `client:block_op` with UUID `opId`, `type: 'insert' | 'update' | 'move' | 'delete'`, `expectedVersion` (`0` for insert, current block `version` >= 1 otherwise), `payload`, and `timestamp`.
- Apply incoming `server:block_applied` (`{ opId, block, appliedVersion, actorId, opType? }`) idempotently using `block.version`.
- Comments are threaded one level deep: create with `POST /api/v1/blocks/:id/comments` body `{ content, parentId?, mentions?: userId[] }`. Replies to replies are normalized to the thread root (`parentId` in responses is the root comment ID). `mentions` is a structured array of workspace member user IDs validated server-side — do **not** rely on parsing `@name` from text. `GET /api/v1/pages/:id/comments?includeResolved=true|false` returns all page comments with `meta: { unresolvedThreads, total }`; `GET /api/v1/workspaces/:id/comments/unresolved-counts` returns `{ [pageId]: unresolvedThreads }`.
- `PATCH /api/v1/comments/:id` edits text (author only) or toggles `isResolved` (member+); deleting a root comment deletes its replies.
- Listen for `server:comment_created`, `server:comment_updated`, `server:comment_deleted`, `server:comment_counts_updated`, `server:version_restored { pageId, versionId, versionNumber, actorId }`, and `server:version_updated`. Refetch comments/notifications/history on reconnect.
- Version restore emits per-block `server:block_applied` events plus `server:version_restored`; collaborators should toast (unless `actorId === current user`) and refresh safely without dropping unsaved drafts (resolve via the batch `409` conflict flow).

### Handling `409 VERSION_CONFLICT` (HTTP & Socket)
- **REST (`PATCH /blocks/:id`, `POST /blocks/:id/move`, `DELETE /blocks/:id`)**: Returns HTTP `409` with `error.code === 'VERSION_CONFLICT'` and `error.details = { currentVersion, currentBlock }`.
- **Socket (`client:block_op`)**: Emits `server:block_rejected` with `reason: 'VERSION_CONFLICT'`, `currentVersion`, and `currentBlock`.
- **UI Reconciliation**: Update the local block buffer with `currentBlock` (so the new `version` becomes active), notify the user with a non-blocking toast if local unsynced text differs, and retry with the updated `expectedVersion` if appropriate.

### Reconnection & Resync
1. On `server:error` `{ code: 'TOKEN_EXPIRED' }` or `disconnect`: refresh via `POST /api/v1/auth/refresh`, then reconnect with the new `accessToken`.
2. Call `GET /api/v1/pages/:id/blocks` to fetch authoritative ordered blocks and `version` numbers.
3. Refetch collaboration state (`GET /api/v1/pages/:id/comments`, `GET /api/v1/notifications?page=1&limit=20`, and version history when open), then re-emit `client:join_page` and `client:join_workspace`; for the Yjs cursor socket request a fresh ticket before reconnecting.
4. Retried `client:block_op` emissions using the same UUID `opId` within 60 seconds return cached results without duplicating writes.

### Live Revocation (`server:permission_revoked`)
Handle `{ workspaceId, pageId?, reason }` where `reason` is one of:
- `'REMOVED_FROM_WORKSPACE'`
- `'ROLE_REVOKED'`
- `'WORKSPACE_ARCHIVED'`
- `'PAGE_DELETED'`

Switch the view to read-only or navigate back immediately; the server has already evicted the socket from affected rooms.

---

## 4. Rate Limit & Common Error Codes

When rate-limited, endpoints return **HTTP `429`** with `RateLimit-*` (`draft-7`) response headers and:
```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests, please try again later",
    "timestamp": "...",
    "path": "/api/v1/..."
  }
}
```
Socket floods (>120 events/10s) emit `server:error` `{ code: 'RATE_LIMIT_EXCEEDED' }`.

Common REST `error.code` values to handle explicitly:
- `VALIDATION_ERROR` (`400`) — Check `error.details` (`[{ field, message, code }]`).
- `INVALID_MENTIONS` (`400`) — One or more mention user IDs are not workspace members.
- `WORKSPACE_ARCHIVED` (`400`) — Workspace is read-only.
- `PAGE_DELETED` (`400`) — Page is in trash; prompt user to restore first.
- `PAGE_NOT_DELETED` (`400`) — Permanent delete/empty trash only applies to pages already in trash.
- `DUPLICATE_LIMIT_EXCEEDED` / `MAX_PAGE_DEPTH_EXCEEDED` (`400`) — Duplication exceeds 100 pages / 2,000 blocks / 8 nesting levels.
- `UNAUTHORIZED` (`401`) — Attempt `/auth/refresh` once.
- `REFRESH_TOKEN_REUSED` / `SESSION_REVOKED` (`401`) — Force re-login.
- `CSRF_ORIGIN_MISMATCH` (`403`) — Ensure valid origin + `credentials: 'include'`.
- `INSUFFICIENT_PERMISSIONS` (`403`) — Role lacks permission (e.g. `guest` editing, member managing share links).
- `VERSION_CONFLICT` (`409`) — Reconcile using `error.details.currentBlock`.
- `VERSION_LIMIT_REACHED` (`409`) — Page already has 100 manual/named versions; explain in History UI.
- `SHARE_LINK_EXPIRED` (`410`) — Share token expired.
- `PAYLOAD_TOO_LARGE` (`413`) — Exceeds 1 MB (standard) or 5 MB (imports).
- `RATE_LIMIT_EXCEEDED` (`429`) — Back off and retry (includes invite-by-email and share-token lookup limits).

---

## 5. Import, Export, Versioning, Sharing, Duplication & Trash

### Import Flow (`/import-markdown` & `/import-ai-chat`)
Requires `owner`, `admin`, or `member` role on an active workspace and non-deleted page (max `5 MB`, max `500` generated blocks per import, `5000` blocks per page):
- **Markdown**: `POST /api/v1/pages/:id/import-markdown` accepting either `multipart/form-data` (`file`), `text/markdown`, or JSON `{ content, fileName? }`.
- **AI Chat (ChatGPT, Claude, Gemini)**: `POST /api/v1/pages/:id/import-ai-chat` accepting `multipart/form-data` (`file`, optional `sourceType`), raw export JSON, or `{ sourceType?, fileName?, data }`.
- Response (`201`): `{ success: true, data: { importRecord, blocks, blocksCreated } }`.
- Connected collaborators in `page:<id>` automatically receive `server:block_applied` for each imported block.

### Export Flow (`GET /api/v1/pages/:id/export`)
- Available to any workspace member (`owner`, `admin`, `member`, `guest`) including archived workspaces (deleted pages return `404`).
- `GET /api/v1/pages/:id/export?format=markdown` returns `Content-Type: text/markdown; charset=utf-8` with sanitized Markdown (`Content-Disposition: attachment`).
- `GET /api/v1/pages/:id/export?format=json` (default) returns `{ success: true, data: { page, blocks } }` with sanitized text fields.

### Automatic & Manual Version Snapshots
- Block mutations (create, update, move, delete) automatically trigger a debounced snapshot (`isAutomatic: true`) at most once per **10 minutes** per page.
- Manual snapshots (`POST /api/v1/pages/:id/versions`) set `isAutomatic: false`; `PATCH /api/v1/versions/:id` renames/naming a snapshot. Restoring (`POST /api/v1/pages/:id/versions/:vId/restore`) first saves a pre-restore snapshot.
- Retention: newest 10 automatic snapshots are kept plus at most one automatic per UTC day beyond that, capped at 50 automatic snapshots per page. Pre-restore snapshots are pruned to the newest 10 per page. Manual/named versions are capped at 100 per page; creating a manual snapshot or naming an unnamed automatic snapshot beyond the cap returns `409 VERSION_LIMIT_REACHED` (show a clear message; disable the action when the limit is reached).

### Share Links — Two Modes Only
- **Managing share links** (`POST/GET /api/v1/pages/:id/share-links`, `DELETE /api/v1/share-links/:id`, `GET /api/v1/pages/:id/access`) is restricted to **`owner`/`admin`** (`MANAGE_SETTINGS`); members/guests get `403`.
- Two modes exist: **public read-only** (`isPublic: true`) and **workspace members only** (`isPublic: false`, requires Bearer auth + matching workspace membership). The UI creates only `view` links.
- `permission` (`view | comment | edit`) is kept for backwards compatibility but is **reserved and ignored** — stored `comment`/`edit` values never grant anonymous or cross-workspace writes. All comments/block mutations/Socket.IO writes require an authenticated workspace member (member+).
- `GET /api/v1/share-links/:token` is rate-limited per IP (`SHARE_LINK_RATE_LIMIT_*`, default 60/15 min), returns `{ share, page, blocks }`, and returns `410 SHARE_LINK_EXPIRED`, `404 SHARE_LINK_NOT_FOUND` (revoked), `401 UNAUTHORIZED` (private link without membership), or `403 FORBIDDEN`. Public pages use `/s/:token` with no workspace chrome and `noindex,nofollow`.
- `GET /api/v1/pages/:id/access` returns `{ pageId, workspaceId, members: [{ userId, fullName, email, avatarUrl, color, role }], shareLinks }` for the share dialog's "who has access" section.
- Creating/revoking a link emits workspace `server:share_links_updated { workspaceId, pageId }`.

### Duplication
- `POST /api/v1/pages/:id/duplicate` (`{ includeChildren?: boolean, parentPageId?: string | null, title? }`, member+) copies the page and optionally its sub-pages beside the original, with limits `100` pages, `2,000` blocks, and max nesting depth 8 (`DUPLICATE_LIMIT_EXCEEDED` / `MAX_PAGE_DEPTH_EXCEEDED`). Emits `server:page_created` for each new page.
- `POST /api/v1/share-links/:token/duplicate` (`{ workspaceId }`, Bearer auth) copies a shared page read-only source into an editable target workspace root; private links require source workspace membership; expired links return `410`. Emits `server:page_created` in the target workspace.

### Trash
- Soft delete remains `DELETE /api/v1/pages/:id` (member+, cascades subtree). `POST /api/v1/pages/:id/restore` restores the deleted batch.
- `GET /api/v1/workspaces/:wId/trash?page=&limit=&q=` lists trashed root pages (with `descendantCount`, paginated); workspace members including guests may read. It lazily purges pages deleted more than 30 days ago in bounded, idempotent batches (50 per batch, 4 batches per call).
- `DELETE /api/v1/pages/:id/permanent` (owner/admin) permanently deletes a trashed page subtree and cascades blocks, comments, share links, versions, notifications, import records, chat import records, and batch receipts (`400 PAGE_NOT_DELETED` if the page is active).
- `DELETE /api/v1/workspaces/:wId/trash` (owner/admin) empties the workspace trash in bounded batches and returns `{ deletedPages, deletedBlocks, hasMore }`.
- Trash mutations emit workspace `server:trash_updated { workspaceId }`; restore also emits `server:page_restored`.

### Export UI & Print
- Backend export stays `GET /api/v1/pages/:id/export?format=markdown|json` (see above). The web Page menu downloads Markdown/JSON files and offers **Print / Save as PDF** via a print stylesheet (no server-side PDF).
