# Sharing Module (`apps/api/src/modules/sharing`)

## Responsibilities
- Public and private share link generation with customizable access (`view-only`, `can-comment`, `can-edit`).
- Optional share link expiration and password protection.
- Managing external guest invites to specific pages.

## Planned Structure
- `sharing.router.ts`: REST routes (`POST /pages/:id/share-links`, `GET /pages/:id/share-links`, `DELETE /share-links/:id`).
- `sharing.service.ts`: Secure token generation, validation of share links, and guest session handling.
- `sharing.model.ts`: MongoDB schema/interface for `ShareLinkDocument`.
