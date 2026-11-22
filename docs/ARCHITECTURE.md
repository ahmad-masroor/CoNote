# CoNote System Architecture

## 1. System Overview

CoNote is structured as a modular monorepo containing a decoupled frontend client, a typed backend service, and a shared contracts library.

```mermaid
flowchart TD
    subgraph Client ["Frontend Client (apps/web)"]
        UI["DOM / Vanilla Views"]
        Store["State Store (Pub/Sub)"]
        ApiClient["REST API Client"]
        RtClient["Realtime Socket Client"]
        UI -->|User Events| Store
        Store -->|State Subscriptions| UI
        Store -->|HTTP Requests| ApiClient
        Store -->|Socket Events| RtClient
    end

    subgraph Gateway ["HTTP & WebSocket Gateway (apps/api)"]
        ExpressApp["Express REST API"]
        SocketServer["Socket.IO Server"]
    end

    subgraph ServiceLayer ["Backend Service Layer"]
        AuthModule["Auth & RBAC Middleware"]
        BlockModule["Block & Version Engine"]
        PageModule["Page Tree Service"]
        ImportModule["AI/Markdown Importers"]
    end

    subgraph DataStore ["Persistence Layer"]
        MongoDB[(MongoDB Document Store)]
    end

    ApiClient -->|JSON / REST| ExpressApp
    RtClient <-->|WebSocket Events| SocketServer

    ExpressApp --> AuthModule
    ExpressApp --> PageModule
    ExpressApp --> ImportModule

    SocketServer --> BlockModule
    SocketServer --> AuthModule

    BlockModule --> MongoDB
    PageModule --> MongoDB
    ImportModule --> MongoDB
```

---

## 2. Layer Responsibilities & Boundaries

### 2.1 Frontend Architecture (`apps/web`)

To maintain clean code without an external framework, the frontend enforces strict separation:

1. **State Store (`src/state/store.js`)**:
   - Single source of truth for in-memory client state (`activePageId`, `blocks`, `collaborators`, `user`).
   - Pure observer pattern with `.subscribe()` and `.setState()`.
   - Never directly touches the DOM.
2. **Feature Views (`src/features/*/`)**:
   - Pure DOM renderers subscribing to the state store.
   - Listen for native browser events (`click`, `keydown`, `input`), update state, and dispatch actions.
3. **API Client (`src/api/client.js`)**:
   - Encapsulates `fetch` calls, authorization header injection, request timeouts, and error normalization.
4. **Realtime Socket Client (`src/realtime/socket.js`)**:
   - Encapsulates Socket.IO connection lifecycle, auto-reconnection, event emission, and server broadcast subscriptions.
5. **Styles & Design Tokens (`src/styles/`)**:
   - Centralized CSS custom properties in `tokens.css`.
   - Layout rules in `layout.css` and base resets in `base.css`.
   - Component styles in `components.css`.

### 2.2 Backend Architecture (`apps/api`)

The backend follows an industry-standard layered architecture:

```text
Request ──> Express Router ──> Middleware (Auth/Validation) ──> Controller ──> Service ──> MongoDB Model
```

1. **Routing & Middlewares (`src/middleware/`, `src/modules/*/`)**:
   - `errorHandler.ts`: Catches all thrown errors and formats uniform JSON responses.
   - `validate.ts`: Enforces Zod schemas against `req.body`, `req.query`, and `req.params`.
   - `requireAuth`: Validates JWT tokens and populates `req.user`.
2. **Controllers**:
   - Handle HTTP mechanics: parsing headers/status codes and delegating to services.
   - Zero business logic inside controllers.
3. **Services**:
   - Encapsulate all business rules, optimistic locking checks, permission evaluations, and transactional logic.
4. **Data Access / Models (`src/db/`)**:
   - Mongoose schemas or native MongoDB collections defining indexes, validators, and relationships.

### 2.3 Shared Contracts (`packages/contracts`)

- Defines canonical TypeScript types and Zod schemas shared across modules.
- Guarantees compile-time consistency between backend API responses, block models, and real-time socket events.

---

## 3. Realtime & Room Architecture

Socket.IO manages bidirectional communication. To ensure multi-tenant security:

### Room Conventions
- `workspace:<workspaceId>`: Broadcasts membership changes, workspace renaming, and workspace-level presence.
- `page:<pageId>`: Broadcasts live block mutations, cursor movements, and user join/leave events.
- `user:<userId>`: Private channel for individual notifications and direct alerts.

### Security Rule
> **Socket.IO room membership alone does NOT authorize actions.**
Before joining any room, the socket handshake or join event must explicitly authenticate the user and verify their access rights against the database. Any unauthorized room join request is immediately rejected.

---

## 4. Conflict Resolution Strategy

Rather than relying on heavy CRDT algorithms (such as Yjs or Automerge) for the initial MVP, CoNote uses **Deterministic Optimistic Locking per Block**:

1. Each block maintains an integer `version`.
2. Edit events supply `{ blockId, expectedVersion, payload }`.
3. If `currentVersion === expectedVersion`:
   - Block is updated, version increments by 1.
   - Change is committed to MongoDB.
   - Event `server:block_applied` is broadcast to all clients in the page room.
4. If `currentVersion !== expectedVersion`:
   - Operation is rejected with `server:block_rejected` (`VERSION_CONFLICT`).
   - Server returns the current authoritative block state.
   - Client reconciles by replacing or prompting the user.

This deterministic approach ensures zero data clobbering and straightforward debugging.

---

## 5. Error Handling & Validation Contract

All API errors return a standard format:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request input",
    "details": [
      {
        "field": "title",
        "message": "Title is required"
      }
    ],
    "timestamp": "2026-10-13T03:30:00.000Z",
    "path": "/api/v1/pages"
  }
}
```

---

## 6. Testing & CI Pipeline

1. **Unit & Integration Tests**: Executed using `vitest` and `supertest`.
2. **Type Checking**: Strict TypeScript validation across all workspaces (`npm run typecheck`).
3. **CI Automation**: GitHub Actions runs on every push and pull request to `main` branch.
