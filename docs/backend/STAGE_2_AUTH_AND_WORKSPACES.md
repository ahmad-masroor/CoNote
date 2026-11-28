# Stage 2: Authentication, Users, Workspaces, and RBAC

Stage 2 implements user accounts, credential security, rotating session tokens, multi-tenant workspaces, and role-based access control (RBAC) in `@conote/contracts` and `@conote/api`. Hierarchical pages are intentionally deferred to Stage 3.

## 1. Shared Contracts (`packages/contracts`)

- [auth.ts](../../packages/contracts/src/auth.ts): `UserSchema`, `UserSummarySchema`, `RegisterRequestSchema`, `LoginRequestSchema`, `RefreshTokenRequestSchema`, `LogoutRequestSchema`, `UpdateProfileRequestSchema`, `AuthResponseDataSchema`.
- [workspaces.ts](../../packages/contracts/src/workspaces.ts): `WorkspaceRoleEnum` (`owner`, `admin`, `member`, `guest`), `WorkspaceSchema`, `WorkspaceMemberSchema`, `CreateWorkspaceRequestSchema`, `UpdateWorkspaceRequestSchema`, `InviteWorkspaceMemberRequestSchema`, `UpdateWorkspaceMemberRoleRequestSchema`.

## 2. MongoDB Collections & Indexes

Once the API writes its first records (e.g., via `POST /api/v1/auth/register` and `POST /api/v1/workspaces`), MongoDB creates these collections in `conote_dev` (inspectable in MongoDB Compass):

| Collection | Model File | Key Fields | Indexes |
| :--- | :--- | :--- | :--- |
| `users` | `apps/api/src/modules/users/users.model.ts` | `email`, `passwordHash` (`select: false`), `fullName`, `avatarUrl`, `color` | `{ email: 1 }` (unique) |
| `refresh_tokens` | `apps/api/src/modules/auth/refreshToken.model.ts` | `userId`, `tokenHash`, `familyId`, `expiresAt`, `revokedAt`, `replacedByTokenHash` | `{ tokenHash: 1 }` (unique), `{ userId: 1 }`, `{ familyId: 1 }`, `{ expiresAt: 1 }` (TTL `expireAfterSeconds: 0`) |
| `workspaces` | `apps/api/src/modules/workspaces/workspaces.model.ts` | `name`, `slug`, `ownerId`, `isArchived` | `{ slug: 1 }` (unique), `{ ownerId: 1 }` |
| `workspace_memberships` | `apps/api/src/modules/workspaces/workspaces.model.ts` | `workspaceId`, `userId`, `role` | `{ workspaceId: 1, userId: 1 }` (unique), `{ userId: 1 }` |

## 3. Authentication & Security Design

- **Password Hashing**: `bcryptjs` with `BCRYPT_ROUNDS` defaulting to `12` (enforced `>= 12` outside `NODE_ENV=test`).
- **Access Tokens**: Short-lived `HS256` JWTs signed with `JWT_SECRET` (`JWT_EXPIRES_IN`, default `7d` in `.env.example`), verified by `requireAuth`.
- **Refresh Token Rotation & Reuse Detection**:
  - Refresh tokens are 48-byte cryptographically random opaque strings stored in `refresh_tokens` as HMAC-SHA256 digests (`REFRESH_TOKEN_SECRET`).
  - Issued both in the JSON response (`data.refreshToken`) and in the `conote_refresh_token` `httpOnly`, `SameSite=Lax` cookie (`Secure` in `production`, path `/api/v1/auth`).
  - Rotating via `POST /api/v1/auth/refresh` atomically revokes the prior token and issues a new token in the same `familyId`.
  - Presenting an already-revoked token revokes the entire `familyId` (`401 REFRESH_TOKEN_REUSED`).
- **Rate Limiting**: `/api/v1/auth/register`, `/login`, and `/refresh` are protected by `express-rate-limit` (`RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS`).

## 4. Implemented REST Endpoints

### Auth (`/api/v1/auth`)
- `POST /api/v1/auth/register` — Register account, create initial session, returns `201`.
- `POST /api/v1/auth/login` — Verify credentials, create session, returns `200`.
- `POST /api/v1/auth/refresh` — Rotate refresh token (body `refreshToken` or `conote_refresh_token` cookie).
- `POST /api/v1/auth/logout` — Revoke session token family and clear refresh cookie.
- `GET /api/v1/auth/me` — Return authenticated user profile (`Bearer` required).

### Users (`/api/v1/users`)
- `GET /api/v1/users/me` — Get current authenticated user profile.
- `PATCH /api/v1/users/me` — Update `fullName`, `avatarUrl`, or `color`.
- `GET /api/v1/users/search?email=...` (or `?q=...`) — Search users by email or name for workspace invitations (sanitized `UserSummary[]`).

### Workspaces & RBAC (`/api/v1/workspaces`)
- `POST /api/v1/workspaces` — Create workspace and assign creator as `owner` (auto-generates unique slug if omitted; rolls back workspace on membership failure without requiring a replica set).
- `GET /api/v1/workspaces` — List authenticated user's workspaces (`?page=1&limit=20&includeArchived=false`).
- `GET /api/v1/workspaces/:id` — Retrieve workspace details (`member+`).
- `PATCH /api/v1/workspaces/:id` — Update workspace name/slug (`admin`/`owner`) or archive/restore (`owner` only).
- `DELETE /api/v1/workspaces/:id` — Soft-archive workspace (`owner` only).
- `GET /api/v1/workspaces/:id/members` — Paginated member list with hydrated user summaries (`guest+`).
- `POST /api/v1/workspaces/:id/members` — Invite existing user by email (`owner` can assign `admin`/`member`/`guest`; `admin` can assign `member`/`guest`).
- `PATCH /api/v1/workspaces/:id/members/:userId` — Update member role or transfer ownership (`owner` can transfer ownership, demoting prior owner to `admin`; `admin` can only adjust `member`/`guest`).
- `DELETE /api/v1/workspaces/:id/members/:userId` — Remove member (`owner`/`admin`) or leave workspace (self-removal for non-owners).

## 5. Manual Verification with MongoDB Compass

Build and start the API while the Windows `MongoDB` service is running:

```powershell
npm run build
npm run start --workspace=@conote/api
```

In a second PowerShell terminal, register a user and create a workspace:

```powershell
$reg = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/v1/auth/register `
  -ContentType 'application/json' `
  -Body '{"email":"owner@conote.dev","password":"Password123!","fullName":"CoNote Owner"}'

$headers = @{ Authorization = "Bearer $($reg.data.accessToken)" }

$ws = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/v1/workspaces `
  -Headers $headers -ContentType 'application/json' `
  -Body '{"name":"My First Workspace"}'
```

Refresh `mongodb://127.0.0.1:27017` in MongoDB Compass to see the `conote_dev` database and the `users`, `refresh_tokens`, `workspaces`, and `workspace_memberships` collections, documents, indexes, and inferred schemas.
