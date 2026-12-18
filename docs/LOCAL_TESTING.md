# Local Testing Guide (Windows PowerShell)

This guide covers running the API, the web client, a temporary MongoDB replica set, and the automated test suites on Windows using **PowerShell 5.1+**. No bash, sed, or grep is required.

> Node.js **20 or newer** (Node 22 matches CI) and npm 10+ are required. All commands below run from the repository root (`D:\Web Project\CoNote` or your clone) unless noted.

---

## 1. Install and configure

```powershell
npm ci
npm run build --workspace=@conote/contracts
Copy-Item .env.example .env
```

Generate two different secrets and put them in `.env`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set at least these in `.env`:

```dotenv
NODE_ENV=development
PORT=5000
CLIENT_ORIGIN=http://localhost:3000
MONGO_URI=mongodb://127.0.0.1:27017/conote_dev
JWT_SECRET=<first generated secret>
REFRESH_TOKEN_SECRET=<second generated secret>
JWT_EXPIRES_IN=15m
REFRESH_TOKEN_EXPIRES_IN=7d
BCRYPT_ROUNDS=12
COOKIE_SAMESITE=lax
COOKIE_ALLOW_SAMESITE_NONE=false
```

The API refuses placeholder or low-entropy secrets. `CLIENT_ORIGIN` must be an exact origin (no trailing slash) because it is used for CORS, Socket.IO, and CSRF origin checks. `.env` is ignored by git; never commit it.

---

## 2. MongoDB options

### Option A — existing local MongoDB service (port 27017, standalone)

Use the local service already listening on `127.0.0.1:27017` with `MONGO_URI=mongodb://127.0.0.1:27017/conote_dev`.

- Standalone MongoDB works for most development and tests. The web app falls back to the per-block **LegacyEditor** because atomic block batches require a replica set.
- Integration tests run on standalone with the block-batch tests skipped (they require a replica set).

### Option B — temporary local replica set on port 27018 (used for rich editor + full integration)

The repository includes `scripts/editor-mongo.mjs`, which starts a **localhost-only** single-node replica set in a temp directory and prints its PID.

```powershell
# Pass mongod.exe explicitly if 'mongod' is not on PATH.
node scripts/editor-mongo.mjs "C:\Program Files\MongoDB\Server\9.0\bin\mongod.exe"
```

It prints a PID and two URIs:

```text
conote_editor is ready on port 27018 (PID 12345).
MONGO_URI=mongodb://127.0.0.1:27018/conote_editor_dev?replicaSet=conote_editor
MONGO_TEST_URI=mongodb://127.0.0.1:27018/conote_editor_test?replicaSet=conote_editor
```

Environment variables set in PowerShell override `.env` values for that terminal only. In the API/seed terminal:

```powershell
$env:MONGO_URI = 'mongodb://127.0.0.1:27018/conote_editor_dev?replicaSet=conote_editor'
```

If the script reports the replica set is already running, reuse it. To stop it when finished:

```powershell
# Use the PID printed by the script:
Stop-Process -Id 12345 -Force

# Or find the process listening on 27018:
Get-NetTCPConnection -LocalPort 27018 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

---

## 3. Seed demo data (development/test only)

`npm run seed` refuses to run when `NODE_ENV=production`. It is idempotent and seeds the demo workspace with users, pages, blocks, comments, a version snapshot, a public share link, databases, and an imported chat record.

```powershell
# In the same terminal where MONGO_URI is set (or using .env):
npm run seed
```

Demo accounts (password `ConoteDev!123`): `owner@conote.dev`, `admin@conote.dev`, `member@conote.dev`, `guest@conote.dev`.

---

## 4. Run the API and web app

### Terminal 1 — API (port 5000)

```powershell
$env:MONGO_URI = 'mongodb://127.0.0.1:27018/conote_editor_dev?replicaSet=conote_editor'  # if using Option B
npm run dev:api
```

Check health:

```powershell
Invoke-RestMethod http://localhost:5000/api/v1/health | ConvertTo-Json -Depth 4
```

### Terminal 2 — Web app (port 3000, strict)

```powershell
npm run dev:web
```

Open `http://localhost:3000`. `VITE_API_URL` defaults to `http://localhost:5000`; set it in the shell before starting Vite if the API runs elsewhere:

```powershell
$env:VITE_API_URL = 'http://localhost:5000'
npm run dev:web
```

Stop each dev server with `Ctrl+C` in its terminal. For a production-like web check:

```powershell
npm run build
npm run preview --workspace=@conote/web
```

---

## 5. Automated tests

Run these from the repository root:

```powershell
# Type check all workspaces
npm run typecheck

# Unit tests (API + web, includes OpenAPI YAML parse test)
npm test

# Build contracts, API, and web
npm run build
```

### Integration tests (real MongoDB)

With the temporary replica set from Option B running:

```powershell
$env:MONGO_TEST_URI = 'mongodb://127.0.0.1:27018/conote_editor_test?replicaSet=conote_editor'
npm run test:integration
```

With standalone MongoDB on 27017 (default test database `conote_test`; block-batch tests are skipped):

```powershell
npm run test:integration
```

Integration tests refuse any database whose name does not end in `_test` (or equal `conote_test`) and never touch `conote_dev`. After the suite, stop the temporary replica set (see §2).

### Focused test runs

```powershell
# API only
npm test --workspace=@conote/api

# Web only
npm test --workspace=@conote/web

# Single API test file (run from apps/api)
Set-Location apps\api
npx vitest run src/modules/comments/comments.notifications.test.ts

# Single integration file
npx vitest run --config vitest.integration.config.ts src/integration/stage5.integration.test.ts
Set-Location ..\..
```

---

## 6. Useful manual checks

- Create a page with the rich editor on the replica set, then check **History**, **Comments**, and the notification bell in a second browser/incognito session.
- Verify realtime events between two sessions: comment/reply, resolve, notification, history restore, page tree updates.
- Open a public share link at `#/s/<token>` while signed out (read-only, no chrome) and while signed in (**Duplicate to my workspace**).
- Trash a page, open `#/trash`, restore it, then permanently delete another trashed page.
- Use **Export → Print / Save as PDF** in the browser print dialog to verify the print stylesheet.

---

## 7. Environment variable reference

See `.env.example` for the full list. Notable variables:

| Variable | Default | Notes |
| :--- | :--- | :--- |
| `PORT` | `5000` | API HTTP + Socket.IO + Yjs WebSocket port |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Exact frontend origin(s), comma-separated allowed |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/conote_dev` | API database |
| `MONGO_TEST_URI` | `mongodb://127.0.0.1:27017/conote_test` | Integration test database (`*_test` only) |
| `INVITE_RATE_LIMIT_WINDOW_MS` / `INVITE_RATE_LIMIT_MAX_REQUESTS` | `900000` / `20` | Per-actor limit for workspace invite-by-email requests |
| `SHARE_LINK_RATE_LIMIT_WINDOW_MS` / `SHARE_LINK_RATE_LIMIT_MAX_REQUESTS` | `900000` / `60` | Per-IP limit for share-token lookups (`GET /share-links/:token` and duplicate-by-token) |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX_REQUESTS` | `900000` / `100` | General API rate limits |
| `AUTH_RATE_LIMIT_*` | `900000` / `10` | Login/register rate limits |
| `IMPORT_RATE_LIMIT_*` | `900000` / `20` | Import rate limits |
| `VITE_API_URL` | `http://localhost:5000` | Web build/runtime API origin |
