# Versions Module (`apps/api/src/modules/versions`)

- `versions.model.ts`: `VersionSnapshotModel` (`version_snapshots` collection: `pageId`, `workspaceId`, `versionNumber`, `title`, `blocksData`, `createdBy`).
- `versions.schema.ts`: Zod schemas for snapshot creation, listing, detail lookup, and rollback.
- `versions.service.ts`: Monotonic snapshot capture, block restoration incrementing versions cleanly, and Socket.IO broadcasts (`server:version_restored` + `server:block_applied`).
- `versions.controller.ts` & `versions.router.ts`: `GET/POST /api/v1/pages/:id/versions`, `GET /api/v1/versions/:id`, `POST /api/v1/pages/:id/versions/:vId/restore`.
