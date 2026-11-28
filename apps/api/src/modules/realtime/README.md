# Realtime Module (`apps/api/src/modules/realtime`)

## Responsibilities
- Socket.IO gateway initialization attached to the HTTP server (`socket.server.ts`).
- Handshake JWT + session/user verification (`realtime.auth.ts`, reusing `authenticateAccessToken` from `requireAuth.ts`) and CORS enforcement from `CLIENT_ORIGIN`.
- Token expiry enforcement on long-lived connections with proactive expiry timer + `client:reauth` live renewal.
- Room lifecycle management (`workspace:<id>`, `page:<id>`, `user:<id>`) strictly gated by `assertWorkspaceAccess` and `assertPageAccess` ("zero blind joins").
- Presence tracking (`presence.store.ts`), 50ms cursor throttling & event flood protection (`cursorThrottle.ts`), and disconnect cleanup.
- Real-time block operations (`handlers/blocks.handler.ts`) delegating to `blocks.service.ts` with 60s bounded `opId` idempotency cache (`opIdCache.ts`), prototype-pollution checks (`realtime.schema.ts`), and `VERSION_CONFLICT` rejection details.
- REST-to-Socket consistency via `RealtimeBroadcaster` (`realtime.broadcaster.ts`) and live eviction / disconnect on role demotion, member removal, workspace archiving, page deletion, logout, session revocation, and token reuse.

## Structure
- `socket.server.ts`: Gateway factory, connection tracking, token expiry timers, eviction helpers, and graceful shutdown (`close()`).
- `realtime.auth.ts`: Socket handshake authentication middleware and connection cap hook.
- `realtime.broadcaster.ts`: Decoupled broadcaster interface consumed by `blocks`, `pages`, `workspaces`, and `auth` services.
- `realtime.schema.ts`: Zod payload validation, ObjectId checks, and prototype-pollution guards.
- `presence.store.ts`: Multi-socket per-user page presence state.
- `opIdCache.ts`: Bounded TTL cache (`60s`, max `10,000` entries) for `opId` deduplication.
- `cursorThrottle.ts`: `CursorThrottle` (50ms) and `SocketEventRateLimiter` (120 events / 10s).
- `handlers/rooms.handler.ts`: `client:join_page`, `client:leave_page`, `client:join_workspace`, `client:leave_workspace`.
- `handlers/presence.handler.ts`: `client:cursor_move`.
- `handlers/blocks.handler.ts`: `client:block_op`.
