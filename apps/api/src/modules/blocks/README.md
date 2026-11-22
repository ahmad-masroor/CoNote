# Blocks Module (`apps/api/src/modules/blocks`)

## Responsibilities
- Block persistence and retrieval for page documents.
- Granular block operations: insert, update, move, delete.
- Deterministic conflict detection via version numbers (per-block last-write-wins with optimistic lock verification).
- Re-ordering blocks using deterministic fractional order keys.

## Planned Structure
- `blocks.router.ts`: REST routes (`GET /pages/:pId/blocks`, `POST /pages/:pId/blocks`, `PATCH /blocks/:id`, `DELETE /blocks/:id`, `POST /blocks/:id/move`).
- `blocks.service.ts`: Block mutation execution, version incrementation, and conflict rejection.
- `blocks.model.ts`: MongoDB schema/interface for `BlockDocument`.
