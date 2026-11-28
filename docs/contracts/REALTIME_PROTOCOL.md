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
- `server:page_created`: `{ workspaceId, page }`
- `server:page_updated`: `{ workspaceId, page }`
- `server:page_deleted`: `{ workspaceId, pageId, deletedIds, deletedCount }`
- `server:page_restored`: `{ workspaceId, page, restoredCount }`
- `server:workspace_updated`: `{ workspace }`
- `server:workspace_member_added`: `{ workspaceId, member }`
- `server:workspace_member_updated`: `{ workspaceId, member }`
- `server:workspace_member_removed`: `{ workspaceId, userId }`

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

---

## 4. Reconnection & Resynchronization

When a client loses network connection:
1. **Refresh & Re-authenticate**: If the access token is near expiry, call `POST /api/v1/auth/refresh` before connecting (or emit `client:reauth` while connected) so handshake auth succeeds.
2. **Full State Resync**:
   - Invoke `GET /api/v1/pages/:id/blocks` to fetch the authoritative block list and latest `version` numbers.
   - Reconcile local unsynced edits against server versions (bumping `expectedVersion` if needed).
   - Re-join `page:<pageId>` via `client:join_page` (and `workspace:<workspaceId>` via `client:join_workspace`).
3. **Idempotency**: Every `client:block_op` carries a UUID `opId`. The server caches outcomes per `(pageId, opId)` for `60 seconds` (bounded to `10,000` entries) so network retries receive the original result without double-applying mutations.
