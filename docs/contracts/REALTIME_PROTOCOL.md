# Technical Contract: Realtime Protocol & Socket Events

## 1. Connection & Authentication

Real-time communication in CoNote is powered by Socket.IO over WebSocket transports (with HTTP long-polling fallback).

### Handshake Authentication
When connecting, clients must provide a valid JWT access token in the `auth` handshake object:

```javascript
const socket = io('https://api.conote.dev', {
  auth: {
    token: 'jwt_access_token_here'
  }
});
```

- **Validation**: The server's Socket.IO connection middleware (`io.use`) runs the same verification pipeline as REST `requireAuth`: verifies the JWT, rejects missing/deleted user records, and checks active `sessionId` state (rejecting revoked or expired sessions).
- **Rejection**: If the token is missing, expired, malformed, or belongs to a deleted user/revoked session, the handshake fails with `connect_error: Unauthorized` (or `Too many concurrent connections` when per-user socket limit is exceeded).
- **CORS & Limits**: CORS uses the exact same `CLIENT_ORIGIN` allowlist as REST endpoints (`credentials: true`). Maximum Socket.IO frame size is capped at `128 KB` (`maxHttpBufferSize: 131072`), per-user concurrent connections default to `10`, and per-socket event bursts are rate-limited (`120` events per `10s`).
- **Identity Attachment**: On successful authentication, `{ userId, email, name, color, sessionId? }` is attached to `socket.data.user`.

### Long-Lived Socket Token Expiry & Renewal (`client:reauth`)
Because JWT access tokens are short-lived (15m default), the server schedules an expiry timer from the token's `exp` claim and re-checks expiration on incoming events.

- **Silent Refresh (`client:reauth`)**: Before expiry (for example after calling `POST /api/v1/auth/refresh`), the client emits:
  ```typescript
  socket.emit('client:reauth', { token: newAccessToken }, (ack) => { /* { ok: true, expiresAtMs } */ });
  ```
  If valid and belonging to the same `userId`, the server updates `socket.data.user` + expiry timer and emits `server:reauth_ok` (`{ expiresAtMs }`).
- **Expiry Disconnect**: If the access token expires before renewal, the server emits `server:error` with `code: 'TOKEN_EXPIRED'` and disconnects the socket.
- **Session Revocation Disconnect**: Calling `/api/v1/auth/logout`, `/api/v1/auth/logout-all`, `DELETE /api/v1/auth/sessions/:id`, or triggering refresh-token reuse detection emits `server:error` (`code: 'SESSION_REVOKED'`) and disconnects affected sockets.

---

## 2. Room Architecture & Authorization

> [!CAUTION]
> **Zero Blind Joins**: Socket room membership is strictly gated. The server never joins a socket to a room without verifying user permissions against MongoDB.

### Supported Rooms
- `workspace:<workspaceId>`: Workspace-wide events (page created/updated/deleted/restored, member updates, workspace updates).
- `page:<pageId>`: Document-level real-time editing, live cursors, and presence.
- `user:<userId>`: Joined automatically on connection for user-targeted alerts.

---

## 3. Protocol Event Catalog

### 3.1 Room Management Events

#### `client:join_page`
Emitted by client when entering a note page.
```typescript
// Payload
{
  pageId: string;
  workspaceId: string;
}
```
**Server Action**:
1. Verifies `assertPageAccess(pageId, userId, VIEW_WORKSPACE)` and checks that `page.workspaceId === workspaceId` and `page.isDeleted === false`.
2. If authorized:
   - Joins `socket` to room `page:<pageId>`.
   - Emits `server:page_joined` (`{ pageId, workspaceId, users }`) and `server:presence_sync` (`{ pageId, users }`) to the calling socket.
   - Broadcasts `server:user_joined` (`{ pageId, user }`) to other peers if this is the user's first active socket on the page.
   - Invokes optional ack callback `{ ok: true, pageId, workspaceId, users }`.
3. If forbidden: Emits `server:error` with code `FORBIDDEN_PAGE_ACCESS` (and ack `{ ok: false, error }`).

#### `client:leave_page`
Emitted by client when navigating away from a note page.
```typescript
// Payload
{
  pageId: string;
}
```
**Server Action**: Leaves room `page:<pageId>` and broadcasts `server:user_left` (`{ pageId, userId }`) when the user's last socket leaves.

#### `client:join_workspace` / `client:leave_workspace`
Emitted by client when subscribing to or leaving workspace sidebar/settings updates.
```typescript
// Payload
{
  workspaceId: string;
}
```
**Server Action**: `client:join_workspace` verifies `assertWorkspaceAccess(workspaceId, userId, VIEW_WORKSPACE)`; on success joins `workspace:<workspaceId>` and emits `server:workspace_joined` (`{ workspaceId }`). On failure emits `server:error` with code `FORBIDDEN_WORKSPACE_ACCESS`.

---

### 3.2 Presence & Cursor Events

#### `client:cursor_move`
Broadcasts the local caret position and active block. Throttled on both client and server to max 1 broadcast every `50ms` per `(socket, page)`.
```typescript
// Payload
{
  pageId: string;
  blockId: string | null;      // UUID of block receiving focus
  cursorOffset: number | null; // Text caret offset index
}
```

#### `server:cursor_moved`
Broadcast to other clients in `page:<pageId>`.
```typescript
// Payload
{
  pageId: string;
  userId: string;
  userName: string;
  userColor: string;
  blockId: string | null;
  cursorOffset: number | null;
  timestamp: string;
}
```

#### `server:presence_sync`
Emitted to a client upon joining a room to synchronize the initial presence state of all active collaborators (matching `UserPresenceSchema` in `@conote/contracts`).
```typescript
// Payload
{
  pageId: string;
  users: Array<{
    userId: string;
    name: string;
    color: string;
    activeBlockId: string | null;
    cursorOffset: number | null;
    lastSeenAt: string;
  }>;
}
```

---

### 3.3 Block Mutation Events

#### `client:block_op`
Emitted by a client making an `insert`, `update`, `delete`, or `move` mutation.
```typescript
// Payload
{
  opId: string;              // Client UUID for idempotency
  clientId?: string;         // Optional (defaults server-side to socket.id if omitted)
  type: 'insert' | 'update' | 'delete' | 'move';
  blockId: string;
  pageId: string;
  workspaceId: string;
  expectedVersion: number;   // 0 for insert; current version for update/move/delete
  payload: {
    type?: BlockType;
    content?: string;
    properties?: Record<string, unknown>;
    orderKey?: string;
  };
  timestamp: string;
}
```

#### `server:block_applied`
Broadcast to all sockets in `page:<pageId>` (both for Socket.IO `client:block_op` mutations and REST block mutations) when a mutation succeeds and persists to MongoDB.
```typescript
// Payload
{
  opId: string;              // Socket opId, or "rest:<uuid>" for REST-originated mutations
  block: Block;              // Updated block object (with isDeleted: true after delete)
  appliedVersion: number;    // Newly incremented version number
  actorId: string;           // User ID who performed mutation
  opType?: 'insert' | 'update' | 'delete' | 'move';
}
```

#### `server:block_rejected`
Emitted strictly to the initiating client when an optimistic version check fails, validation fails, or permissions are missing.
```typescript
// Payload
{
  opId: string;
  blockId: string;
  reason: 'VERSION_CONFLICT' | 'PERMISSION_DENIED' | 'INVALID_OPERATION' | 'NOT_FOUND';
  currentBlock?: Block;      // Current authoritative server block on VERSION_CONFLICT
  currentVersion?: number;
  message: string;
}
```

---

### 3.4 Workspace & Page REST Broadcast Events

REST mutations broadcast lightweight sync events to `workspace:<workspaceId>`:
- `server:page_created`: `{ workspaceId, page }` (also emitted for every page created by duplication)
- `server:page_updated`: `{ workspaceId, page }`
- `server:page_deleted`: `{ workspaceId, pageId, deletedIds, deletedCount }` (soft delete)
- `server:page_restored`: `{ workspaceId, page, restoredCount }`
- `server:workspace_updated`: `{ workspace }`
- `server:workspace_member_added`: `{ workspaceId, member }`
- `server:workspace_member_updated`: `{ workspaceId, member }`
- `server:workspace_member_removed`: `{ workspaceId, userId }`
- `server:share_links_updated`: `{ workspaceId, pageId }` — emitted when a share link is created or revoked; open Share dialogs should refetch access/links.
- `server:trash_updated`: `{ workspaceId }` — emitted when trash changes from permanent delete, empty trash, or lazy purge; open Trash views should refetch.
- `server:comment_counts_updated`: see §3.6.

---

### 3.5 Permission Revocation & Eviction

#### `server:permission_revoked`
Emitted when a user is removed from a workspace, demoted in role, a workspace is archived, or an active page is deleted.
```typescript
// Payload
{
  pageId?: string;
  workspaceId: string;
  reason: 'ROLE_REVOKED' | 'REMOVED_FROM_WORKSPACE' | 'WORKSPACE_ARCHIVED' | 'PAGE_DELETED';
}
```
**Server & Client Action**: The server forcefully removes the socket from the affected `workspace:<id>` and `page:<id>` rooms, removes its presence (emitting `server:user_left` if needed), and rejects subsequent room operations. The client should exit edit mode or redirect.

### 3.6 Collaboration Events (Comments, Notifications, Versions)

These events are broadcast by REST mutations (via the shared realtime broadcaster) and should be consumed by every client on the relevant room:

- `server:comment_created` → `page:<pageId>`
  ```typescript
  { pageId: string; blockId: string; comment: Comment } // Comment includes parentId and mentions
  ```
- `server:comment_updated` → `page:<pageId>`
  ```typescript
  { pageId: string; blockId: string; comment: Comment }
  ```
- `server:comment_deleted` → `page:<pageId>`
  ```typescript
  { pageId: string; blockId: string; commentId: string }
  ```
  Deleting a thread root emits one event per removed comment (root plus replies).
- `server:comment_counts_updated` → `workspace:<workspaceId>`
  ```typescript
  { workspaceId: string; pageId: string; unresolvedThreads: number }
  ```
  Emitted after comment create, resolve/reopen, and delete. Used to update sidebar/page unresolved thread badges.
- `server:notification` → `user:<userId>` (auto-joined on connection)
  ```typescript
  { notification: Notification } // includes optional blockId/commentId for deep links
  ```
  Emitted for every newly created notification (mention, comment/reply, invite, permission_change).
- `server:version_restored` → `page:<pageId>`
  ```typescript
  { pageId: string; versionId: string; versionNumber: number; actorId: string }
  ```
  Sent after a successful restore, additionally to the per-block `server:block_applied` events. Clients should not toast the actor; collaborators see a toast, refetch or refresh their draft safely, and resolve any local conflict via the existing `409`/batch conflict flow rather than dropping unsaved input.
- `server:version_updated` → `page:<pageId>`
  ```typescript
  { pageId: string; version: VersionSnapshotSummary }
  ```
  Sent when a snapshot is renamed (`PATCH /api/v1/versions/:id`).

### 3.7 Reconnect Expectations for Collaboration Data

On reconnect, in addition to the page block resync described in §4, clients should refetch:
- `GET /api/v1/pages/:id/comments` (or `/blocks/:id/comments` for an open thread),
- `GET /api/v1/notifications?page=1&limit=20` for the bell badge/list,
- `GET /api/v1/pages/:id/versions` when the version history dialog is open,
and then re-join workspace/page rooms (`client:join_workspace`, `client:join_page`). The web app refreshes comments and notifications on `connect`.

---

## 4. Yjs Presence WebSocket (`/yjs/<pageId>`)

The API also hosts a lightweight Yjs awareness WebSocket on the same HTTP port (separate from Socket.IO) for live mouse cursors. It is **not** a document persistence channel: sync updates are ephemeral in-memory.

### 4.1 Authentication: Single-Use Tickets
- Clients first call `POST /api/v1/pages/:id/yjs-ticket` with `Authorization: Bearer <accessToken>`.
  - Response: `{ ticket, expiresAt }`. Tickets are ~43-char URL-safe random strings with a **30-second TTL**, stored in process memory (single Render instance), bound to `{ userId, pageId, workspaceId, sessionId? }`, and **single-use**.
  - Requires page view access (`owner`, `admin`, `member`, or `guest`); non-members receive `403`, deleted pages `404`, invalid page IDs `400`.
- The client opens `ws://<api>/yjs/<pageId>?ticket=<ticket>` (via `y-websocket` params). Do not put the JWT or other long-lived tokens in the WebSocket URL.
- On HTTP upgrade, the server:
  1. consumes and validates the ticket (missing room/ticket → `400`, unknown/expired/reused → `401`);
  2. requires the room name to equal the ticket `pageId` (mismatch → `403`);
  3. re-verifies page/workspace membership against MongoDB and rejects non-members or workspace mismatches (`403`);
  4. enforces caps: **5** concurrent Yjs connections per user (`429`), **100** active rooms per workspace (`503`), **64 KB** max message size (frame close `1009`), and **120 messages per 10 seconds** per connection (close `1008` on flood).

### 4.2 Identity & Awareness Rules
- The server derives awareness identity from the authenticated user record (`user: { id, name, color }`) and **overwrites any client-supplied `user` field** in awareness updates.
- A connection may only modify awareness states for client IDs it owns; updates claiming another connection's client ID are dropped.
- `cursor` and `blockId` fields supplied by the client are preserved. On disconnect, owned awareness states are removed and broadcast.
- Rooms are destroyed when the last connection leaves; no hub data is persisted.

### 4.3 Revocation
When Socket.IO evicts users/pages/workspaces (`server:permission_revoked` paths for role demotion, member removal, workspace archive, or page deletion) or disconnects a user/session, the API also closes matching Yjs sockets with code `1008` and the revocation reason. Clients reconnect by requesting a fresh ticket.

### 4.4 Client Reconnect
`y-websocket` is configured without auto-reconnect (`connect: false`, `shouldReconnect: () => false`); the web client fetches a fresh ticket before each connection attempt and retries with bounded backoff. Failed ticket requests do not expose long-lived credentials.

---

## 5. Reconnection & Resynchronization

When a client loses network connection:
1. **Refresh & Re-authenticate**: If the access token is near expiry, call `POST /api/v1/auth/refresh` before connecting (or emit `client:reauth` while connected) so handshake auth succeeds.
2. **Full State Resync**:
   - Invoke `GET /api/v1/pages/:id/blocks` to fetch the authoritative block list and latest `version` numbers.
   - Reconcile local unsynced edits against server versions (bumping `expectedVersion` if needed).
   - Re-join `page:<pageId>` via `client:join_page` (and `workspace:<workspaceId>` via `client:join_workspace`).
   - Refetch collaboration state that may have changed while offline: page comments, notifications, and (if open) version history.
3. **Idempotency**: Every `client:block_op` carries a UUID `opId`. The server caches outcomes per `(pageId, opId)` for `60 seconds` (bounded to `10,000` entries) so network retries receive the original result without double-applying mutations.

## Database invalidation

After a row, schema, view or database mutation, server:database_updated sends workspaceId and databaseId to the workspace room. Refetch the selected view or row and sidebar on receipt or reconnect. Trash operations also emit server:trash_updated.

## Rich blocks

Rich widgets use server:block_applied and the existing page refresh path, including reconnect. Reference previews listen for server:database_updated and page updates. Attachment bytes stay on authenticated HTTP routes.
