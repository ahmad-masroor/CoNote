# Sharing Feature (`apps/web/src/features/sharing`)

## Responsibilities
- Share modal opened via the "Share" header button.
- Managing workspace member access levels (View, Comment, Edit).
- Public link toggle with copyable shareable URL.

## Structure
- `share-modal.view.js`: Renders modal overlay for managing sharing.
- `sharing.service.js`: Calls `/api/v1/pages/:id/share-links`.
