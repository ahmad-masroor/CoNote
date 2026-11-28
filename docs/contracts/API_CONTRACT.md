# Technical Contract: REST API Specification

## 1. General API Conventions

- **Base URL Prefix**: `/api/v1`
- **Request / Response Format**: All requests and responses use `Content-Type: application/json; charset=utf-8` (unless performing multipart file uploads for imports).
- **Authentication**: Bearer token via HTTP Header:
  ```http
  Authorization: Bearer <jwt_access_token>
  ```
- **Standard Success Response Envelope**:
  ```json
  {
    "success": true,
    "data": { ... },
    "meta": { ... }
  }
  ```
- **Standard Error Response Envelope**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Human-readable explanation",
      "details": [
        {
          "field": "title",
          "message": "Title must be at least 1 character"
        }
      ],
      "timestamp": "2026-10-13T03:30:00.000Z",
      "path": "/api/v1/workspaces"
    }
  }
  ```
- **Pagination Conventions**:
  - Query parameters: `?page=1&limit=20` (maximum limit: 100).
  - Metadata envelope:
    ```json
    "meta": {
      "page": 1,
      "limit": 20,
      "total": 45,
      "totalPages": 3,
      "hasMore": true
    }
    ```

---

## 2. Endpoint Groups Catalog

### 2.1 System & Health
- `GET /health`: Quick root liveness probe.
- `GET /api/v1/health`: Detailed API service status.

### 2.2 Authentication & User Profile
- `POST /api/v1/auth/register`: Create user account (`email`, `password`, `fullName`); returns `{ user, accessToken }` and sets `HttpOnly` `conote_refresh_token` cookie.
- `POST /api/v1/auth/login`: Authenticate; returns `{ user, accessToken }` and sets `HttpOnly` `conote_refresh_token` cookie.
- `POST /api/v1/auth/logout`: Invalidate current session using `conote_refresh_token` cookie and clear cookie (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`, else `403 CSRF_ORIGIN_MISMATCH`).
- `POST /api/v1/auth/logout-all`: Revoke all active sessions for authenticated user and clear cookie (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`).
- `POST /api/v1/auth/refresh`: Rotate `conote_refresh_token` cookie and return `{ user, accessToken }` (requires `Origin`/`Referer` matching `CLIENT_ORIGIN`, else `403 CSRF_ORIGIN_MISMATCH`).
- `GET /api/v1/auth/me`: Get authenticated user profile.
- `PATCH /api/v1/users/me`: Update display name or preferences.

#### Frontend Auth Integration
- Include `credentials: 'include'` on `/api/v1/auth/*` `fetch()` calls so the browser sends/receives the `conote_refresh_token` cookie.
- Do not store refresh tokens in JavaScript or `localStorage`; keep the short-lived `accessToken` in memory.
- On `401` from an API call, call `POST /api/v1/auth/refresh` once and retry the request; if refresh fails, redirect to login.

### 2.3 Workspaces & Memberships
- `POST /api/v1/workspaces`: Create a new workspace (`name`, `slug`).
- `GET /api/v1/workspaces`: List workspaces the authenticated user belongs to.
- `GET /api/v1/workspaces/:id`: Retrieve workspace details.
- `PATCH /api/v1/workspaces/:id`: Update workspace settings (Admin/Owner only).
- `DELETE /api/v1/workspaces/:id`: Soft-delete or archive workspace (Owner only).
- `GET /api/v1/workspaces/:id/members`: List workspace members and roles.
- `POST /api/v1/workspaces/:id/members`: Invite user to workspace (`email`, `role`).
- `PATCH /api/v1/workspaces/:id/members/:userId`: Change member role.
- `DELETE /api/v1/workspaces/:id/members/:userId`: Remove user from workspace.

### 2.4 Hierarchical Pages
- `GET /api/v1/workspaces/:wId/pages`: Flat paginated list of workspace pages.
- `GET /api/v1/workspaces/:wId/page-tree`: Hierarchical nested tree of pages for navigation.
- `POST /api/v1/workspaces/:wId/pages`: Create page (`title`, `parentPageId`, `icon`).
- `GET /api/v1/pages/:id`: Retrieve page metadata.
- `PATCH /api/v1/pages/:id`: Update page (`title`, `icon`, `coverUrl`, `parentPageId`).
- `DELETE /api/v1/pages/:id`: Soft delete page (and cascade to descendants).
- `POST /api/v1/pages/:id/restore`: Restore soft-deleted page from trash.

### 2.5 Block Management
- `GET /api/v1/pages/:id/blocks`: Fetch all blocks for a page sorted by `orderKey`.
- `POST /api/v1/pages/:id/blocks`: Create new block (`id`, `type`, `content`, `orderKey` or `afterBlockId`/`beforeBlockId`, `properties`); new blocks start at `version: 1`.
- `PATCH /api/v1/blocks/:id`: Update block content, type, or properties (`expectedVersion`, `type`, `content`, `properties`; returns `409 VERSION_CONFLICT` with `details: { currentVersion, currentBlock }` on mismatch).
- `DELETE /api/v1/blocks/:id`: Soft-delete block (`expectedVersion` in JSON body or `?expectedVersion=` query).
- `POST /api/v1/blocks/:id/move`: Update block position (`expectedVersion` plus `orderKey` or `afterBlockId`/`beforeBlockId`; returns `409 VERSION_CONFLICT` on mismatch).

### 2.6 Discussions & Comments
- `GET /api/v1/blocks/:id/comments`: Fetch discussion thread for a block.
- `POST /api/v1/blocks/:id/comments`: Add comment to block (`content`).
- `PATCH /api/v1/comments/:id`: Edit comment or toggle `isResolved`.
- `DELETE /api/v1/comments/:id`: Delete comment message.

### 2.7 Sharing & Access Links
- `POST /api/v1/pages/:id/share-links`: Generate share link (`permission: 'view' | 'comment' | 'edit'`, `expiresAt`).
- `GET /api/v1/pages/:id/share-links`: List active share links for page.
- `GET /api/v1/share-links/:token`: Retrieve page through public share token.
- `DELETE /api/v1/share-links/:id`: Revoke share link.

### 2.8 Version Snapshots & Restoration
- `GET /api/v1/pages/:id/versions`: List snapshot history for a page.
- `POST /api/v1/pages/:id/versions`: Create manual snapshot (`title`).
- `GET /api/v1/versions/:id`: Retrieve snapshot details and serialized block data.
- `POST /api/v1/pages/:id/versions/:vId/restore`: Rollback page blocks to target snapshot.

### 2.9 Search & Discovery
- `GET /api/v1/workspaces/:id/search?q=:query`: Full-text search across titles and block content.

### 2.10 AI & File Imports
- `POST /api/v1/pages/:id/import-ai-chat`: Import ChatGPT / Claude / Gemini JSON export.
- `POST /api/v1/pages/:id/import-markdown`: Import `.md` file content into page blocks.

### 2.11 Notifications
- `GET /api/v1/notifications`: List current user notifications (`page`, `limit`).
- `PATCH /api/v1/notifications/:id/read`: Mark single notification as read.
- `POST /api/v1/notifications/read-all`: Mark all notifications as read.
