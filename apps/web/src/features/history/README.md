# History Feature (`apps/web/src/features/history`)

## Responsibilities
- Page version history drawer showing saved revisions over time.
- Comparing and previewing past versions.
- Triggering full page rollback/restore to a past version.

## Structure
- `history.view.js`: Renders timeline of snapshots with user avatars.
- `history.service.js`: Calls `/api/v1/pages/:id/versions`.
