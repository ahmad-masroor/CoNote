# Stage 3: Hierarchical Pages & Page Tree

Stage 3 implements nested workspace pages, tree construction, hierarchy safety checks, and cascading soft-deletion/restoration in `@conote/contracts` and `@conote/api`.

## 1. Shared Contracts (`packages/contracts`)

- [pages.ts](../../packages/contracts/src/pages.ts): `PageSchema`, `PageTreeNodeSchema` (recursive `children`), `CreatePageRequestSchema`, `UpdatePageRequestSchema`.

## 2. MongoDB Collection & Indexes

| Collection | Model File | Key Fields | Indexes |
| :--- | :--- | :--- | :--- |
| `pages` | `apps/api/src/modules/pages/pages.model.ts` | `workspaceId`, `parentPageId`, `title`, `icon`, `coverUrl`, `orderIndex`, `isDeleted`, `deletedAt`, `createdBy` | `{ workspaceId: 1, parentPageId: 1, orderIndex: 1 }`, `{ workspaceId: 1, isDeleted: 1 }` |
| `blocks` | `apps/api/src/modules/blocks/blocks.model.ts` | `_id` (UUID v4), `pageId`, `workspaceId`, `type`, `content`, `properties`, `orderKey`, `version`, `isDeleted`, `deletedAt`, `createdBy`, `updatedBy` | `{ pageId: 1, isDeleted: 1, orderKey: 1 }`, `{ pageId: 1, orderKey: 1 }`, `{ pageId: 1, _id: 1 }`, `{ workspaceId: 1, pageId: 1 }` |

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
- `POST /api/v1/pages/:id/restore` — Restore soft-deleted page and its deleted subtree batch (detaches to root if `parentDepth + subtreeHeight > 8`).

### Page Blocks (`/api/v1/pages/:id/blocks` & `/api/v1/blocks`)
- `GET /api/v1/pages/:id/blocks` — Retrieve active blocks ordered ascending by fractional `orderKey` (`guest+`, usable for socket resync).
- `POST /api/v1/pages/:id/blocks` — Create a block (append, prepend, insert-between via `afterBlockId`/`beforeBlockId`, or explicit `orderKey`, with automatic page rebalancing on key precision exhaustion).
- `PATCH /api/v1/blocks/:id` — Update block `type`, `content`, or `properties` with atomic `expectedVersion` optimistic locking (`409 VERSION_CONFLICT`).
- `POST /api/v1/blocks/:id/move` — Reorder block via `orderKey` or neighbor IDs with atomic `expectedVersion` optimistic locking (`409 VERSION_CONFLICT`).
- `DELETE /api/v1/blocks/:id` — Soft-delete block with atomic `expectedVersion` check (body `{ expectedVersion }` or `?expectedVersion=`).

## 5. Shared Page Authorization & Block Concurrency
- `assertPageAccess` in `apps/api/src/modules/permissions/permissions.service.ts` provides a single authorization path for REST handlers and upcoming Socket.IO handlers (`VIEW_WORKSPACE` for reads, `EDIT_CONTENT` for writes, rejecting archived workspaces with `400 WORKSPACE_ARCHIVED` and deleted pages with `400 PAGE_DELETED`).
- Fractional order keys use ASCII-ordered base-62 strings (`0-9A-Za-z`) matching MongoDB lexicographic sorting.
- All block mutations perform an atomic `findOneAndUpdate` conditioned on `{ _id, pageId, workspaceId, isDeleted: false, version: expectedVersion }` and increment `version` on every write.
