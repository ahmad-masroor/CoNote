# Search Module (`apps/api/src/modules/search`)

- `search.schema.ts`: Zod schemas for `GET /api/v1/workspaces/:id/search` (`q`, `type`, `page`, `limit`).
- `search.service.ts`: Tenant-isolated, regex-escaped search over non-deleted page titles and active blocks with contextual snippets.
- `search.controller.ts` & `search.router.ts`: Rate-limited search endpoint enforcing `VIEW_WORKSPACE` permissions.
