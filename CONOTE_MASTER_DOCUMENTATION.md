# CoNote: Master Specification, Architecture, and Roadmap

> **Comprehensive Knowledge Base & Engineering Blueprint**  
> *Project: CoNote — Real-Time Collaborative Notes Workspace*  
> *Current Stage: Phase 0 Complete (Foundation & Contracts Verified) → Moving to Phase 1 (Auth & Workspaces)*  
> *Target Standard: WCAG 2.1 AA Accessibility | Deterministic Concurrency | Zero-Dependency Vanilla Frontend | Typed Express & Socket.IO Backend*

---

## Table of Contents
1. [Project Overview & Identity](#1-project-overview--identity)
2. [Guiding Architectural Principles & ADRs](#2-guiding-architectural-principles--adrs)
3. [System Architecture & Topology](#3-system-architecture--topology)
4. [Canonical Block-Based Document Model](#4-canonical-block-based-document-model)
5. [Real-Time Protocol, Concurrency & Conflict Policy](#5-real-time-protocol-concurrency--conflict-policy)
6. [Data Model & Database Schema (MongoDB)](#6-data-model--database-schema-mongodb)
7. [REST API Specification & Technical Contracts](#7-rest-api-specification--technical-contracts)
8. [Security, Access Control & Content Ingestion](#8-security-access-control--content-ingestion)
9. [Project Stages, Phased Roadmap & Next Steps](#9-project-stages-phased-roadmap--next-steps)
10. [Frontend Framework Evaluation & Upgrade Backlog](#10-frontend-framework-evaluation--upgrade-backlog)
11. [Repository Structure & Development Workflow](#11-repository-structure--development-workflow)

---

## 1. Project Overview & Identity

### 1.1 Executive Summary
**CoNote** is an open-source, web-based, real-time collaborative workspace engineered for technical documentation, group brainstorms, meeting records, and structured knowledge management. It bridges the gap between structured documentation tools and synchronous pair-writing environments by offering a discrete block-based editor, live multi-user cursors, nested page trees, and deterministic conflict handling without the memory and debugging overhead of heavyweight CRDTs.

### 1.2 Target Audience & Personas
- **Engineering & Product Teams**: Require code snippet syntax highlighting, nested architectural docs, block-level discussion threads, and multi-user pair-writing.
- **Student & Hackathon Groups**: Need rapid setup, zero friction, real-time brainstorm canvases, and easy export/import of AI-assisted conversations (ChatGPT, Claude, Gemini).
- **Knowledge Workers**: Value distraction-free writing, accessible keyboard navigation, and reliable revision histories.

### 1.3 Core Value Propositions
1. **Zero-Dependency Vanilla Frontend**: Instantaneous initial load, zero bundler latency during development, high runtime performance, and strict conformance to native browser standards.
2. **Canonical Block Architecture**: Documents are ordered arrays of discrete blocks (paragraphs, headers, checklists, code, callouts) rather than monolithic HTML blobs.
3. **Deterministic Optimistic Concurrency**: Non-destructive, version-checked block mutations preventing silent data clobbering while keeping concurrency understandable and auditable.
4. **AI Conversation Ingestion**: Native parsers for ChatGPT, Claude, and Gemini chat export formats, instantly converting prompts into callouts/quotes and code snippets into syntax-ready code blocks.
5. **Strict WCAG 2.1 AA Accessibility**: Built from day one with high-contrast design tokens, native focus trapping, keyboard-first navigation, and screen reader live regions.

---

## 2. Guiding Architectural Principles & ADRs

The foundation of CoNote is anchored on explicit Architecture Decision Records (ADRs):

### ADR-001: Monorepo Structure with Native npm Workspaces
- **Decision**: Adopt a lightweight monorepo managed via native `npm workspaces` (`apps/api`, `apps/web`, `packages/contracts`).
- **Rationale**: Enables sharing TypeScript types and Zod schemas directly across backend and contracts without publishing to external registries. Ensures atomic commits and PRs covering API endpoints, contract definitions, and documentation together. Avoids complex monorepo tooling (like Nx or Turborepo) for a lean group workflow.

### ADR-002: Vanilla Frontend Architecture for Initial Phase
- **Decision**: Build the client (`apps/web`) using **Vanilla HTML5, Vanilla CSS3, and native JavaScript ES modules**, with zero bundlers or framework abstractions.
- **Rationale**: Immediate developer onboarding, zero build step overhead, direct alignment with browser web standards, DOM APIs, and accessibility guidelines (WCAG 2.1 AA). Enforces an observable pub/sub state store (`store.js`) separating state from pure DOM renderers. Migration triggers are explicitly documented in `docs/planning/FRONTEND_UPGRADE_BACKLOG.md`.

### ADR-003: Deterministic Per-Block Optimistic Locking (Non-CRDT)
- **Decision**: Adopt **Deterministic Per-Block Optimistic Locking (Last-Write-Wins with Version Verification)** for Tier 1 MVP.
- **Rationale**: Most note-taking interactions occur at the block level (different users editing different paragraphs or headings). Every block has a monotonic integer version. When two users edit the same block simultaneously, the first write succeeds, and the stale write is rejected with an explicit conflict payload, preserving data integrity. Avoids the substantial overhead and debugging complexity of character-level CRDT tombstone tracking in MongoDB.

### ADR-004: Discrete MongoDB Blocks Collection vs. Embedded Page Array
- **Decision**: Store blocks as **discrete documents in a dedicated `blocks` collection**, linked by `pageId` and `workspaceId`.
- **Rationale**: Avoids MongoDB's 16MB document size ceiling on large documents or imported transcripts. Prevents document-level write-lock contention across concurrent collaborators editing different blocks on the same page. Allows independent indexing for full-text search and block-level comment queries.

### ADR-005: Socket.IO (v4) for Real-Time WebSocket Transport
- **Decision**: Use **Socket.IO (v4)** for real-time collaboration, live cursors, and presence.
- **Rationale**: Provides native room abstractions (`join`, `leave`, `to(room).emit`) simplifying workspace and page boundaries; automatic reconnection with backoff; transparent fallback to HTTP long-polling behind restrictive corporate proxies; and built-in connection handshake authentication.

### ADR-006: Fractional Indexing (`orderKey`) for Block Ordering
- **Decision**: Use **Fractional Indexing Strings (`orderKey`)** for deterministic block ordering.
- **Rationale**: Inserting or moving a block requires mutating only the target block with a new lexicographical key between its adjacent neighbors (e.g., between `"a0"` and `"a1"` generates `"a0M"`). Eliminates batch database updates for index renumbering on inserts.

### ADR-007: Open Decisions Settled Prior to Sprint 1
1. **Authentication Token Storage**: Access tokens kept in client memory / Bearer header; refresh tokens transmitted via secure rotation endpoints.
2. **Snapshot Storage Optimization**: Large page snapshots in `version_snapshots.blocksData` can optionally undergo zlib/gzip compression if payload exceeds 100KB.
3. **Guest Link Expiration Policy**: Share links support optional expiration timestamps with an indefinite default toggle for persistent public view links.
4. **Trash Purge Window**: Soft-deleted pages retain a 30-day recovery window before automatic hard-purge.

---

## 3. System Architecture & Topology

### 3.1 Architectural Diagram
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
        ExpressApp["Express REST API (v1)"]
        SocketServer["Socket.IO Server (v4)"]
    end

    subgraph ServiceLayer ["Backend Service Layer"]
        AuthModule["Auth & RBAC Middleware"]
        BlockModule["Block & Version Engine"]
        PageModule["Page Tree Service"]
        ImportModule["AI/Markdown Importers"]
        CommentModule["Comments & Discussions"]
        ShareModule["Sharing & Permissions"]
    end

    subgraph DataStore ["Persistence Layer"]
        MongoDB[(MongoDB Document Store)]
    end

    ApiClient -->|JSON / REST| ExpressApp
    RtClient <-->|WebSocket Events| SocketServer

    ExpressApp --> AuthModule
    ExpressApp --> PageModule
    ExpressApp --> ImportModule
    ExpressApp --> CommentModule
    ExpressApp --> ShareModule

    SocketServer --> BlockModule
    SocketServer --> AuthModule

    BlockModule --> MongoDB
    PageModule --> MongoDB
    ImportModule --> MongoDB
    CommentModule --> MongoDB
    ShareModule --> MongoDB
```

### 3.2 Layer Boundaries & Responsibilities

#### Frontend Client (`apps/web`)
- **`src/state/store.js`**: Observable reactive state container holding active user, active page metadata, blocks list, remote cursors, active collaborators, and notification queue.
- **`src/features/*/`**: Modular, isolated DOM view controllers subscribing to state and dispatching actions.
  - `editor/`: Block rendering, contenteditable/input handlers, keyboard navigation (`Enter`, `Backspace`, `Tab`, slash menu `/`).
  - `collaboration/`: Avatar stack rendering, live cursor element positioning, presence tracking.
  - `pages/`: Sidebar nested page tree view, page creation, drag/reorder triggers.
  - `workspaces/`: Workspace switcher modal and workspace administration.
  - `comments/`: Block-level inline comment thread sidebar.
  - `sharing/`: Share dialog, public link generator, permission toggles.
  - `history/`: Version snapshot drawer, revision preview, and rollback triggers.
  - `search/`: Command palette search modal (`Ctrl/Cmd+K`).
  - `imports/`: Drag-and-drop file upload dialog for AI chats and Markdown files.
- **`src/api/client.js`**: Reusable REST fetch wrapper handling token injection, timeouts, and error normalization.
- **`src/realtime/socket.js`**: Socket.IO client instance, automatic reconnection, and typed event dispatching.
- **`src/styles/`**: Modular CSS design system:
  - `tokens.css`: Design variables (colors, typography, spacing, elevations, presence colors).
  - `base.css`: CSS reset, WCAG focus-visible indicators.
  - `layout.css`: App shell, sidebar grid, main canvas, editor container.
  - `components.css`: Buttons, badges, avatar stacks, cards, modals.

#### Backend Service (`apps/api`)
- **`src/server.ts`**: Entry point creating the Node HTTP server, attaching Socket.IO, connecting to MongoDB, and configuring graceful termination (`SIGTERM`, `SIGINT`).
- **`src/app.ts`**: Express application factory mounting Helmet, CORS, JSON parsers, Morgan request logging, health routers, API v1 routes, 404 handler, and centralized error handler.
- **`src/modules/*/`**: Vertical slice architecture where each domain feature contains its own router, controller, service, and validation schemas.
- **`src/middleware/`**:
  - `errorHandler.ts`: Normalizes all errors into the standard JSON envelope.
  - `validate.ts`: Strict Zod request body/query/param validation middleware.
  - `requireAuth.ts`: JWT bearer verification populating `req.user`.

#### Shared Contracts (`packages/contracts`)
- Single source of truth for runtime schemas (Zod) and compile-time TypeScript types shared between backend and frontend.

---

## 4. Canonical Block-Based Document Model

### 4.1 Canonical Block Schema
Every document in CoNote is composed of discrete, ordered blocks:

```typescript
interface Block {
  id: string;               // Stable UUID v4 identifier
  pageId: string;           // Target document page ID
  workspaceId: string;       // Target workspace ID (for tenant isolation)
  type: BlockType;          // Supported block type
  content: string;          // Primary text / markdown content
  properties: BlockProps;   // Type-specific attributes
  orderKey: string;         // Deterministic fractional ordering index
  version: number;          // Optimistic concurrency integer version (>= 1)
  createdBy: string;        // User ID of original author
  updatedBy: string;        // User ID of most recent editor
  createdAt: string;        // ISO-8601 timestamp
  updatedAt: string;        // ISO-8601 timestamp
}
```

### 4.2 Supported Block Types (11 Canonical Types)
| Block Type | Content Semantics | Properties (`properties`) | Example Rendering / Behavior |
| :--- | :--- | :--- | :--- |
| `paragraph` | Freeform text / inline Markdown | `{}` | Standard body paragraph |
| `heading_1` | Section heading | `{ level: 1 }` | `<h1>` element |
| `heading_2` | Subsection heading | `{ level: 2 }` | `<h2>` element |
| `heading_3` | Sub-subsection heading | `{ level: 3 }` | `<h3>` element |
| `bullet_list` | Unordered list item | `{}` | `<li>` element with bullet marker |
| `numbered_list`| Sequential numbered list item | `{}` | `<li>` element with numeric marker |
| `checklist` | Interactive to-do item | `{ checked: boolean }` | Checkbox + strikethrough styling |
| `code_block` | Raw source code snippet | `{ language: string }` | `<pre><code>` block with syntax badge |
| `quote` | Quotation / callout text | `{}` | `<blockquote>` element |
| `divider` | Empty string `""` | `{}` | `<hr>` horizontal separator rule |
| `callout` | Highlighted alert box | `{ calloutType: 'info' \| 'warning' \| 'tip' \| 'caution' }` | Container with semantic icon & color |

### 4.3 Fractional Indexing (`orderKey`)
- Blocks are sorted in ascending order: `blocks.sort((a, b) => a.orderKey.localeCompare(b.orderKey))`.
- Inserting between `"a0"` and `"a1"` generates midpoint `"a0M"`.
- Moving a block mutates only that single block's `orderKey`. No cascaded database updates.

### 4.4 Block Operation Schema
```typescript
type BlockOperationType = 'insert' | 'update' | 'delete' | 'move';

interface BlockOperation {
  opId: string;              // Client-generated UUID for idempotency
  type: BlockOperationType;
  blockId: string;           // Target block ID
  pageId: string;            // Owning page ID
  workspaceId: string;        // Owning workspace ID
  expectedVersion: number;   // Version client expects to mutate
  payload: {
    type?: BlockType;
    content?: string;
    properties?: Record<string, unknown>;
    orderKey?: string;
  };
  clientId: string;          // Socket client ID
  timestamp: string;         // ISO-8601 timestamp
}
```

---

## 5. Real-Time Protocol, Concurrency & Conflict Policy

### 5.1 Socket Handshake & Room Boundaries
- **Handshake Authentication**: Clients pass `{ auth: { token: 'jwt_token' } }`. Unauthenticated connections are rejected immediately.
- **Zero Blind Joins**: Socket room join requests (`client:join_page`) verify workspace membership and page read permissions against MongoDB before granting admission.
- **Room Topology**:
  - `workspace:<workspaceId>`: Workspace updates, member join/leaves, page tree modifications.
  - `page:<pageId>`: Live block mutations, cursor movement, presence sync.
  - `user:<userId>`: Direct user alerts, mention notifications.

### 5.2 Deterministic Optimistic Concurrency Flow
```mermaid
sequenceDiagram
    autonumber
    actor Alice
    participant Server
    actor Bob

    Alice->>Server: client:block_op (blockId="b1", expectedVersion=3, content="Alice text")
    Note over Server: Check: b1.version === 3 (Match)
    Server->>Server: Increment version=4, Commit to MongoDB
    Server-->>Alice: ack:success (version=4)
    Server-->>Bob: server:block_applied (blockId="b1", version=4, content="Alice text")

    Bob->>Server: client:block_op (blockId="b1", expectedVersion=3, content="Bob text")
    Note over Server: Check: b1.version === 3 (Mismatch! Current is 4)
    Server-->>Bob: server:block_rejected (reason="VERSION_CONFLICT", currentVersion=4, currentBlock)
    Note over Bob: Bob's client reconciles local view with authoritative server block
```

### 5.3 Real-Time Event Catalog
1. **`client:join_page` / `server:page_joined` / `server:user_joined`**: Page room management.
2. **`client:leave_page` / `server:user_left`**: Cleanup on navigation.
3. **`client:cursor_move` / `server:cursor_moved`**: Throttled caret broadcast (max 1 emit every 50ms).
4. **`server:presence_sync`**: Initial snapshot of active collaborators upon room entry.
5. **`client:block_op` / `server:block_applied` / `server:block_rejected`**: Optimistic block editing.
6. **`server:permission_revoked`**: Immediate room eviction upon administrative role change.

### 5.4 Reconnection & Resynchronization
- On network loss: Socket.IO automatically reconnects with exponential backoff.
- On reconnect: Client re-authenticates, fetches `GET /api/v1/pages/:id/blocks` to replace stale state, and re-subscribes to `page:<id>`.
- Server caches processed `opId`s for 60 seconds to guarantee idempotency on retried socket packets.

---

## 6. Data Model & Database Schema (MongoDB)

### 6.1 Entity Relationship Diagram
```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERSHIPS : holds
    WORKSPACES ||--o{ WORKSPACE_MEMBERSHIPS : contains
    WORKSPACES ||--o{ PAGES : owns
    PAGES ||--o{ PAGES : "parent of (nested)"
    PAGES ||--o{ BLOCKS : contains
    BLOCKS ||--o{ COMMENTS : has
    PAGES ||--o{ VERSION_SNAPSHOTS : snapshots
    PAGES ||--o{ SHARES : grants
    USERS ||--o{ NOTIFICATIONS : receives
    PAGES ||--o{ IMPORT_RECORDS : imports
```

### 6.2 The 10 Persistent Collections
1. **`users`**: User accounts (`email`, `passwordHash`, `fullName`, `avatarUrl`, `color`, timestamps). Unique index on `email`.
2. **`workspaces`**: Multi-tenant organizations (`name`, `slug`, `ownerId`, `isArchived`, timestamps). Unique index on `slug`.
3. **`workspace_memberships`**: RBAC join table (`workspaceId`, `userId`, `role`: `owner` | `admin` | `member` | `guest`). Unique compound index `{ workspaceId: 1, userId: 1 }`.
4. **`pages`**: Hierarchical document nodes (`workspaceId`, `parentPageId`, `title`, `icon`, `coverUrl`, `orderIndex`, `isDeleted`, `deletedAt`, `createdBy`). Compound index `{ workspaceId: 1, parentPageId: 1, orderIndex: 1 }`.
5. **`blocks`**: Discrete document blocks (`_id` [UUID], `pageId`, `workspaceId`, `type`, `content`, `properties`, `orderKey`, `version`, `createdBy`, `updatedBy`). Compound index `{ pageId: 1, orderKey: 1 }`.
6. **`comments`**: Block discussion threads (`blockId`, `pageId`, `authorId`, `content`, `isResolved`, `resolvedBy`, timestamps). Index `{ blockId: 1, createdAt: 1 }`.
7. **`shares`**: Shareable link tokens (`pageId`, `token`, `permission`: `view` | `comment` | `edit`, `isPublic`, `expiresAt`, `createdBy`). Unique index on `token`.
8. **`version_snapshots`**: Point-in-time document revisions (`pageId`, `versionNumber`, `title`, `blocksData` [array of block objects], `createdBy`, `createdAt`). Index `{ pageId: 1, versionNumber: -1 }`.
9. **`notifications`**: User alert inbox (`userId`, `type`: `mention` | `comment` | `invite` | `permission_change`, `actorId`, `pageId`, `message`, `isRead`). Compound index `{ userId: 1, isRead: 1, createdAt: -1 }`.
10. **`import_records`**: Ingestion audit logs (`pageId`, `sourceType`: `chatgpt` | `claude` | `gemini` | `markdown`, `originalFileName`, `blocksCreated`, `importedBy`).

---

## 7. REST API Specification & Technical Contracts

- **Base URL Prefix**: `/api/v1`
- **Standard Success Envelope**:
  ```json
  { "success": true, "data": { ... }, "meta": { ... } }
  ```
- **Standard Error Envelope**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Human-readable explanation",
      "details": [{ "field": "title", "message": "Required" }],
      "timestamp": "2026-11-22T21:00:00.000Z",
      "path": "/api/v1/pages"
    }
  }
  ```

### 7.1 API Route Directory
- **System**:
  - `GET /health` (Root probe)
  - `GET /api/v1/health` (Detailed status)
- **Auth & Profiles**:
  - `POST /api/v1/auth/register`
  - `POST /api/v1/auth/login`
  - `POST /api/v1/auth/logout`
  - `POST /api/v1/auth/refresh`
  - `GET /api/v1/auth/me`
  - `PATCH /api/v1/users/me`
- **Workspaces & Members**:
  - `POST /api/v1/workspaces`
  - `GET /api/v1/workspaces`
  - `GET /api/v1/workspaces/:id`
  - `PATCH /api/v1/workspaces/:id`
  - `DELETE /api/v1/workspaces/:id`
  - `GET /api/v1/workspaces/:id/members`
  - `POST /api/v1/workspaces/:id/members`
  - `PATCH /api/v1/workspaces/:id/members/:userId`
  - `DELETE /api/v1/workspaces/:id/members/:userId`
- **Hierarchical Pages**:
  - `GET /api/v1/workspaces/:wId/pages`
  - `GET /api/v1/workspaces/:wId/page-tree`
  - `POST /api/v1/workspaces/:wId/pages`
  - `GET /api/v1/pages/:id`
  - `PATCH /api/v1/pages/:id`
  - `DELETE /api/v1/pages/:id`
  - `POST /api/v1/pages/:id/restore`
- **Blocks**:
  - `GET /api/v1/pages/:id/blocks`
  - `POST /api/v1/pages/:id/blocks`
  - `PATCH /api/v1/blocks/:id`
  - `DELETE /api/v1/blocks/:id`
  - `POST /api/v1/blocks/:id/move`
- **Comments**:
  - `GET /api/v1/blocks/:id/comments`
  - `POST /api/v1/blocks/:id/comments`
  - `PATCH /api/v1/comments/:id`
  - `DELETE /api/v1/comments/:id`
- **Sharing & Links**:
  - `POST /api/v1/pages/:id/share-links`
  - `GET /api/v1/pages/:id/share-links`
  - `GET /api/v1/share-links/:token`
  - `DELETE /api/v1/share-links/:id`
- **Revisions & Rollback**:
  - `GET /api/v1/pages/:id/versions`
  - `POST /api/v1/pages/:id/versions`
  - `GET /api/v1/versions/:id`
  - `POST /api/v1/pages/:id/versions/:vId/restore`
- **Search & Imports**:
  - `GET /api/v1/workspaces/:id/search?q=:query`
  - `POST /api/v1/pages/:id/import-ai-chat`
  - `POST /api/v1/pages/:id/import-markdown`
- **Notifications**:
  - `GET /api/v1/notifications`
  - `PATCH /api/v1/notifications/:id/read`
  - `POST /api/v1/notifications/read-all`

---

## 8. Security, Access Control & Content Ingestion

1. **Password Protection**: Passwords hashed using **Argon2id** or **Bcrypt** (cost factor >= 12).
2. **Token Security**: Short-lived JWT access tokens + secure rotation endpoints.
3. **Multi-Tenant Query Scoping**: Every database lookup verifies `{ workspaceId: userWorkspaceId }` to eliminate cross-tenant leakage.
4. **Role-Based Access Control (RBAC)**:
   - `owner`: Billing, workspace deletion, member management.
   - `admin`: Member invitations, page creation/deletion, workspace renaming.
   - `member`: Read/write access to pages, blocks, comments.
   - `guest`: Restricted view/comment access to explicitly shared pages.
5. **AI Chat & File Import Sanitization**:
   - 5MB maximum upload limit.
   - Strict input sanitization stripping executable `<script>`, `<iframe>`, and `javascript:` URIs.
   - Prototype pollution defense explicitly rejecting `__proto__` and `constructor` manipulations.
6. **Defensive Headers & Rate Limiting**:
   - Helmet security headers (CSP, X-Frame-Options: DENY, X-Content-Type-Options: nosniff).
   - Rate limiting via `express-rate-limit` on sensitive endpoints.
   - Socket event throttling (50ms limit on cursor events).

---

## 9. Project Stages, Phased Roadmap & Next Steps

```mermaid
flowchart LR
    P0["Phase 0: Foundation & Contracts (DONE)"] --> P1["Phase 1: Auth & Workspaces (NEXT)"]
    P1 --> P2["Phase 2: Block Editor Core"]
    P2 --> P3["Phase 3: Realtime & Concurrency"]
    P3 --> P4["Phase 4: Comments, Sharing & History"]
    P4 --> P5["Phase 5: Imports, Search & Release"]
```

### 9.1 Phase Status & Detailed Breakdown

#### Phase 0: Repository Foundation & Scaffolding — [COMPLETED]
- [x] Monorepo npm workspaces configured (`apps/api`, `apps/web`, `packages/contracts`).
- [x] Environment variable configuration templates (`.env.example`).
- [x] Strict TypeScript configuration (`tsconfig.base.json`).
- [x] Shared data contracts and Zod schemas (`@conote/contracts`).
- [x] Express API factory, Helmet, CORS, logging, and health routes (`/health`, `/api/v1/health`).
- [x] Socket.IO initialization with connection logging and graceful shutdown.
- [x] Vanilla HTML5/CSS3/ES Module application shell with WCAG 2.1 AA focus tokens.
- [x] Vitest runner, Supertest suite, and GitHub Actions CI workflow.
- [x] Full architectural and product documentation library.

#### Phase 1: Authentication & Workspace Multi-Tenancy (Sprint 1) — [READY TO EXECUTE]
- [ ] MongoDB connection manager and Mongoose schemas (`User`, `Workspace`, `WorkspaceMembership`).
- [ ] User registration, login, logout, and token rotation endpoints.
- [ ] Password hashing with Argon2id / Bcrypt.
- [ ] Workspace CRUD and member role assignment (`owner`, `admin`, `member`, `guest`).
- [ ] Hierarchical page tree CRUD (`POST /workspaces/:wId/pages`, `GET /workspaces/:wId/page-tree`).
- [ ] Frontend workspace switcher dialog and dynamic sidebar page tree view.

#### Phase 2: Block Editor Engine (Sprint 2)
- [ ] MongoDB `blocks` collection integration.
- [ ] Block CRUD REST endpoints (`GET /pages/:id/blocks`, `POST`, `PATCH`, `DELETE`).
- [ ] Fractional indexing generation (`orderKey`) and block reordering.
- [ ] Vanilla DOM block renderers for all 11 canonical block types.
- [ ] Keyboard navigation handling (`Enter`, `Backspace`, `Tab`, `ArrowUp/Down`).
- [ ] Slash command popup menu (`/`) for block type selection.

#### Phase 3: Real-Time Collaboration & Concurrency (Sprint 3)
- [ ] Socket.IO room lifecycle (`client:join_page`, `client:leave_page`) with DB authorization.
- [ ] Live collaborator avatar stack in header.
- [ ] Caret and cursor position broadcasting (`client:cursor_move` -> `server:cursor_moved`).
- [ ] Real-time block mutation broadcasting (`client:block_op` -> `server:block_applied`).
- [ ] Optimistic version checking (`expectedVersion` vs `version`).
- [ ] Stale write rejection (`server:block_rejected` with `VERSION_CONFLICT`) and client reconciliation toast.
- [ ] Auto-reconnect and full state resynchronization.
- [ ] **Architecture Checkpoint**: Re-evaluate Vanilla frontend vs lightweight framework.

#### Phase 4: Comments, Sharing & Version History (Sprint 4)
- [ ] Block-level comment threads and resolution toggles.
- [ ] Shareable link generator with customizable view/edit permissions.
- [ ] Page snapshotting service (periodic auto-snapshots + manual naming).
- [ ] Revision history drawer with one-click rollback.
- [ ] In-app notification center for mentions and invites.

#### Phase 5: Imports, Search & Final Release (Sprint 5)
- [ ] ChatGPT, Claude, and Gemini export JSON import parser.
- [ ] Standard Markdown (`.md`) file importer.
- [ ] Content sanitization against script injection and prototype pollution.
- [ ] Workspace-wide full-text search across titles and block content.
- [ ] Formal WCAG 2.1 AA accessibility audit (keyboard traps, contrast, screen reader live regions).
- [ ] End-to-end integration test suite and Release Candidate v1.0.

#### Post-v1.0 Vision (Tier 2 Enhancements)
- Image uploads & S3/cloud storage attachments.
- Embedded tables, collapsible toggles, and LaTeX math blocks.
- Character-level CRDT (Yjs/Automerge) upgrade for real-time sub-character pairing.
- In-editor AI summarization and direct LLM prompting.
- Webhook notifications for Slack and Discord.

---

## 10. Frontend Framework Evaluation & Upgrade Backlog

CoNote strictly maintains a **Framework Discipline Rule**: We do not prematurely introduce React, Vue, or Angular without documented evidence of DOM synchronization or maintainability bottlenecks.

### Formal Evaluation Checkpoint (End of Sprint 3)
| Criterion | Acceptable (Stay Vanilla) | Trigger Threshold (Consider Upgrade) |
| :--- | :--- | :--- |
| **DOM Synchronization** | Observable store subscribers cleanly update changed blocks. | Frequent DOM desync bugs during rapid multi-user typing. |
| **Code Modularity** | Views remain small (<200 LOC per feature module) and readable. | Boilerplate DOM creation causes maintenance friction. |
| **Rendering Performance** | Document scroll & typing maintain 60 FPS up to 500 blocks. | Noticeable input lag or jank when re-rendering block lists. |
| **Accessibility (WCAG 2.1 AA)**| Focus management and ARIA attributes work reliably. | Managing modal focus traps and ARIA live regions becomes error-prone. |

### Upgrade Candidates (If Triggered)
1. **Preact (3KB) + HTM**: Minimal footprint, tagged template literals, zero build step possible.
2. **Lit (Web Components)**: Native browser custom elements, scoped CSS, declarative reactive properties.
3. **React 19**: Rich component and editor ecosystem at the cost of a heavier bundle and required build pipeline.

### Vanilla-Friendly Enhancement Backlog
- [ ] **Virtualized Block List**: Windowed rendering for documents exceeding 500 blocks.
- [ ] **Native `<dialog>` Modals**: Built-in modal focus trapping and keyboard closing.
- [ ] **Lightweight Syntax Highlighting**: Prism.js integration via ESM for code blocks.
- [ ] **Keyboard Shortcut Dispatcher**: Centralized handling for `Ctrl/Cmd+K`, `Ctrl/Cmd+B`, and `/`.
- [ ] **Service Worker Offline Shell**: Caching static shell assets for instant offline load.

---

## 11. Repository Structure & Development Workflow

### 11.1 Directory Map
```text
conote/
├── apps/
│   ├── api/                           # Node.js/TypeScript Express & Socket.IO service
│   │   ├── src/
│   │   │   ├── config/                # Environment variables loader
│   │   │   ├── db/                    # MongoDB connection & Mongoose schemas
│   │   │   ├── lib/                   # Utility helpers (logger, crypto)
│   │   │   ├── middleware/            # Express middlewares (auth, validation, errors)
│   │   │   ├── modules/               # Vertical feature modules (auth, blocks, pages, etc.)
│   │   │   ├── app.ts                 # Express application factory
│   │   │   ├── app.test.ts            # Integration test suite
│   │   │   └── server.ts              # HTTP & Socket.IO runtime entry point
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── web/                           # Vanilla JS/HTML5/CSS3 frontend client
│       ├── assets/                    # Icons and static images
│       ├── pages/                     # Standalone HTML pages
│       ├── src/
│       │   ├── api/                   # REST API client wrapper
│       │   ├── components/            # Reusable DOM rendering functions
│       │   ├── config/                # Runtime configuration
│       │   ├── features/              # Modular UI features (editor, auth, collaboration, etc.)
│       │   ├── realtime/              # Socket.IO client connection manager
│       │   ├── state/                 # Observable Pub/Sub state store
│       │   ├── styles/                # CSS design tokens, resets, layout, components
│       │   ├── utils/                 # DOM and escaping utilities
│       │   └── app.js                 # Frontend application bootstrap
│       ├── index.html                 # Main single-page application shell
│       └── package.json
│
├── packages/
│   └── contracts/                     # Shared TypeScript types and Zod schemas
│       ├── src/
│       │   ├── api.ts                 # API response, error, and pagination models
│       │   ├── blocks.ts              # Canonical block schema and operations
│       │   ├── realtime.ts            # Socket.IO event payloads and presence types
│       │   └── index.ts               # Barrel export
│       ├── package.json
│       └── tsconfig.json
│
├── docs/                              # Full technical documentation library
│   ├── contracts/                     # API, Block, and Realtime contracts
│   ├── planning/                      # Roadmaps, ADRs, Sprints, and Backlogs
│   ├── security/                      # Security guidelines and policies
│   ├── ARCHITECTURE.md
│   ├── DATA_MODEL.md
│   ├── PRODUCT_SPEC.md
│   └── REPOSITORY_STRUCTURE.md
│
├── scripts/                           # Tooling and zero-dependency local web server
│   └── serve-web.js
│
├── .github/workflows/ci.yml           # GitHub Actions continuous integration
├── .env.example                       # Documented environment variables
├── CONTRIBUTING.md                    # Git workflow and coding guidelines
├── package.json                       # Root workspaces configuration
├── README.md                          # Project overview and quick start
└── tsconfig.base.json                 # Shared base TypeScript configuration
```

### 11.2 Key Development Commands
- **Install All Dependencies**: `npm install`
- **Start Development Mode (All Apps)**: `npm run dev`
- **Run Type Checks**: `npm run typecheck`
- **Run Automated Test Suite**: `npm run test`
- **Serve Web Client**: `npm run serve:web` (Serves `apps/web` on `http://localhost:3000`)
- **Start Backend API Service**: `npm run dev --workspace=@conote/api` (Serves on `http://localhost:4000`)

### 11.3 Team Working Agreements & Safety
1. **Never Commit Directly to `main`**: All work occurs on `feature/<name>` or `fix/<name>` branches.
2. **Contract-First Development**: Before writing UI views or backend endpoints, update and verify `@conote/contracts`.
3. **Deterministic Verification**: Verify code with `npm run test` and `npm run typecheck` before opening pull requests.
4. **Preserve Git History**: No destructive resets (`git reset --hard`, `git clean -fd`) or force-pushes on shared branches.
