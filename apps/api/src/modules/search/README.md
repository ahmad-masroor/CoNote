# Search Module (`apps/api/src/modules/search`)

## Responsibilities
- Full-text search across workspace page titles and block contents.
- Filtering results by page, date, tags, and creator.
- Fast index querying with MongoDB text indexes or compound search stages.

## Planned Structure
- `search.router.ts`: REST routes (`GET /api/v1/workspaces/:id/search`).
- `search.service.ts`: Query sanitization, text scoring, highlighting match snippets, and authorization enforcement.
