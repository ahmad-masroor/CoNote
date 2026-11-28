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

- **Validation**: The server's Socket.IO connection middleware extracts and verifies the token.
- **Rejection**: If the token is missing, expired, or malformed, the handshake fails with `connect_error: Unauthorized`.
- **Identity Attachment**: On successful authentication, the authenticated user object (`{ userId, email, name, color }`) is attached to `socket.data.user`.

---

## 2. Room Architecture & Authorization

> [!CAUTION]
> **Zero Blind Joins**: Socket room membership is strictly gated. The server never joins a socket to a room without verifying user permissions against the database.

### Supported Rooms
- `workspace:<workspaceId>`: Workspace-wide events (new pages, member joins, workspace updates).
- `page:<pageId>`: Document-level real-time editing, live cursors, and presence.
- `user:<userId>`: Private channel for individual user notifications and direct alerts.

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
1. Checks if `socket.data.user` has read permission on `pageId` within `workspaceId`.
2. If authorized:
   - Joins `socket` to room `page:<pageId>`.
   - Emits `server:page_joined` to the calling socket with the active presence list.
   - Broadcasts `server:user_joined` to other sockets in `page:<pageId>`.
3. If forbidden: Emits `server:error` with code `FORBIDDEN_PAGE_ACCESS`.

#### `client:leave_page`
Emitted by client when navigating away from a note page.
```typescript
// Payload
{
  pageId: string;
}
```
**Server Action**: Leaves room `page:<pageId>` and broadcasts `server:user_left` to remaining peers.

---

### 3.2 Presence & Cursor Events

#### `client:cursor_move`
Broadcasts the local caret position and active block. Throttled on the client to max 1 emit every 50ms.
```typescript
// Payload
{
  pageId: string;
  blockId: string | null;     // UUID of block receiving focus
  cursorOffset: number | null; // Text caret offset index
}
```

#### `server:cursor_moved`
Broadcast to other clients in `page:<pageId>`.
```typescript
// Payload
{
  userId: string;
  userName: string;
  userColor: string;
  blockId: string | null;
  cursorOffset: number | null;
  timestamp: string;
}
```

#### `server:presence_sync`
Emitted to a client upon joining a room to synchronize the initial presence state of all active collaborators.
```typescript
// Payload
{
  pageId: string;
  users: Array<{
    userId: string;
    userName: string;
    userColor: string;
    activeBlockId: string | null;
    lastSeenAt: string;
  }>;
}
```

---

### 3.3 Block Mutation Events

#### `client:block_op`
Emitted by a client making an insert, update, delete, or move mutation.
```typescript
// Payload
{
  opId: string;              // Client UUID for idempotency
  type: 'insert' | 'update' | 'delete' | 'move';
  blockId: string;
  pageId: string;
  workspaceId: string;
  expectedVersion: number;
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
Broadcast to all sockets in `page:<pageId>` (including sender acknowledgment) when a mutation successfully passes optimistic version checks and persists.
```typescript
// Payload
{
  opId: string;
  block: Block;              // Fully updated block object
  appliedVersion: number;    // Newly incremented version number
  actorId: string;           // User ID who performed mutation
}
```

#### `server:block_rejected`
Emitted strictly to the initiating client when an optimistic version check fails or validation errors occur.
```typescript
// Payload
{
  opId: string;
  blockId: string;
  reason: 'VERSION_CONFLICT' | 'PERMISSION_DENIED' | 'INVALID_OPERATION' | 'NOT_FOUND';
  currentBlock?: Block;      // Current authoritative server block
  currentVersion?: number;
  message: string;
}
```

---

### 3.4 Permission Revocation & Eviction

#### `server:permission_revoked`
Emitted when an administrator removes a user from a workspace or reduces their role while active.
```typescript
// Payload
{
  pageId?: string;
  workspaceId: string;
  reason: 'ROLE_REVOKED' | 'REMOVED_FROM_WORKSPACE';
}
```
**Client Action**: Socket is forcefully evicted from the room, UI displays a permission alert, and the editor is switched to read-only or redirected.

---

## 4. Reconnection & Resynchronization

When a client loses network connection:
1. **Socket.IO Auto-Reconnect**: Retries connection with exponential backoff.
2. **Re-authentication**: On reconnection, socket re-runs handshake authentication.
3. **Full State Resync**:
   - The client invokes `GET /api/v1/pages/:id/blocks` to fetch the authoritative block list.
   - Local state is reconciled with server state.
   - Client re-joins the page room via `client:join_page`.
4. **Idempotency**: All block operations contain a unique `opId`. The server caches processed `opId`s for 60 seconds to drop duplicate emissions caused by network retries.
