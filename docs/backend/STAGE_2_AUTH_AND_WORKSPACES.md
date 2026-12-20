# Stage 2: Authentication, Users, Workspaces, and RBAC

Stage 2 implements user accounts, Argon2id password security, persistent sessions, rotating refresh tokens, multi-tenant workspaces, and role-based access control (RBAC) in `@conote/contracts` and `@conote/api`. Hierarchical pages were completed in Stage 3.

## 1. Shared Contracts (`packages/contracts`)

- [auth.ts](../../packages/contracts/src/auth.ts): `UserSchema`, `UserSummarySchema`, `RegisterRequestSchema`, `LoginRequestSchema`, `UpdateProfileRequestSchema`, `AuthResponseDataSchema`, `SessionSchema`, `LogoutAllResponseDataSchema`.
- [workspaces.ts](../../packages/contracts/src/workspaces.ts): `WorkspaceRoleEnum` (`owner`, `admin`, `member`, `guest`), `WorkspaceSchema`, `WorkspaceMemberSchema`, `CreateWorkspaceRequestSchema`, `UpdateWorkspaceRequestSchema`, `InviteWorkspaceMemberRequestSchema`, `UpdateWorkspaceMemberRoleRequestSchema`.

## 2. MongoDB Collections & Indexes

Once the API writes records, MongoDB creates these collections in `conote_dev`:

| Collection | Model File | Key Fields | Indexes |
| :--- | :--- | :--- | :--- |
| `users` | `apps/api/src/modules/users/users.model.ts` | `email`, `passwordHash` (`select: false`), `fullName`, `avatarUrl`, `color` | `{ email: 1 }` (unique) |
| `sessions` | `apps/api/src/modules/auth/session.model.ts` | `userId`, `familyId`, `userAgent`, `ipAddress`, `lastUsedAt`, `expiresAt`, `revokedAt`, `revokedReason` | `{ familyId: 1 }` (unique), `{ userId: 1, revokedAt: 1, lastUsedAt: -1 }`, `{ expiresAt: 1 }` (TTL `expireAfterSeconds: 0`) |
| `refresh_tokens` | `apps/api/src/modules/auth/refreshToken.model.ts` | `sessionId`, `userId`, `tokenHash`, `familyId`, `expiresAt`, `revokedAt`, `replacedByTokenHash` | `{ tokenHash: 1 }` (unique), `{ sessionId: 1 }`, `{ userId: 1 }`, `{ familyId: 1 }`, `{ expiresAt: 1 }` (TTL `expireAfterSeconds: 0`) |
| `workspaces` | `apps/api/src/modules/workspaces/workspaces.model.ts` | `name`, `slug`, `ownerId`, `isArchived` | `{ slug: 1 }` (unique), `{ ownerId: 1 }` |
| `workspace_memberships` | `apps/api/src/modules/workspaces/workspaces.model.ts` | `workspaceId`, `userId`, `role` | `{ workspaceId: 1, userId: 1 }` (unique), `{ userId: 1 }` |

## 3. Authentication & Security Design

- **Password Hashing**: **Argon2id** (`argon2.argon2id`, memoryCost `19456`, timeCost `2`, parallelism `1`); legacy `$2` bcrypt hashes remain verifiable during login without breaking existing records.
- **Access Tokens**: Short-lived `HS256` JWTs signed with `JWT_SECRET` (`JWT_EXPIRES_IN`, default `15m` per `docs/security/SECURITY.md`), carrying `sub`, `email`, `jti`, `tokenType: 'access'`, and `sid` (session ID). `requireAuth` validates both JWT claims/expiration and active session status in `sessions`.
- **Persistent Sessions & Refresh Token Rotation**:
  - Refresh tokens are 48-byte cryptographically random opaque strings stored in `refresh_tokens` as HMAC-SHA256 digests (`REFRESH_TOKEN_SECRET`), configurable via `REFRESH_TOKEN_EXPIRES_IN` (default `7d`).
  - Issued **only** in the `conote_refresh_token` `httpOnly` cookie (`path=/api/v1/auth`; `SameSite=Lax` by default, `Secure=true` in production via `COOKIE_SECURE` / `COOKIE_SAMESITE`). `SameSite=None` is rejected at startup unless `COOKIE_ALLOW_SAMESITE_NONE=true` and `COOKIE_SECURE=true` are explicitly configured for cross-site HTTPS deployments. The refresh token is never returned in JSON response bodies or read from `req.body`.
  - `POST /api/v1/auth/refresh`, `/logout`, and `/logout-all` enforce a CSRF `Origin` (or fallback `Referer`) check against `CLIENT_ORIGIN`, rejecting mismatched or missing origins with `403 CSRF_ORIGIN_MISMATCH`.
  - `withOptionalTransaction` runs session creation, refresh rotation, and revocation inside a MongoDB ACID transaction when connected to a replica set or `mongos`, and falls back to atomic `findOneAndUpdate` claim + compensation on standalone local MongoDB instances.
  - Presenting a previously rotated or revoked token revokes both the `familyId` token chain and the associated `Session` (`401 REFRESH_TOKEN_REUSED`), immediately invalidating active access tokens tied to that session.
- **Rate Limiting**: `/api/v1/auth/register` and `/login` use separate strict limiters (`AUTH_RATE_LIMIT_MAX_REQUESTS`, default `10` / 15m), while `/refresh`, `/logout`, `/logout-all`, `/sessions`, and `/me` share the general limiter (`RATE_LIMIT_MAX_REQUESTS`, default `100` / 15m). `TRUST_PROXY` defaults to `false`.

## 3.1 Frontend Auth Integration

- Pass `credentials: 'include'` on `/api/v1/auth/*` `fetch()` calls (specifically `/register`, `/login`, `/refresh`, `/logout`, `/logout-all`) so the browser sends and receives the `HttpOnly` `conote_refresh_token` cookie.
- Never store the refresh token in JavaScript or `localStorage` (the API does not return `refreshToken` in JSON bodies).
- Keep the short-lived `accessToken` in memory (not `localStorage`) and attach it via `Authorization: Bearer <accessToken>`.
- On a `401` response from a protected endpoint, call `POST /api/v1/auth/refresh` once (with `credentials: 'include'`), update the in-memory `accessToken` and retry the original request; if refresh fails, clear in-memory auth state and redirect to login.

## 4. Implemented REST Endpoints

### Auth & Sessions (`/api/v1/auth`)
- `POST /api/v1/auth/register` — Register account with Argon2id, create session, returns `201`.
- `POST /api/v1/auth/login` — Verify credentials, create session, returns `200`.
- `POST /api/v1/auth/refresh` — Transactionally rotate refresh token and update session activity.
- `POST /api/v1/auth/logout` — Revoke current session + refresh token family and clear refresh cookie.
- `POST /api/v1/auth/logout-all` — Revoke all active sessions & refresh tokens for the authenticated user (`Bearer` required).
- `GET /api/v1/auth/sessions` — List active sessions for the authenticated user (`Bearer` required).
- `DELETE /api/v1/auth/sessions/:sessionId` — Revoke a specific session belonging to the authenticated user (`Bearer` required).
- `GET /api/v1/auth/me` — Return authenticated user profile (`Bearer` required).

### Users (`/api/v1/users`)
- `GET /api/v1/users/me` — Get current authenticated user profile.
- `PATCH /api/v1/users/me` — Update `fullName`, `avatarUrl`, or `color`.

> `GET /api/v1/users/search` was removed in a Phase 1 follow-up: it allowed authenticated users to confirm whether an arbitrary email had an account and retrieve that user's summary. Workspace invites resolve existing accounts by exact email server-side and are rate-limited per actor.

### Workspaces & RBAC (`/api/v1/workspaces`)
- `POST /api/v1/workspaces` — Create workspace and assign creator as `owner`.
- `GET /api/v1/workspaces` — List authenticated user's workspaces (`?page=1&limit=20&includeArchived=false`).
- `GET /api/v1/workspaces/:id` — Retrieve workspace details (`member+`).
- `PATCH /api/v1/workspaces/:id` — Update workspace name/slug (`admin`/`owner`) or archive/restore (`owner` only).
- `DELETE /api/v1/workspaces/:id` — Soft-archive workspace (`owner` only).
- `GET /api/v1/workspaces/:id/members` — Paginated member list with hydrated user summaries (`guest+`).
- `POST /api/v1/workspaces/:id/members` — Invite existing user by email (`owner` can assign `admin`/`member`/`guest`; `admin` can assign `member`/`guest`).
- `PATCH /api/v1/workspaces/:id/members/:userId` — Update member role or transfer ownership.
- `DELETE /api/v1/workspaces/:id/members/:userId` — Remove member (`owner`/`admin`) or leave workspace (self-removal for non-owners).
