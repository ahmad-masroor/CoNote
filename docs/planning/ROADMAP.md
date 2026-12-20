# CoNote Project Roadmap

This roadmap breaks down the development of CoNote into incremental, reviewable phases. Each phase culminates in verifiable functionality.

> [!NOTE]
> Features are marked completed only when their production code, tests, and integration have passed verification. Documentation alone does not mark a phase complete.

> The original sprint checklist below is historical and predates the React editor and later Phase 1–4 work. For the current branch status, see `docs/planning/AGENT_RECON.md` and `docs/features/PHASE_5_7_STATUS.md`.

---

## Milestone Overview

```mermaid
flowchart LR
    P0["Phase 0: Foundation & Contracts (Current)"] --> P1["Phase 1: Auth & Workspaces"]
    P1 --> P2["Phase 2: Block Editor Core"]
    P2 --> P3["Phase 3: Realtime & Concurrency"]
    P3 --> P4["Phase 4: Comments & Sharing"]
    P4 --> P5["Phase 5: Imports, Search & Polish"]
```

---

## Detailed Phases

### Phase 0: Repository Foundation & Scaffolding (Current Milestone)
- [x] Monorepo workspace configuration (`npm workspaces`).
- [x] Environment configuration templates (`.env.example`).
- [x] Shared TypeScript base configuration (`tsconfig.base.json`).
- [x] Canonical block schema and contract definitions (`packages/contracts`).
- [x] Express backend shell with health endpoints, CORS, helmet, and error middleware.
- [x] Socket.IO initialization with graceful shutdown.
- [x] Vanilla HTML5/CSS3/ES Module frontend layout shell with WCAG 2.1 AA focus tokens.
- [x] Automated test runner setup (`vitest` + `supertest`) and GitHub Actions CI.
- [x] Complete product, architectural, data model, and security documentation.

---

### Phase 1: Authentication & Workspace Multi-Tenancy (Sprint 1)
- [x] User registration, login, logout, and token refresh endpoints.
- [x] Password hashing via Argon2id/Bcrypt.
- [x] MongoDB connection and Mongoose schemas for `User`, `Workspace`, `WorkspaceMembership`.
- [x] Workspace creation, invitation, and role enforcement (`owner`, `admin`, `member`, `guest`).
- [x] Hierarchical page tree CRUD (`POST /workspaces/:id/pages`, `GET /workspaces/:id/page-tree`).
- [ ] Frontend workspace switcher and dynamic sidebar page tree rendering.

---

### Phase 2: Block Editor Engine (Sprint 2)
- [ ] Block data model and MongoDB collection integration.
- [ ] Block CRUD API endpoints (`GET /pages/:id/blocks`, `POST`, `PATCH`, `DELETE`).
- [ ] Fractional indexing generation and block reordering.
- [ ] Vanilla DOM block renderers (`paragraph`, `heading_1-3`, `bullet_list`, `numbered_list`, `checklist`, `code_block`, `quote`, `divider`, `callout`).
- [ ] Keyboard navigation handling (`Enter`, `Backspace`, `Tab`, `ArrowUp/Down`).
- [ ] Slash command popup menu (`/`) for block insertion.

---

### Phase 3: Real-time Collaboration & Concurrency (Sprint 3)
- [ ] Socket.IO room lifecycle (`join_page`, `leave_page`) with database authorization checks.
- [ ] Presence indicators: active collaborator avatar stack in header.
- [ ] Caret and cursor tracking: broadcasting user cursor offset and active block focus.
- [ ] Real-time block mutation broadcasting (`client:block_op` -> `server:block_applied`).
- [ ] Optimistic concurrency verification: deterministic version check (`expectedVersion`).
- [ ] Conflict detection (`server:block_rejected` with `VERSION_CONFLICT`) and client reconciliation toast.
- [ ] Disconnection recovery and state resynchronization.

---

### Phase 4: Comments, Sharing & Version History (Sprint 4)
- [ ] Block-level comment threads (`POST /blocks/:id/comments`, resolve toggle).
- [ ] Share links generator with customizable view/edit permissions.
- [ ] Page version snapshotting service (periodic auto-snapshots + manual naming).
- [ ] Version history drawer and one-click revision rollback.
- [ ] In-app notification center for mentions and invites.

---

### Phase 5: Imports, Search & Final Polish (Sprint 5)
- [ ] ChatGPT, Claude, and Gemini export JSON import parser.
- [ ] Markdown file importer.
- [ ] Content sanitization against script injection and prototype pollution.
- [ ] Workspace full-text search across titles and block content.
- [ ] Comprehensive WCAG 2.1 AA accessibility audit (screen reader test, contrast, keyboard traps).
- [ ] End-to-end integration test suite and final release candidate.

## Phase 3 local delivery

Typed databases, six shared views, row pages, CSV and Markdown export, CSV import and database trash are implemented. The editor entry point ships with the phase 4 block schema. Relation, rollup and row templates remain stretch work.

## Phase 4 local delivery

The current upgrade plan uses phase 4 for editor extensions. See PHASE_4_EDITOR.md for the rich blocks, attachments and links. See PHASE_3_DATABASES.md for phase 3. Historical sprint numbers above refer to the original backend plan.

## Current final-features branch status (2026-12-20)

Phase 5 has partial UI delivery: profile/workspace settings, membership role controls, theme modes, command palette actions, page icon/cover controls, page display preferences, keyboard shortcut help, local sidebar favorites/recents/collapse persistence, breadcrumbs, four built-in templates, and local user/workspace-scoped saved templates. Phase 5 remains incomplete; page-tree drag/reorder, server-synced preferences/templates, onboarding, invite lifecycle polish, and the accessibility walkthrough are still outstanding.

Phase 6 has partial differentiators: extractive takeaways, read-only local flashcard review, pasted-transcript message selection, and page import provenance. Phase 7 has Vercel security headers and a release checklist, but its full route/security, accessibility, realtime, and performance audits are incomplete. The non-LLM decision and no-Playwright decision are recorded in ADR-008. See `docs/features/PHASE_5_7_STATUS.md` for the remaining items and current verification results.
