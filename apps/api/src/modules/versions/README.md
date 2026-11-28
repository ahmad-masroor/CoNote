# Versions Module (`apps/api/src/modules/versions`)

## Responsibilities
- Periodic and manual page snapshot creation.
- Version history listing with change summaries, timestamps, and editor attribution.
- Snapshot preview and full page restoration to previous revisions.

## Planned Structure
- `versions.router.ts`: REST routes (`GET /pages/:id/versions`, `GET /versions/:id`, `POST /pages/:id/versions/restore`).
- `versions.service.ts`: Snapshotting block arrays, compression, and atomic rollback procedures.
- `versions.model.ts`: MongoDB schema/interface for `PageVersionSnapshot`.
