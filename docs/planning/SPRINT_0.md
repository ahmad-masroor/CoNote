# Sprint 0: Foundation, Architecture & Contracts Charter

## 1. Objective

Sprint 0 establishes the technical and organizational foundation of the CoNote repository before feature implementation begins. The goal is to settle critical architectural contracts, directory conventions, and automated pipelines, ensuring all team members can build upon a stable and consistent codebase.

---

## 2. Sprint 0 Scope & Deliverables

### Technical Deliverables
- [x] **Monorepo Setup**: Root `package.json` with npm workspaces (`apps/api`, `apps/web`, `packages/contracts`).
- [x] **TypeScript Configuration**: Shared `tsconfig.base.json` targeting ES2022 with strict type-checking.
- [x] **Shared Contracts Package**: `@conote/contracts` defining canonical block schemas, real-time event types, and API response/error models.
- [x] **Backend Skeleton**: Express.js app factory with security middleware (Helmet, CORS), structured logger, centralized error handling, and safe `/health` probes.
- [x] **Real-time Server Skeleton**: Socket.IO initialization with connection lifecycle logging and graceful shutdown listeners.
- [x] **Frontend Web Shell**: Zero-dependency vanilla HTML5/CSS3/ES Module application shell with accessible layout, design tokens (`tokens.css`), and centralized observable state store.
- [x] **Automated Testing & CI**: Vitest test runner, Supertest integration tests for health endpoints, and GitHub Actions CI workflow.
- [x] **Documentation Library**: Product specification, architecture diagrams, data model, technical contracts, security guide, and roadmap.

---

## 3. Guiding Principles & Working Agreements

1. **No Unreviewed Commits on `main`**: All work happens on feature branches (`feature/*`) and merges through pull requests.
2. **Contract-First Development**: Features are defined in `@conote/contracts` before API endpoints and client views are implemented.
3. **No Hidden Magic**: Pure standards-based vanilla frontend architecture. No hidden bundler configurations or unnecessary dependencies.
4. **Deterministic Concurrency**: Respect the per-block optimistic locking contract. Stale writes must be detected and rejected gracefully.

---

## 4. Sprint 0 Acceptance Criteria

- [x] Running `npm install` installs cleanly across all workspaces without dependency errors.
- [x] Running `npm run typecheck` passes with zero errors.
- [x] Running `npm run test` executes automated tests and passes 100%.
- [x] `GET /health` and `GET /api/v1/health` return status 200 with standard payload and no leaked secrets.
- [x] Frontend shell opens and renders without console runtime errors.
- [x] All documentation links are verified and point to existing files.
