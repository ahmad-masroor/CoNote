# Comments Module (`apps/api/src/modules/comments`)

## Responsibilities
- Block-level discussion threads and inline comments.
- Comment creation, editing, deletion, and resolution status.
- Mentioning collaborators (`@username`) triggering notification events.

## Planned Structure
- `comments.router.ts`: REST routes (`POST /blocks/:id/comments`, `GET /blocks/:id/comments`, `PATCH /comments/:id`).
- `comments.service.ts`: Thread persistence, permissions, and mention parsing.
- `comments.model.ts`: MongoDB schema/interface for `CommentThread` and `CommentMessage`.
