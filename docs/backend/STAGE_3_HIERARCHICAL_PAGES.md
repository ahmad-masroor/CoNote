# Stage 3: Hierarchical Pages & Page Tree

Stage 3 implements nested workspace pages, tree construction, hierarchy safety checks, and cascading soft-deletion/restoration in `@conote/contracts` and `@conote/api`.

## 1. Shared Contracts (`packages/contracts`)

- [pages.ts](../../packages/contracts/src/pages.ts): `PageSchema`, `PageTreeNodeSchema` (recursive `children`), `CreatePageRequestSchema`, `UpdatePageRequestSchema`.

## 2. MongoDB Collection & Indexes

| Collection | Model File | Key Fields | Indexes |
| :--- | :--- | :--- | :--- |
| `pages` | `apps/api/src/modules/pages/pages.model.ts` | `workspaceId`, `parentPageId`, `title`, `icon`, `coverUrl`, `orderIndex`, `isDeleted`, `deletedAt`, `createdBy` | `{ workspaceId: 1, parentPageId: 1, orderIndex: 1 }`, `{ workspaceId: 1, isDeleted: 1 }` |

## 3. Hierarchy & Security Invariants

- **Tenant Isolation**: Every page query and mutation verifies workspace membership through `assertWorkspaceAccess` (`VIEW_WORKSPACE` for reads; `EDIT_CONTENT` — `owner`, `admin`, `member` — for writes; `guest` is read-only). Cross-workspace `parentPageId` references are rejected (`404 PARENT_PAGE_NOT_FOUND`).
- **Cycle & Self-Parent Prevention**: `PATCH /api/v1/pages/:id` rejects `parentPageId === id` (`400 INVALID_PAGE_HIERARCHY`) and walks the ancestor chain to reject reparenting a page under any of its own descendants (`400 PAGE_CYCLE_DETECTED`).
- **Max Tree Depth (8 Levels)**: Both page creation and subtree reparenting enforce `MAX_PAGE_TREE_DEPTH = 8` (`400 MAX_PAGE_DEPTH_EXCEEDED`).
- **Cascading Soft Delete & Batch Restore**:
  - `DELETE /api/v1/pages/:id` performs a BFS across active descendants and soft-deletes the entire subtree with a shared `deletedAt` timestamp.
  - `POST /api/v1/pages/:id/restore` restores the target page and descendants sharing its `deletedAt` batch timestamp. If the restored page's parent is missing or still deleted, `parentPageId` is promoted to `null` (root level) so no page is orphaned.

## 4. Implemented REST Endpoints

### Workspace-Scoped (`/api/v1/workspaces/:wId`)
- `GET /api/v1/workspaces/:wId/pages` — Paginated flat list of pages (`?page=1&limit=20&includeDeleted=false&parentPageId=null|<pageId>`).
- `GET /api/v1/workspaces/:wId/page-tree` — Nested `PageTreeNode[]` sorted by `orderIndex`, then `createdAt`.
- `POST /api/v1/workspaces/:wId/pages` — Create a root or nested page (`orderIndex` auto-increments if omitted).

### Page-Scoped (`/api/v1/pages`)
- `GET /api/v1/pages/:id` — Retrieve page metadata (`?includeDeleted=true` to inspect soft-deleted pages).
- `PATCH /api/v1/pages/:id` — Update `title`, `icon`, `coverUrl`, `parentPageId`, or `orderIndex`.
- `DELETE /api/v1/pages/:id` — Soft-delete page and cascade to descendants.
- `POST /api/v1/pages/:id/restore` — Restore soft-deleted page and its deleted subtree batch.
