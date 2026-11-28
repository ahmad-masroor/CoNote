# Versions Module (`apps/api/src/modules/versions`)

- `versions.model.ts`: `VersionSnapshotModel` (`version_snapshots` collection: `pageId`, `workspaceId`, `versionNumber`, `title`, `blocksData`, `isAutomatic`, `createdBy`).
- `versions.schema.ts`: Zod param schemas and shared contracts imports for snapshot creation, listing, detail lookup, and rollback.
- `versions.service.ts`: Monotonic manual snapshots, 10-minute debounced automatic snapshots (`createAutoSnapshotIfDue`) triggered on block mutations, block restoration incrementing versions cleanly, and Socket.IO broadcasts (`server:version_restored` + `server:block_applied`).
- `versions.controller.ts` & `versions.router.ts`: `GET/POST /api/v1/pages/:id/versions`, `GET /api/v1/versions/:id`, `POST /api/v1/pages/:id/versions/:vId/restore`.
