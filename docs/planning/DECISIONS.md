# Architecture Decision Records (ADRs)

This document records the foundational architectural decisions made for the CoNote project, their context, alternatives considered, and rationale.

---

## ADR-001: Monorepo Structure with npm Workspaces

### Context
CoNote requires a frontend client, a backend REST/Socket service, shared contracts, and technical documentation. We needed to choose between multiple separate Git repositories or a unified monorepo.

### Decision
Use a lightweight monorepo managed via native **npm workspaces** (`apps/api`, `apps/web`, `packages/contracts`).

### Rationale
- Allows sharing TypeScript types and Zod schemas directly across the backend and contracts package without publishing to an external npm registry.
- Keeps PRs atomic: API endpoint changes, contract updates, and documentation can be reviewed together in a single pull request.
- Uses native npm tooling without adding heavy monorepo build orchestrators (like Nx or Turborepo) that add unnecessary cognitive overhead for a group project.

---

## ADR-002: Vanilla Frontend Architecture for Initial Phase

### Context
Modern web applications frequently adopt frameworks like React, Vue, or Svelte. We needed to determine the initial stack for `apps/web`.

### Decision
Build the initial frontend using **Vanilla HTML5, Vanilla CSS3, and native JavaScript ES modules**, with zero bundlers or framework abstractions.

### Rationale
- Fast iteration with zero build step overhead for HTML/CSS changes.
- Direct alignment with browser web standards, DOM APIs, and accessibility guidelines (WCAG 2.1 AA).
- Clear architectural separation between state (`state/store.js`), API (`api/client.js`), and DOM views (`features/*`).
- Establishes a concrete baseline. If complexity grows beyond manageable thresholds, migration triggers are explicitly documented in `docs/planning/FRONTEND_UPGRADE_BACKLOG.md`.

---

## ADR-003: Deterministic Per-Block Optimistic Locking vs. CRDT

### Context
Real-time collaborative editing requires a strategy for handling concurrent mutations. CRDTs (such as Yjs or Automerge) provide character-level eventual consistency at the cost of high algorithmic complexity, large memory overhead, and complex persistence models.

### Decision
Adopt **Deterministic Per-Block Optimistic Locking (Last-Write-Wins with Version Checks)** for the Tier 1 MVP.

### Rationale
- Most note-taking interactions occur at the block level (different users editing different paragraphs or headings).
- Every block has a monotonic integer version. When two users edit the same block simultaneously, the first write succeeds, and the stale write is rejected with an explicit conflict payload, preserving data integrity.
- Avoids the substantial overhead and debugging complexity of character-level CRDT tombstone tracking in MongoDB.
- Clear boundary: We explicitly document that this is not a CRDT, avoiding misleading claims while fulfilling collaborative requirements.

---

## ADR-004: Discrete MongoDB Blocks Collection vs. Embedded Page Array

### Context
In MongoDB, blocks can be embedded as an array inside the `pages` document or stored as individual documents in a dedicated `blocks` collection.

### Decision
Store blocks as **discrete documents in a dedicated `blocks` collection**, linked by `pageId` and `workspaceId`.

### Rationale
- **Document Size Limits**: Large pages with hundreds of blocks or imported AI transcripts could approach MongoDB's 16MB document limit if embedded.
- **Concurrency & Contention**: Updating a single block requires mutating only that block's document, avoiding document-level write lock contention on the entire page.
- **Granular Querying**: Allows indexing and querying blocks independently (e.g., full-text search, block-level comment lookups).

---

## ADR-005: Socket.IO for Real-Time Transport

### Context
Real-time bi-directional messaging can be implemented via raw WebSockets (`ws`), Server-Sent Events (SSE), or Socket.IO.

### Decision
Use **Socket.IO (v4)** for real-time collaboration, live cursors, and presence.

### Rationale
- Built-in room abstractions (`join`, `leave`, `to(room).emit`) simplify workspace and page boundary management.
- Automatic reconnection with customizable backoff and transparent fallback to HTTP long-polling behind strict corporate proxies or firewalls.
- Built-in connection handshake authentication.

---

## ADR-006: Fractional Indexing (`orderKey`) for Block Ordering

### Context
Blocks in a document require an ordered sequence. Using integer array indexes (0, 1, 2, 3...) requires updating all subsequent blocks whenever a block is inserted at the top or moved.

### Decision
Use **Fractional Indexing strings (`orderKey`)** for deterministic block ordering.

### Rationale
- Inserting or moving a block requires mutating only the target block with a new lexicographical key between its adjacent neighbors.
- Eliminates batch database updates for index renumbering on inserts.

---

## ADR-007: Unresolved Questions to Settle Before Sprint 1

The team must formally align on the following decisions during Sprint 0 review:

1. **Authentication Token Storage**: Should access tokens be kept in client memory and refresh tokens in HTTP-only cookies, or should Bearer tokens in localStorage be supported for simpler local development?
2. **Snapshot Storage Optimization**: Should `PageVersionSnapshot.blocksData` be compressed with gzip before storing in MongoDB?
3. **Guest Link Expiration Policy**: What should be the default expiration window for public share links (7 days, 30 days, or indefinite)?

## ADR-008: Phase 6 AI and browser-test dependencies (2026-12-20)

### Decision

- Ship page/chat takeaways and study tools with deterministic, extractive logic first. Do not add an LLM provider, API key setting, or network call in the default product path. Keep the design open for a later explicitly enabled provider adapter; any future model call must follow the Phase 6 requirements (feature flag off by default, rate limits, and an explicit per-action user click).
- Do not add Playwright as a dependency in this delivery. Continue unit and API integration coverage with Vitest/Supertest. Revisit browser automation if the user approves the dependency or CI gains an existing supported browser runner.

### Rationale

This keeps the free-tier deployment and user data local, avoids sending page content to a provider, and avoids adding a large browser dependency without approval. These choices are reversible: a later provider or E2E runner can be proposed in a separate dependency decision after a concrete need and operating cost are reviewed.

### Revisit triggers

Reopen the AI decision if extractive output is inadequate and the user wants generated summaries, quizzes, or flashcards. Reopen Playwright if manual two-browser release checks become too costly or a CI runner is approved. No provider or Playwright dependency is implied by this ADR.
