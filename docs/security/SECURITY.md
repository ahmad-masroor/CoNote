# CoNote Security Architecture & Guidelines

## 1. Core Security Principles

Security in CoNote is designed defensively from the foundation. As a multi-tenant collaborative workspace, ensuring strict tenant isolation, authenticated real-time channels, and safe content ingestion are top priorities.

---

## 2. Authentication & Credential Management

### 2.1 Password Hashing
- Passwords must be hashed using **Argon2id** (memory-hard, resistant to GPU/ASIC attacks) or **Bcrypt** (cost factor `>= 12`).
- Plaintext passwords are never logged, stored in cache, or returned in API responses.

### 2.2 Token Architecture
- **Access Tokens**: Short-lived JSON Web Tokens (JWT) signed with `HS256` or `RS256` (15-minute to 1-hour expiration).
- **Refresh Tokens**: Long-lived (30-day), stored as cryptographically secure random strings in `httpOnly`, `Secure`, `SameSite=Lax` cookies or transmitted via protected rotation endpoints.
- **Rotation & Invalidation**: Every refresh token issuance invalidates the prior token. Logging out revokes the active refresh token family.

### 2.3 Secret Management
- All secrets (`JWT_SECRET`, `MONGO_URI`, etc.) are injected strictly via environment variables.
- Version control is guarded against accidental secret commits via `.gitignore`.
- Secrets must never appear in client bundles or public repositories.

---

## 3. Authorization & Tenant Isolation

### 3.1 Multi-Tenant Boundary Enforcement
- All queries accessing pages, blocks, comments, or snapshots must explicitly scope by `workspaceId` and verify membership:
  ```typescript
  // Security pattern: Scoped query prevents cross-tenant access
  const block = await BlockModel.findOne({
    _id: blockId,
    workspaceId: userWorkspaceMembership.workspaceId
  });
  ```

### 3.2 Role-Based Access Control (RBAC)
- **Roles**:
  - `owner`: Workspace administrative control, billing, member role assignment, workspace deletion.
  - `admin`: Member invitations, page creation/deletion, workspace renaming.
  - `member`: Read and write access to workspace pages and comments.
  - `guest`: Restricted read or comment access explicitly granted to specific shared pages.
- Authorization checks execute at both the Express middleware layer and inside business logic services.

---

## 4. WebSocket & Real-Time Security

### 4.1 Connection-Time Authentication
- Clients authenticate during the Socket.IO connection handshake by passing the JWT in the `auth` payload.
- Unauthenticated or expired connections are rejected at the handshake stage.

### 4.2 Room Authorization
- Sockets are not permitted to subscribe to arbitrary rooms.
- Before joining a `page:<id>` room, the server checks the authenticated user's workspace membership and page permissions against the database.

### 4.3 Active Revocation
- When a user is removed from a workspace, their role is demoted, a workspace is archived, or an active page is deleted, the server emits a `server:permission_revoked` event (`REMOVED_FROM_WORKSPACE`, `ROLE_REVOKED`, `WORKSPACE_ARCHIVED`, or `PAGE_DELETED`) and immediately evicts affected socket connections from relevant workspace and page rooms.

---

## 5. Input Validation & Content Sanitization

### 5.1 Request Validation
- All HTTP endpoints and Socket payloads are validated with strict **Zod schemas**.
- Unexpected properties are stripped to prevent mass-assignment vulnerabilities.

### 5.2 Safe Import Handling (AI Chat & Markdown)
- **Size Limits**: File uploads and raw payloads are restricted to a maximum of 5MB via body parsers.
- **HTML & Script Sanitization**: Text content from imported files (ChatGPT/Claude/Gemini JSON or Markdown) is stripped of executable HTML, `<script>` tags, and `javascript:` URIs before block creation.
- **Prototype Pollution Prevention**: Parsers validate object keys and explicitly reject `__proto__`, `constructor`, or `prototype` manipulation.

---

## 6. Rate Limiting & Denial of Service Protection

- **API Rate Limiting**: Sensitive endpoints (`/api/v1/auth/*`, `/api/v1/pages/:id/import-*`) are protected by `express-rate-limit` (e.g., max 100 requests per 15 minutes per IP).
- **Socket Throttling**: High-frequency real-time events (such as `client:cursor_move`) are throttled client-side (50ms interval) and rate-limited server-side to prevent socket flooding.
- **Security Headers**: Standard defense-in-depth headers configured via `helmet` (Content Security Policy, X-Frame-Options: DENY, X-Content-Type-Options: nosniff).

---

## 7. Vulnerability Reporting

If you discover a security vulnerability in CoNote, please do not open a public issue. Email the project maintainers directly or use private vulnerability reporting on GitHub.
