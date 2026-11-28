# Sharing Module (`apps/api/src/modules/sharing`)

- `sharing.model.ts`: `ShareLinkModel` (`shares` collection: `pageId`, `workspaceId`, `token` unique, `permission: 'view' | 'comment' | 'edit'`, `isPublic`, `expiresAt`, `createdBy`).
- `sharing.schema.ts`: Zod schemas for share creation, token retrieval, and link revocation.
- `sharing.service.ts`: Token minting (`admin`/`owner`), expiration & public/private enforcement, and revocation.
- `sharing.controller.ts` & `sharing.router.ts`: `POST/GET /api/v1/pages/:id/share-links`, `GET /api/v1/share-links/:token`, `DELETE /api/v1/share-links/:id`.
