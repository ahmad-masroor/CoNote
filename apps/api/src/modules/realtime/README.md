# Realtime Module (`apps/api/src/modules/realtime`)

## Responsibilities
- Socket.IO gateway initialization, authentication middleware, and connection handling.
- Room lifecycle management: workspace rooms and page rooms.
- Enforcing access authorization prior to joining rooms (no blind room subscription).
- Presence tracking: user active status, caret position, and selected block broadcasting.
- Real-time block mutation broadcasting (`server:block_applied`) and conflict notifications (`server:block_rejected`).
- Handling disconnects, heartbeat keep-alives, and reconnection resynchronization.

## Planned Structure
- `socket.server.ts`: Socket.IO server initialization and middleware attachment.
- `handlers/presence.handler.ts`: Cursors, active selection, and user status events.
- `handlers/blocks.handler.ts`: Real-time block editing operations and validation.
- `handlers/rooms.handler.ts`: Joining and leaving page and workspace rooms with authorization checks.
