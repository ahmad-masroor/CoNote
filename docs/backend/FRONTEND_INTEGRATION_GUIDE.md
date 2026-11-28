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
- **Access Token (`accessToken`)**: Short-lived JWT (`15m` default). Store **only in memory** (`store.js`), never in `localStorage` or `sessionStorage`.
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
  - Listens for: `server:page_created`, `server:page_updated`, `server:page_deleted`, `server:page_restored`, `server:workspace_updated`, `server:workspace_member_added`, `server:workspace_member_updated`, `server:workspace_member_removed`.
- Active document editing: `socket.emit('client:join_page', { pageId, workspaceId }, ack)`
  - Receives `server:page_joined` and `server:presence_sync` (`{ pageId, users }`).
  - Peers receive `server:user_joined` and `server:user_left`.
- Personal notifications (auto-joined on connect): listen for `server:notification`.

### Block Edits, Cursor Presence & Comments
- Throttle `client:cursor_move` to max once per `50ms` (`{ pageId, blockId, cursorOffset }`).
- Emit `client:block_op` with UUID `opId`, `type: 'insert' | 'update' | 'move' | 'delete'`, `expectedVersion` (`0` for insert, current block `version` >= 1 otherwise), `payload`, and `timestamp`.
- Apply incoming `server:block_applied` (`{ opId, block, appliedVersion, actorId, opType? }`) idempotently using `block.version`.
- Also listen for `server:comment_created`, `server:comment_updated`, `server:comment_deleted`, and `server:version_restored` on `page:<id>`.

### Handling `409 VERSION_CONFLICT` (HTTP & Socket)
- **REST (`PATCH /blocks/:id`, `POST /blocks/:id/move`, `DELETE /blocks/:id`)**: Returns HTTP `409` with `error.code === 'VERSION_CONFLICT'` and `error.details = { currentVersion, currentBlock }`.
- **Socket (`client:block_op`)**: Emits `server:block_rejected` with `reason: 'VERSION_CONFLICT'`, `currentVersion`, and `currentBlock`.
- **UI Reconciliation**: Update the local block buffer with `currentBlock` (so the new `version` becomes active), notify the user with a non-blocking toast if local unsynced text differs, and retry with the updated `expectedVersion` if appropriate.

### Reconnection & Resync
1. On `server:error` `{ code: 'TOKEN_EXPIRED' }` or `disconnect`: refresh via `POST /api/v1/auth/refresh`, then reconnect with the new `accessToken`.
2. Call `GET /api/v1/pages/:id/blocks` to fetch authoritative ordered blocks and `version` numbers.
3. Call `GET /api/v1/pages/:id/share-links` / comments if open, then re-emit `client:join_page` and `client:join_workspace`.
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
- `WORKSPACE_ARCHIVED` (`400`) — Workspace is read-only.
- `PAGE_DELETED` (`400`) — Page is in trash; prompt user to restore first.
- `UNAUTHORIZED` (`401`) — Attempt `/auth/refresh` once.
- `REFRESH_TOKEN_REUSED` / `SESSION_REVOKED` (`401`) — Force re-login.
- `CSRF_ORIGIN_MISMATCH` (`403`) — Ensure valid origin + `credentials: 'include'`.
- `INSUFFICIENT_PERMISSIONS` (`403`) — Role lacks permission (e.g. `guest` editing).
- `VERSION_CONFLICT` (`409`) — Reconcile using `error.details.currentBlock`.
- `SHARE_LINK_EXPIRED` (`410`) — Share token expired.
- `PAYLOAD_TOO_LARGE` (`413`) — Exceeds 1 MB (standard) or 5 MB (imports).
- `RATE_LIMIT_EXCEEDED` (`429`) — Back off and retry.

---

## 5. Import, Export, Versioning & Share Links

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
- Manual snapshots (`POST /api/v1/pages/:id/versions`) set `isAutomatic: false`.

### External Share Links (Read-Only Anonymous Access)
- **Managing share links (`POST /api/v1/pages/:id/share-links`, `GET /api/v1/pages/:id/share-links`, `DELETE /api/v1/share-links/:id`)** is restricted to **`owner` and `admin`** roles only (`403 INSUFFICIENT_PERMISSIONS` for `member`/`guest`).
- **Anonymous access (`GET /api/v1/share-links/:token` for `isPublic: true`) is strictly READ-ONLY**:
  - Public links return `{ share, page, blocks }` without requiring a Bearer token.
  - Even if a share link carries `permission: 'comment'` or `'edit'` metadata for UI hints, **all comments, block mutations, and Socket.IO room joins/writes require an authenticated user session** (`Authorization: Bearer <accessToken>`) with matching workspace membership.
  - Private links (`isPublic: false`) return `401 UNAUTHORIZED` without a valid Bearer token from a workspace member, and expired links return `410 SHARE_LINK_EXPIRED`.
