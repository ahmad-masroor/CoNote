# Comments Module (`apps/api/src/modules/comments`)

- `comments.model.ts`: `CommentModel` (`comments` collection: `blockId`, `pageId`, `workspaceId`, `authorId`, `content`, `isResolved`, `resolvedBy`).
- `comments.schema.ts`: Zod validation schemas for block comment creation, editing/resolution, and IDs.
- `comments.service.ts`: Permission-checked CRUD, `@mention` + block-author notification dispatch, and `server:comment_created` / `server:comment_updated` / `server:comment_deleted` broadcasts.
- `comments.controller.ts` & `comments.router.ts`: `GET/POST /api/v1/blocks/:id/comments`, `PATCH/DELETE /api/v1/comments/:id`.
