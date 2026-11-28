# CoNote Backend Manual Verification Kit

Use this guide and `scripts/smoke.mjs` to run an end-to-end live verification pass against a locally running API + MongoDB instance seeded with dev accounts.

---

## 1. Prerequisites (`.env` Configuration)

Copy `.env.example` to `.env` at the repository root (`D:\Hackathons\CoNote\.env`) and ensure:

- **`NODE_ENV=development`** (`scripts/smoke.mjs` and `npm run seed` refuse to run when `NODE_ENV=production`).
- **`MONGO_URI=mongodb://127.0.0.1:27017/conote_dev`** (local MongoDB service must be running; see [MONGODB_SETUP.md](./MONGODB_SETUP.md)).
- **`PORT=5000`** (or update `SMOKE_BASE_URL` if running on a custom port).
- **`CLIENT_ORIGIN=http://localhost:3000`** (must be an exact origin without trailing slash or `*`; `scripts/smoke.mjs` sends this as the `Origin` header on cookie/CSRF endpoints and Socket.IO).
- **`JWT_EXPIRES_IN=15m`** (recommended short-lived access token lifetime).
- **`JWT_SECRET`** & **`REFRESH_TOKEN_SECRET`**: two **distinct** random secrets, each at least **32 characters**, not matching placeholder strings:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- **Rate limits (`AUTH_RATE_LIMIT_MAX_REQUESTS`)**: Default is `10` logins per 15 minutes (`AUTH_RATE_LIMIT_WINDOW_MS=900000`). A single smoke run makes 5 `/auth/login` calls (`owner` x2, `admin`, `member`, `guest`), so running more than twice within 15 minutes requires either restarting the API process or temporarily raising `AUTH_RATE_LIMIT_MAX_REQUESTS` in `.env` during local testing.

---

## 2. Starting the Database, Seed & API Server

1. **Ensure MongoDB is running** on `127.0.0.1:27017`.
2. **Build shared contracts** (required after contract changes or fresh clone):
   ```bash
   npm run build --workspace=@conote/contracts
   ```
3. **Seed development accounts & demo workspace** (idempotent):
   ```bash
   npm run seed
   ```
   Seeded accounts (password `ConoteDev!123` for all):
   - `owner@conote.dev` (`owner` on `conote-demo`)
   - `admin@conote.dev` (`admin` on `conote-demo`)
   - `member@conote.dev` (`member` on `conote-demo`)
   - `guest@conote.dev` (`guest` on `conote-demo`)
4. **Start the API server** in a separate terminal:
   ```bash
   npm run dev:api
   ```
   Confirm health check responds `200 OK`:
   `GET http://localhost:5000/api/v1/health`

---

## 3. Running the Automated Smoke Script

From the repository root (`D:\Hackathons\CoNote`), run:

```bash
node scripts/smoke.mjs
```

Optional environment overrides:
- `SMOKE_BASE_URL` (default: `http://127.0.0.1:${PORT || 5000}`)
- `SMOKE_ORIGIN` (default: first origin in `CLIENT_ORIGIN`, or `http://localhost:3000`)

### What `scripts/smoke.mjs` Verifies
- Refuses to execute if `NODE_ENV=production` (env, `.env`, or `/api/v1/health`).
- Cookie + `Origin` auth flow: login, `/auth/me`, `/auth/refresh` rotation, `/auth/logout` revocation, rejected refresh after logout, and re-login across all 4 seed accounts.
- Workspace creation (uniquely named per run), root page, nested child page, page tree verification, and block create/update/list.
- Member invite (`admin`, `member`, `guest`), role demotion (`admin` -> `member`), member removal (`admin`), and guest write rejections (`403` on page/block/comment creation).
- Block comment with `@CoNote Member` mention -> unread `'mention'` notification -> mark read.
- Share links: create public link, anonymous read (`200`), invalid token (`404`), short-lived expiration (`410 SHARE_LINK_EXPIRED`), and revocation (`DELETE` -> subsequent read `404`).
- Version snapshot creation, block mutation, list, and restore (`POST .../restore`).
- Markdown import (`POST .../import-markdown`) followed by Markdown export (`GET .../export?format=markdown`) and workspace search (`GET .../search`).
- Optimistic concurrency conflict (`409 VERSION_CONFLICT` with `currentVersion` and `currentBlock`).
- Real-time Socket.IO: two clients join the same page, client 1 emits `client:block_op`, client 2 receives `server:block_applied`, owner demotes client 2 (`member` -> `guest`), client 2 receives `server:permission_revoked` (`ROLE_REVOKED`), and further ops/events for client 2 are blocked.
- Cleans up created share links, pages, invited smoke-workspace memberships, archived smoke workspace, and auth sessions in a `finally` block.

---

## 4. Manual Checklist (What the Script Cannot Cover)

Perform these checks manually using a real browser (`npm run dev:web` on `http://localhost:3000`):

1. **Browser `HttpOnly` Cookie Handling (`SameSite=Lax`, `Path=/api/v1/auth`)**:
   - Confirm in Browser DevTools (`Application` -> `Cookies`) that `conote_refresh_token` is set with `HttpOnly=true`, `SameSite=Lax`, `Path=/api/v1/auth` and is inaccessible from `document.cookie`.
   - Confirm silent `POST /api/v1/auth/refresh` with `credentials: 'include'` succeeds after page reload while in-memory `accessToken` is empty.
2. **Real Browser CORS Preflight & Origin Enforcement**:
   - Trigger `PATCH`, `DELETE`, `POST /auth/refresh` from `http://localhost:3000` in Chrome/Firefox/Edge and verify `Access-Control-Allow-Origin: http://localhost:3000` and `Access-Control-Allow-Credentials: true` (no CORS console errors).
   - Verify requests from an untrusted origin (e.g. `http://127.0.0.1:4000` when not in `CLIENT_ORIGIN`) are blocked by browser CORS / rejected with `403 CSRF_ORIGIN_MISMATCH`.
3. **15-Minute Live Socket JWT Expiry & `client:reauth`**:
   - Keep a browser tab or Socket.IO session open past `JWT_EXPIRES_IN` (15m, or temporarily test with `JWT_EXPIRES_IN=10s` locally).
   - Verify the server emits `server:error` `{ code: 'TOKEN_EXPIRED' }` and closes the socket when expired without renewal.
   - Verify calling `POST /api/v1/auth/refresh` and immediately emitting `socket.emit('client:reauth', { token: newAccessToken })` before expiration extends the live socket session cleanly without disconnecting.
4. **Reverse Proxy & HTTPS (`TRUST_PROXY`, `COOKIE_SECURE=true`)**:
   - If deploying behind Nginx/Caddy/ALB, verify `X-Forwarded-For` rate limiting and `Secure` cookie delivery over HTTPS.
