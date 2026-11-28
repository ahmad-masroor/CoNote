# Stage 5 & Export Security Self-Audit

**Audit Date:** 2026-11-28  
**Branch:** `feature/backend-foundation`  
**Scope:** Notifications, Comments, Sharing, Versions (including 10-minute debounced auto-snapshots), Workspace Search, Imports (AI chat & Markdown), and Page Exports.

---

## 1. Endpoint Authorization & Input Security Matrix

| Endpoint | Auth Required | Authorization Helper & Roles | Archived WS / Deleted Page | Cross-Tenant Isolation | ID / Input Caps & Sanitization | Rate Limit | Response Hygiene |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/v1/notifications` | Yes (`requireAuth`) | Self (`userId = req.user.id`) | User-scoped inbox | Query filtered strictly by `userId` | `ListNotificationsQuerySchema` (`.strict()`, `limit <= 100`) | `createApiRateLimiter()` | `Notification` DTO only |
| `PATCH /api/v1/notifications/:id/read` | Yes (`requireAuth`) | Self (`{ _id, userId }`) | User-scoped inbox | Atomic `findOneAndUpdate({ _id, userId })` (`404` if foreign) | `OBJECT_ID_REGEX` (`400 VALIDATION_ERROR`) | `createApiRateLimiter()` | `Notification` DTO only |
| `POST /api/v1/notifications/read-all` | Yes (`requireAuth`) | Self (`{ userId, isRead: false }`) | User-scoped inbox | Scoped to authenticated `userId` | None (empty body/params) | `createApiRateLimiter()` | `{ markedReadCount }` |
| `GET /api/v1/blocks/:id/comments` | Yes (`requireAuth`) | `assertPageAccess` (`VIEW_WORKSPACE`: `guest`+) | Archived allowed; deleted page/block -> `404` | `assertPageAccess` + query `{ blockId, workspaceId }` | `BlockCommentsParamSchema` (UUID) | `createApiRateLimiter()` | `Comment` DTO (`author` omits `passwordHash`) |
| `POST /api/v1/blocks/:id/comments` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`: `member`+) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED`; deleted block -> `404` | Notifications lookup restricted to `WorkspaceMembershipModel.find({ workspaceId })` | UUID param; `content` 1..2000 chars (`.strict()`) | `createApiRateLimiter()` | `Comment` DTO (`201`) |
| `PATCH /api/v1/comments/:id` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`); `content` edit author-only (`403`); `isResolved` `member`+ | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | `findOneAndUpdate({ _id, workspaceId: existing.workspaceId })` | `OBJECT_ID_REGEX`; `.strict()` body (`content` 1..2000) | `createApiRateLimiter()` | `Comment` DTO |
| `DELETE /api/v1/comments/:id` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`) + author or `owner`/`admin` (`403`) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | `deleteOne({ _id, workspaceId: existing.workspaceId })` | `OBJECT_ID_REGEX` | `createApiRateLimiter()` | `{ deleted: true, id }` |
| `POST /api/v1/pages/:id/share-links` | Yes (`requireAuth`) | `assertPageAccess` (`MANAGE_SETTINGS`: `owner`/`admin` only) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | Bound to verified `page._id` and `workspace._id` | `OBJECT_ID_REGEX`; `.strict()`, future `expiresAt`, 192-bit opaque token | `createApiRateLimiter()` | `ShareLink` DTO |
| `GET /api/v1/pages/:id/share-links` | Yes (`requireAuth`) | `assertPageAccess` (`MANAGE_SETTINGS`: `owner`/`admin` only) | Archived allowed; deleted page -> `404` | Query `{ pageId, workspaceId }` + active expiry | `OBJECT_ID_REGEX` | `createApiRateLimiter()` | `ShareLink[]` |
| `GET /api/v1/share-links/:token` | Conditional (`isPublic: false` requires Bearer) | Anonymous READ-ONLY if `isPublic`; `assertWorkspaceAccess(..., VIEW_WORKSPACE)` if private | `410 SHARE_LINK_EXPIRED`; deleted page -> `404`; active blocks only | Private requires membership; public scoped to `share.pageId` & `share.workspaceId` | `ShareTokenParamSchema` (16..128 chars) | `createApiRateLimiter()` | Token omitted from `share` object; blocks omit `isDeleted` |
| `DELETE /api/v1/share-links/:id` | Yes (`requireAuth`) | `assertPageAccess` (`MANAGE_SETTINGS`, `requireActiveWorkspace: true`) | Archived -> `400 WORKSPACE_ARCHIVED` | `deleteOne({ _id, workspaceId: existing.workspaceId })` | `OBJECT_ID_REGEX` | `createApiRateLimiter()` | `{ deleted: true, id }` |
| `GET /api/v1/pages/:id/versions` | Yes (`requireAuth`) | `assertPageAccess` (`VIEW_WORKSPACE`: `guest`+) | Archived allowed; deleted page -> `404` | `assertPageAccess` + query `{ pageId, workspaceId }` | `OBJECT_ID_REGEX`, `PaginationQuerySchema` | `createApiRateLimiter()` | `VersionSnapshotSummary[]` |
| `POST /api/v1/pages/:id/versions` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`: `member`+) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | Derived from verified `workspace._id` | `OBJECT_ID_REGEX`, `title <= 200`, `.strict()` | `createApiRateLimiter()` | `VersionSnapshotSummary` |
| `GET /api/v1/versions/:id` | Yes (`requireAuth`) | `assertPageAccess` (`VIEW_WORKSPACE`: `guest`+) | Archived allowed; deleted page -> `404` | `assertPageAccess(snapshot.pageId, userId, ...)` | `OBJECT_ID_REGEX` | `createApiRateLimiter()` | `VersionSnapshotDetail` |
| `POST /api/v1/pages/:id/versions/:vId/restore` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`: `member`+) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | Snapshot + block mutations strictly scoped by `{ pageId, workspaceId }` | `OBJECT_ID_REGEX` for `:id` and `:vId` | `createApiRateLimiter()` | `{ version, blocks }` |
| `GET /api/v1/workspaces/:id/search` | Yes (`requireAuth`) | `assertWorkspaceAccess` (`VIEW_WORKSPACE`: `guest`+) | Archived allowed; deleted pages & blocks excluded | Scoped to `workspaceId` & active page IDs only | `OBJECT_ID_REGEX`; `q` 1..100 chars escaped via `escapeRegExp`; `limit <= 50` | `createApiRateLimiter()` | `SearchResultItem[]` (snippets only) |
| `POST /api/v1/pages/:id/import-ai-chat` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`: `member`+) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | Blocks stamped with verified `page._id` & `page.workspaceId` | `5MB` body limit (`413`), `500` blocks/req, `5000`/page, depth<=32, prototype keys blocked, XSS sanitized | `createImportRateLimiter()` | `{ importRecord, blocks, blocksCreated }` |
| `POST /api/v1/pages/:id/import-markdown` | Yes (`requireAuth`) | `assertPageAccess` (`EDIT_CONTENT`: `member`+) | Archived -> `400 WORKSPACE_ARCHIVED`; deleted page -> `400 PAGE_DELETED` | Blocks stamped with verified `page._id` & `page.workspaceId` | `5MB` body limit (`413`), `500` blocks/req, `5000`/page, XSS/URI sanitized, filename sanitized | `createImportRateLimiter()` | `{ importRecord, blocks, blocksCreated }` |
| `GET /api/v1/pages/:id/export` | Yes (`requireAuth`) | `assertPageAccess` (`VIEW_WORKSPACE`: `guest`+) | Archived allowed; deleted page -> `404` | `assertPageAccess` + blocks scoped `{ pageId, workspaceId, isDeleted: false }` | `OBJECT_ID_REGEX`, `format` (`markdown \| json`), content sanitized, `Content-Disposition` filename sanitized | `createApiRateLimiter()` | Markdown text or `{ page, blocks }` |

---

## 2. Specific Verification Checks & Findings

### Finding 1 — Wrapped JSON Prototype-Pollution Bypass Check on `/import-ai-chat` (`MEDIUM` -> **Fixed**)
- **Observation:** `importAiChatHandler` checked raw strings with `safeJsonParse` and checked unwrapped objects inside `importAiChatIntoPage` via `assertSafeObjectStructure`. However, when `req.body` was an object wrapping `{ data, sourceType, fileName }`, `ImportAiChatWrapperRequestSchema.parse(req.body)` only inspected enumerable keys via Zod `.strict()` before `assertSafeObjectStructure(payload)` inspected `wrapped.data`, leaving an edge case where an own `"__proto__"` key on the top-level wrapper object itself might not trigger structural rejection before parsing.
- **Fix:** Added `assertSafeObjectStructure(req.body)` for any object `req.body` inside `importAiChatHandler` before parsing the wrapper fields, plus a regression test in `apps/api/src/integration/stage5.integration.test.ts`.

### Finding 2 — Mention Substring Matching (`LOW` -> **Fixed**)
- **Observation:** `dispatchCommentAndMentionNotifications` previously matched `@${name}` with `String.prototype.includes()`, which could false-positive when one member's name was a prefix of another's (e.g., `"@Al"` matching `"@Alice"`).
- **Fix:** Updated matching in `apps/api/src/modules/comments/comments.service.ts` to enforce word/punctuation boundaries around `@${tag}` via an escaped `RegExp`. Verified workspace-member scoping remains constrained to `WorkspaceMembershipModel.find({ workspaceId })`.

### Finding 3 — Explicit `workspaceId` Query Scoping on `listPageVersions` (`LOW` -> **Fixed**)
- **Observation:** `listPageVersions` checked `assertPageAccess` cleanly, then queried `VersionSnapshotModel` using `{ pageId }` only.
- **Fix:** Updated `listPageVersions` to query `{ pageId, workspaceId: workspace._id }` for defense-in-depth multi-tenant scoping consistent with `docs/security/SECURITY.md §3.1`.

### Finding 4 — Share Token Storage & Lookup (`MEDIUM` — Documented / Accepted Tradeoff)
- **Observation:** `ShareLinkModel` stores the 192-bit CSPRNG token (`generateOpaqueToken(24)`) directly so `owner`/`admin` callers can retrieve active shareable links via `GET /api/v1/pages/:id/share-links`, and `getSharedPageByToken` queries via `ShareLinkModel.findOne({ token })` (B-tree index lookup rather than HMAC/SHA-256 hashed lookup).
- **Risk Assessment:** Brute-force probability against 192-bit `base64url` tokens over HTTP (rate-limited at 100 req / 15 min) is negligible; exposure is limited to database read compromise.
- **Future Hardening:** If share tokens should be displayed only once at creation time, store `hashToken(token)` (SHA-256) in `ShareLinkModel` and strip plaintext tokens from `GET /pages/:id/share-links`.

### Finding 5 — `UserSummary` Email Presence in Comment Author DTO (`LOW` — Informational)
- **Observation:** `Comment.author` uses the shared `UserSummary` DTO (`id`, `email`, `fullName`, `avatarUrl`, `color`), meaning workspace members reading comments also receive the author's workspace email (already visible in `GET /workspaces/:id/members`). Anonymous `GET /share-links/:token` does **not** return comments or user emails.
- **Status:** Intentionally preserved for wire compatibility with `@conote/contracts` `UserSummarySchema`.

### Verified Clean Checks
- **Search ReDoS Protection:** `escapeRegExp` escapes `[.*+?^${}()|[\]\\]` and `WorkspaceSearchRequestSchema` caps `q` at 100 characters.
- **Import XSS & Depth Safety:** `sanitizeImportedText` iteratively removes `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<meta>`, `<base>`, `<form>`, inline `on*=` attributes, and control-char-padded `javascript:` / `vbscript:` / `data:text/html` URIs; `assertSafeObjectStructure` caps object nesting depth at 32.
- **No Sensitive Leakage in Blocks/Comments/Shares:** Active `Block` DTOs omit `isDeleted` and `deletedAt`; public `GET /share-links/:token` does not echo `token` inside `data.share`; error stack traces are never exposed outside development logs (`app.test.ts` verified).
