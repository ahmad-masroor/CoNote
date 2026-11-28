# Pages Module (`apps/api/src/modules/pages`)

## Responsibilities
- Nested document tree hierarchy (parent/child pages).
- Page CRUD operations and metadata (title, icon, cover image, archived status).
- Page ordering and tree navigation.
- Soft-deletion and restoration of pages.

## Planned Structure
- `pages.router.ts`: REST routes (`POST /workspaces/:wId/pages`, `GET /pages/:id`, `PATCH /pages/:id`, `DELETE /pages/:id`, `GET /workspaces/:wId/page-tree`).
- `pages.service.ts`: Hierarchical page tree queries, parent validation, cycle prevention.
- `pages.model.ts`: MongoDB schema/interface for `PageDocument`.
