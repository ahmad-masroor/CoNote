# Phase 1 — Collaboration Core

**Feature note:** comments with threaded replies and structured mentions, notifications, version history, and authenticated Yjs presence.

## What users can do now

### Comments
- Open the right-hand **Comments** panel from the top bar or by hovering a block and choosing the comment icon.
- Start a thread on any block, reply to comments (one level deep — replies to replies attach to the thread root), edit your own text, delete your own comments (workspace owners/admins can delete any), and resolve or reopen a thread.
- Toggle **Show resolved**; open-thread counts appear on the page's Comments button and as badges on sidebar pages.
- Type `@` in a comment composer to pick a workspace member from a keyboard-navigable list. Mentions are stored as explicit user IDs (`mentions`) and validated server-side; only workspace members can be mentioned.
- Clicking a thread or **Jump to block** scrolls to and flashes the anchored block. Comment activity updates live for collaborators; failed optimistic actions roll back with a toast. Guests have read-only access.
- Comments deep-link from notifications (`?block=…&comment=…`) and refresh on socket reconnect.

### Notifications
- The workspace top bar has a **bell** with an unread badge and a compact dropdown; **View all** opens `/notifications`.
- Mark one notification read (click or explicit button), mark all read, filter unread, refresh, and load more pages.
- New notifications arrive live over Socket.IO and deep-link to the page, block, and comment; invites/role changes can switch workspace.

### Version history
- **History** in the editor top bar opens a snapshot dialog with creation time, author, block count, and labels (Named, Pre-restore, Auto).
- Preview a snapshot read-only or diff it against the current page (block-level added/removed/changed rows plus inline `<del>/<ins>` text diff; large blocks fall back to a bounded token prefix/suffix diff).
- Save the current page as a named version, rename an existing version, and restore with confirmation. Restore captures a pre-restore snapshot of the current page first.
- Automatic snapshots are pruned boundedly: newest 10 kept, at most one per UTC day beyond that, newest 50 considered. Pre-restore snapshots are kept to the newest 10 per page. Manual/named versions are capped at 100 per page; creating/naming beyond that returns `VERSION_LIMIT_REACHED`, which the history dialog explains and prevents before submission.
- Collaborators receive a toast when someone else restores and the editor refreshes safely; local unsaved drafts stay in the editor and any conflict is offered through the existing conflict UI.

### Yjs cursor presence
- Mouse cursors still work, but `/yjs/<pageId>` now requires a short-lived single-use ticket from `POST /api/v1/pages/:id/yjs-ticket`. The server verifies page/workspace membership, derives awareness identity itself, enforces connection/room/message/rate caps, and closes sockets on permission revocation. No long-lived tokens appear in WebSocket URLs.

## Demo data

`npm run seed` (development/test only) now seeds the existing demo workspace with:
- blocks on **Getting Started** and **Team Meeting Notes**,
- a two-comment thread with a structured mention,
- a named **Getting Started baseline** snapshot,
- a public read-only share link on Getting Started,
- **Tasks** (table/kanban/calendar views, 3 rows) and **Reading list** (gallery view, 2 rows) databases,
- an imported ChatGPT **launch-checklist.json** record on Team Meeting Notes.

The seed is idempotent and refuses to run when `NODE_ENV=production`.

## Snapshot storage size — local measurement and M0 estimate

Atlas M0 was not directly reachable from this work environment (`.env` uses a placeholder Atlas host), so document sizes were measured with the MongoDB BSON serializer used by the driver; sizes are identical on Atlas for uncompressed documents.

| Representative snapshot | Blocks | BSON bytes | Approx. per block |
| :--- | ---: | ---: | ---: |
| Seeded **Getting Started baseline** | 6 | 2,965 B (~2.9 KiB) | ~451 B |
| Synthetic typical page (~120 chars/block) | 50 | 28,575 B (~27.9 KiB) | ~572 B |
| Synthetic large page (~120 chars/block) | 500 | 285,425 B (~278.7 KiB) | ~571 B |

- **Average per block:** roughly **0.57 KB** (plus ~0.5 KB per snapshot document overhead) for paragraph-sized blocks; a seeded 6-block demo snapshot is ~2.9 KB.
- **M0 capacity context:** M0 provides 512 MiB (~537 MB) shared with all collections and indexes. At ~28.6 KB per 50-block snapshot, raw capacity is roughly 18,000 snapshots; leaving headroom for other collections/indexes (~50–60% usable) suggests roughly 9,000–11,000 such snapshots. Per page, the 50-snapshot automatic cap bounds automatic history to about 1.4 MB for a page with 50-block content. Follow-up caps bound the other classes: newest 10 pre-restore snapshots and at most 100 manual/named versions per page (about 3 MB for a 50-block page at the manual/named cap). Exempt-snapshot caps are documented in `API_CONTRACT.md` and enforced server-side.
- 500-block pages at ~285 KB per snapshot reach the 50-snapshot automatic cap at ~14 MB per page; retention keeps long pages bounded in count, not in bytes.

## Security notes

- **Share links:** public links remain strictly read-only. Phase 2 implements the two supported modes (public read-only and workspace members only); `comment`/`edit` permission values are reserved and ignored, and no anonymous or cross-workspace comment/edit sessions exist.
- **`GET /api/v1/users/search`:** removed in the Phase 1 follow-up after review. It was exact-email only, but any authenticated user could confirm whether an arbitrary email had an account and retrieve that user's `UserSummary` (name, avatar URL, color, email). The mention picker uses the workspace members list; workspace invites resolve accounts server-side and are now rate-limited per actor (`INVITE_RATE_LIMIT_*`, default 20 requests / 15 minutes).
- **Yjs ticket store** is process-memory only (single Render instance). It is bounded to 5,000 entries with lazy pruning; multi-instance scaling would require shared storage or removal of the endpoint.

## Contract and API additions

- `POST /api/v1/pages/:id/yjs-ticket` (201 `{ ticket, expiresAt }`; view access; 30s single-use).
- `GET /api/v1/pages/:id/comments?includeResolved=…` (`meta: { unresolvedThreads, total }`).
- `GET /api/v1/workspaces/:id/comments/unresolved-counts`.
- `PATCH /api/v1/versions/:id` (rename with `{ title }`).
- Extended `POST /api/v1/blocks/:id/comments` with `parentId`, structured `mentions`; notification DTOs gain `blockId`/`commentId`; version summaries gain `isPreRestore`, `author`.

See `docs/contracts/API_CONTRACT.md`, `openapi.yaml`, `REALTIME_PROTOCOL.md`, and `DATA_MODEL.md` for the full Phase 1 updates.
