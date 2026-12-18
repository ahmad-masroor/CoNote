# Phase 2 — Sharing, Public Pages, Trash, Export, and Duplication

## What users can do now

### Page menu & share dialog
- Every page top bar has a **Page menu** with **Share…**, **Export as Markdown**, **Export as JSON**, **Print / Save as PDF**, and **Duplicate page…**.
- **Share** (owners/admins) opens a dialog with:
  - **Share links:** two modes only — **Public read-only** (`isPublic: true`) or **Workspace members only** (`isPublic: false`). Links always open pages read-only; the UI only creates `view` links. `comment`/`edit` values are accepted by the contract for compatibility but are documented as reserved and ignored.
  - Optional expiry date/time, copy link, revoke (with confirmation), and active link list showing mode/expiry.
  - **Who has access:** workspace members with roles, plus active links (from `GET /pages/:id/access`, admin/owner only).
  - **Invite a workspace member:** existing-account email invite as `member` or `guest`; rate-limited per actor (`INVITE_RATE_LIMIT_*`, default 20 / 15 min). Members and guests see a read-only access list and an explanatory note.
- Share link changes are broadcast as `server:share_links_updated` so open dialogs refresh live.

### Public page view (`#/s/:token`)
- Standalone read-only rendering with no workspace chrome, brand header, page title, and read-only block renderer.
- The document sets `noindex,nofollow` while the shared view is mounted.
- Clear states for expired links (`410`), revoked/unknown links (`404`), private links that need sign-in (`401`), and non-member access (`403`).
- **Duplicate to my workspace** for signed-in users: pick an editable workspace and the shared page + blocks are copied there; you are navigated to the new page. Signed-out visitors are invited to sign in. Expired/private links enforce server-side rules.
- Token lookups are rate-limited per IP (`SHARE_LINK_RATE_LIMIT_*`, default 60 / 15 min).

### Trash (`#/trash`)
- Sidebar **Trash** page with search (debounced, server-side), pagination, loading/empty/error states, and live refresh on `server:trash_updated` / `server:page_restored`.
- Shows trashed root pages with deleted timestamp and subpage count.
- **Restore** for members+ (reuses `POST /pages/:id/restore`; subtree batch is restored).
- **Delete forever** for owners/admins with confirmation (`DELETE /pages/:id/permanent`), cascading blocks, comments, share links, versions, notifications, import records, chat import records, and block batch receipts.
- **Empty trash** for owners/admins with confirmation (`DELETE /workspaces/:wId/trash`), processed in bounded batches; UI reports if `hasMore` remains.
- **30-day lazy purge:** listing trash lazily purges pages deleted more than 30 days ago in bounded, idempotent batches (50 pages per batch, max 4 batches per request). Guests can view trash; destructive actions are hidden. Databases join trash in Phase 3.

### Export
- **Export as Markdown** downloads the backend's sanitized Markdown attachment; **Export as JSON** downloads a formatted JSON file built from the export endpoint's `{ page, blocks }` data.
- **Print / Save as PDF** invokes the browser print dialog. A `@media print` stylesheet hides navigation, sidebars, top bars, comments, menus, and dialogs, and expands the document for clean PDF output. There is no server-side PDF.

### Duplicate page
- **Duplicate page…** opens a confirmation dialog with an **Include sub-pages** checkbox.
- Limits enforced server-side: 100 pages, 2,000 blocks, max nesting depth 8; clear errors are shown (`DUPLICATE_LIMIT_EXCEEDED`, `MAX_PAGE_DEPTH_EXCEEDED`). New pages appear in the tree live via `server:page_created`.

## Backend additions
- `GET /api/v1/pages/:id/access` (owner/admin) → page members + active share links.
- `POST /api/v1/pages/:id/duplicate` (member+) → duplicate page/subtree with limits.
- `POST /api/v1/share-links/:token/duplicate` (authenticated; target workspace edit access) → duplicate shared page.
- `GET /api/v1/workspaces/:wId/trash` (member+ including guests; paginated, searchable, lazy purge).
- `DELETE /api/v1/pages/:id/permanent` (owner/admin) and `DELETE /api/v1/workspaces/:wId/trash` (owner/admin).
- Share-token lookup limiter (`SHARE_LINK_RATE_LIMIT_*`), `server:share_links_updated`, `server:trash_updated`.

## Limits, permissions, and realtime notes
- All new endpoints enforce workspace roles and page access using the shared permissions helpers; negative integration tests cover guests/members/outsiders.
- Share links remain strictly read-only: anonymous or cross-workspace comment/edit sessions are intentionally **not** built.
- Duplicate/permanent delete/empty trash are documented in `API_CONTRACT.md`, `openapi.yaml`, `REALTIME_PROTOCOL.md`, and `DATA_MODEL.md`.
- No existing production data migration is required: `ShareLink` documents already had `isPublic`/`permission`; new behavior is semantic only. Trash uses existing `isDeleted`/`deletedAt` fields.

## Config changes
- New `SHARE_LINK_RATE_LIMIT_WINDOW_MS` (default `900000`) and `SHARE_LINK_RATE_LIMIT_MAX_REQUESTS` (default `60`). See `.env.example` and `LOCAL_TESTING.md`.
