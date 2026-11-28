import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as createSocketClient } from 'socket.io-client';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

function loadLocalEnvFile() {
  const envPath = resolve(ROOT_DIR, '.env');
  if (!existsSync(envPath)) return {};
  const parsed = {};
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

const dotEnv = loadLocalEnvFile();
const effectiveNodeEnv = process.env.NODE_ENV ?? dotEnv.NODE_ENV ?? 'development';

if (effectiveNodeEnv.toLowerCase() === 'production') {
  console.error('REFUSED: scripts/smoke.mjs must never run when NODE_ENV=production.');
  process.exit(1);
}

const PORT = process.env.PORT ?? dotEnv.PORT ?? '5000';
const BASE_URL = (process.env.SMOKE_BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/+$/, '');
const CLIENT_ORIGIN_RAW = process.env.SMOKE_ORIGIN ?? process.env.CLIENT_ORIGIN ?? dotEnv.CLIENT_ORIGIN ?? 'http://localhost:3000';
const ORIGIN = CLIENT_ORIGIN_RAW.split(',')[0].trim().replace(/\/+$/, '');

const SEED_PASSWORD = 'ConoteDev!123';
const SEED_USERS = {
  owner: 'owner@conote.dev',
  admin: 'admin@conote.dev',
  member: 'member@conote.dev',
  guest: 'guest@conote.dev'
};

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function extractCookieValue(headers, cookieName) {
  let rawCookies = [];
  if (typeof headers.getSetCookie === 'function') {
    rawCookies = headers.getSetCookie();
  } else {
    const combined = headers.get('set-cookie');
    if (combined) {
      rawCookies = combined.split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
    }
  }
  for (const header of rawCookies) {
    const firstPart = header.split(';')[0]?.trim() ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0 && firstPart.slice(0, eqIdx) === cookieName) {
      return firstPart;
    }
  }
  return null;
}

async function apiRequest(method, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  let body;

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.origin) {
    headers.Origin = options.origin;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  const refreshCookie = extractCookieValue(res.headers, 'conote_refresh_token');
  return {
    status: res.status,
    headers: res.headers,
    text,
    json,
    refreshCookie
  };
}

function connectSocket(token) {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = createSocketClient(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token },
      extraHeaders: { Origin: ORIGIN }
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      rejectPromise(new Error('Socket.IO connection timed out'));
    }, 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolvePromise(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      rejectPromise(err);
    });
  });
}

function waitForSocketEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      rejectPromise(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    const handler = (payload) => {
      clearTimeout(timer);
      resolvePromise(payload);
    };
    socket.once(eventName, handler);
  });
}

function expectNoSocketEvent(socket, eventName, waitMs = 300) {
  return new Promise((resolvePromise, rejectPromise) => {
    const onUnexpected = () => {
      clearTimeout(timer);
      rejectPromise(new Error(`Unexpected socket event "${eventName}" received after eviction`));
    };
    const timer = setTimeout(() => {
      socket.off(eventName, onUnexpected);
      resolvePromise();
    }, waitMs);
    socket.once(eventName, onUnexpected);
  });
}

const results = [];

async function check(name, endpointLabel, fn) {
  let observedStatus = 'N/A';
  try {
    const status = await fn((s) => {
      observedStatus = String(s);
    });
    if (status !== undefined) {
      observedStatus = String(status);
    }
    results.push({ ok: true, name, endpointLabel, status: observedStatus });
    console.log(`PASS | ${endpointLabel} | status=${observedStatus} | ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ ok: false, name, endpointLabel, status: observedStatus, error: message });
    console.error(`FAIL | ${endpointLabel} | status=${observedStatus} | ${name} :: ${message}`);
  }
}

async function main() {
  const runId = `${Date.now()}-${randomUUID().slice(0, 6)}`;
  console.log(`\nCoNote Smoke Verification Kit (runId=${runId})`);
  console.log(`Target API: ${BASE_URL} | Origin: ${ORIGIN}\n`);

  // State tracked for flow & cleanup
  const sessions = {};
  let smokeWorkspaceId = null;
  let rootPageId = null;
  let childPageId = null;
  let importPageId = null;
  let createdShareId = null;
  let expiredShareId = null;
  let blockId = null;
  let blockVersion = 1;
  let commentId = null;
  let mentionNotifId = null;
  let snapshotId = null;
  const invitedUserIds = [];
  const openSockets = [];

  try {
    // 0. Health check + production guard from live server
    let serverEnv = 'unknown';
    await check('API health check & non-production environment', 'GET /api/v1/health', async (setStatus) => {
      const res = await apiRequest('GET', '/api/v1/health');
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      serverEnv = res.json?.data?.environment ?? 'unknown';
      assertCondition(serverEnv !== 'production', 'Server reports NODE_ENV=production');
    });

    if (serverEnv === 'production') {
      throw new Error('Aborting: target API server is running with NODE_ENV=production');
    }

    // 1. Auth: login (cookie + Origin), me, refresh, logout, revoked refresh rejected, login all 4 seed accounts
    let firstOwnerToken = null;
    let firstOwnerCookie = null;

    await check('Owner login sets refresh cookie & returns accessToken', 'POST /api/v1/auth/login', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/auth/login', {
        origin: ORIGIN,
        body: { email: SEED_USERS.owner, password: SEED_PASSWORD }
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(Boolean(res.json?.data?.accessToken), 'Missing accessToken');
      assertCondition(Boolean(res.refreshCookie), 'Missing conote_refresh_token Set-Cookie header');
      firstOwnerToken = res.json.data.accessToken;
      firstOwnerCookie = res.refreshCookie;
    });

    await check('Refresh without Origin header is rejected (CSRF guard)', 'POST /api/v1/auth/refresh', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/auth/refresh', {
        cookie: firstOwnerCookie
      });
      setStatus(res.status);
      assertCondition(res.status === 403, `Expected 403, got ${res.status}`);
    });

    await check('Refresh with cookie + trusted Origin rotates refresh token', 'POST /api/v1/auth/refresh', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/auth/refresh', {
        cookie: firstOwnerCookie,
        origin: ORIGIN
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(Boolean(res.json?.data?.accessToken), 'Missing refreshed accessToken');
      assertCondition(Boolean(res.refreshCookie), 'Missing rotated Set-Cookie header');
      firstOwnerToken = res.json.data.accessToken;
      firstOwnerCookie = res.refreshCookie;
    });

    await check('Fetch current user profile with refreshed accessToken', 'GET /api/v1/auth/me', async (setStatus) => {
      const res = await apiRequest('GET', '/api/v1/auth/me', { token: firstOwnerToken });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(res.json?.data?.user?.email === SEED_USERS.owner, 'Unexpected /auth/me email');
    });

    await check('Logout revokes refresh cookie session', 'POST /api/v1/auth/logout', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/auth/logout', {
        cookie: firstOwnerCookie,
        origin: ORIGIN
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
    });

    await check('Refresh with logged-out cookie fails (401)', 'POST /api/v1/auth/refresh', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/auth/refresh', {
        cookie: firstOwnerCookie,
        origin: ORIGIN
      });
      setStatus(res.status);
      assertCondition(res.status === 401, `Expected 401, got ${res.status}`);
    });

    for (const [role, email] of Object.entries(SEED_USERS)) {
      await check(`Login seed account (${role})`, 'POST /api/v1/auth/login', async (setStatus) => {
        const res = await apiRequest('POST', '/api/v1/auth/login', {
          origin: ORIGIN,
          body: { email, password: SEED_PASSWORD }
        });
        setStatus(res.status);
        assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
        sessions[role] = {
          user: res.json.data.user,
          token: res.json.data.accessToken,
          cookie: res.refreshCookie
        };
      });
    }

    assertCondition(
      sessions.owner && sessions.admin && sessions.member && sessions.guest,
      'Cannot proceed without authenticated seed accounts'
    );

    // 2. Workspace, page, nested page, page tree, blocks
    await check('Create uniquely named smoke workspace', 'POST /api/v1/workspaces', async (setStatus) => {
      const res = await apiRequest('POST', '/api/v1/workspaces', {
        token: sessions.owner.token,
        body: { name: `CoNote Smoke ${runId}` }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      smokeWorkspaceId = res.json.data.id;
    });

    await check('Create root page in smoke workspace', 'POST /api/v1/workspaces/:id/pages', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/workspaces/${smokeWorkspaceId}/pages`, {
        token: sessions.owner.token,
        body: { title: `Smoke Root ${runId}` }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      rootPageId = res.json.data.id;
    });

    await check('Create nested child page under root page', 'POST /api/v1/workspaces/:id/pages', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/workspaces/${smokeWorkspaceId}/pages`, {
        token: sessions.owner.token,
        body: { title: `Smoke Child ${runId}`, parentPageId: rootPageId }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      assertCondition(res.json.data.parentPageId === rootPageId, 'parentPageId mismatch');
      childPageId = res.json.data.id;
    });

    await check('Verify hierarchical page tree includes nested child', 'GET /api/v1/workspaces/:id/page-tree', async (setStatus) => {
      const res = await apiRequest('GET', `/api/v1/workspaces/${smokeWorkspaceId}/page-tree`, {
        token: sessions.owner.token
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      const rootNode = res.json.data.find((p) => p.id === rootPageId);
      assertCondition(Boolean(rootNode), 'Root page missing from tree');
      assertCondition(
        rootNode.children.some((c) => c.id === childPageId),
        'Nested child page missing under root node'
      );
    });

    await check('Create initial block on root page', 'POST /api/v1/pages/:id/blocks', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/pages/${rootPageId}/blocks`, {
        token: sessions.owner.token,
        body: { type: 'paragraph', content: `Smoke block initial ${runId}` }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      blockId = res.json.data.id;
      blockVersion = res.json.data.version;
    });

    await check('Update block content with optimistic version check', 'PATCH /api/v1/blocks/:id', async (setStatus) => {
      const res = await apiRequest('PATCH', `/api/v1/blocks/${blockId}`, {
        token: sessions.owner.token,
        body: { expectedVersion: blockVersion, content: `Smoke block v2 ${runId}` }
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      blockVersion = res.json.data.version;
    });

    // 3. Invite admin, member, guest; demote & remove admin; reject guest writes
    for (const role of ['admin', 'member', 'guest']) {
      await check(`Invite ${role} into smoke workspace`, 'POST /api/v1/workspaces/:id/members', async (setStatus) => {
        const res = await apiRequest('POST', `/api/v1/workspaces/${smokeWorkspaceId}/members`, {
          token: sessions.owner.token,
          body: { email: SEED_USERS[role], role }
        });
        setStatus(res.status);
        assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
        invitedUserIds.push(sessions[role].user.id);
      });
    }

    await check('Demote admin to member', 'PATCH /api/v1/workspaces/:id/members/:userId', async (setStatus) => {
      const res = await apiRequest(
        'PATCH',
        `/api/v1/workspaces/${smokeWorkspaceId}/members/${sessions.admin.user.id}`,
        {
          token: sessions.owner.token,
          body: { role: 'member' }
        }
      );
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(res.json.data.role === 'member', 'Expected demoted role=member');
    });

    await check('Remove demoted admin from workspace', 'DELETE /api/v1/workspaces/:id/members/:userId', async (setStatus) => {
      const res = await apiRequest(
        'DELETE',
        `/api/v1/workspaces/${smokeWorkspaceId}/members/${sessions.admin.user.id}`,
        { token: sessions.owner.token }
      );
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      const idx = invitedUserIds.indexOf(sessions.admin.user.id);
      if (idx !== -1) invitedUserIds.splice(idx, 1);

      const postRemoveRead = await apiRequest('GET', `/api/v1/workspaces/${smokeWorkspaceId}`, {
        token: sessions.admin.token
      });
      assertCondition(postRemoveRead.status === 403, `Removed user still had access (${postRemoveRead.status})`);
    });

    await check('Guest rejected creating page (403)', 'POST /api/v1/workspaces/:id/pages', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/workspaces/${smokeWorkspaceId}/pages`, {
        token: sessions.guest.token,
        body: { title: 'Guest Denied Page' }
      });
      setStatus(res.status);
      assertCondition(res.status === 403, `Expected 403, got ${res.status}`);
    });

    await check('Guest rejected creating block (403)', 'POST /api/v1/pages/:id/blocks', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/pages/${rootPageId}/blocks`, {
        token: sessions.guest.token,
        body: { type: 'paragraph', content: 'Guest Denied Block' }
      });
      setStatus(res.status);
      assertCondition(res.status === 403, `Expected 403, got ${res.status}`);
    });

    await check('Guest rejected creating comment (403)', 'POST /api/v1/blocks/:id/comments', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/blocks/${blockId}/comments`, {
        token: sessions.guest.token,
        body: { content: 'Guest Denied Comment' }
      });
      setStatus(res.status);
      assertCondition(res.status === 403, `Expected 403, got ${res.status}`);
    });

    // 4. Comment, @mention, notification
    await check('Owner comments with @mention of member', 'POST /api/v1/blocks/:id/comments', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/blocks/${blockId}/comments`, {
        token: sessions.owner.token,
        body: { content: `Smoke review @${sessions.member.user.fullName} check (${runId})` }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      commentId = res.json.data.id;
    });

    await check('Member receives mention notification', 'GET /api/v1/notifications', async (setStatus) => {
      const res = await apiRequest('GET', '/api/v1/notifications?unreadOnly=true', {
        token: sessions.member.token
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      const match = res.json.data.find(
        (n) => n.type === 'mention' && n.workspaceId === smokeWorkspaceId
      );
      assertCondition(Boolean(match), 'Mention notification for smoke workspace not found');
      mentionNotifId = match.id;
    });

    await check('Member marks mention notification as read', 'PATCH /api/v1/notifications/:id/read', async (setStatus) => {
      const res = await apiRequest('PATCH', `/api/v1/notifications/${mentionNotifId}/read`, {
        token: sessions.member.token
      });
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(res.json.data.isRead === true, 'Notification isRead did not flip to true');
    });

    // 5. Share links: create, anonymous read, invalid token, expired link, revoke
    let shareToken = null;
    await check('Owner creates public share link', 'POST /api/v1/pages/:id/share-links', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/pages/${rootPageId}/share-links`, {
        token: sessions.owner.token,
        body: { permission: 'view', isPublic: true }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      createdShareId = res.json.data.id;
      shareToken = res.json.data.token;
    });

    await check('Anonymous read succeeds via public share token', 'GET /api/v1/share-links/:token', async (setStatus) => {
      const res = await apiRequest('GET', `/api/v1/share-links/${shareToken}`);
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(res.json.data.page.id === rootPageId, 'Shared page ID mismatch');
    });

    await check('Invalid share token returns 404', 'GET /api/v1/share-links/:token', async (setStatus) => {
      const res = await apiRequest('GET', `/api/v1/share-links/invalid-smoke-token-${runId}`);
      setStatus(res.status);
      assertCondition(res.status === 404, `Expected 404, got ${res.status}`);
    });

    await check('Expired share link returns 410 SHARE_LINK_EXPIRED', 'GET /api/v1/share-links/:token', async (setStatus) => {
      const shortRes = await apiRequest('POST', `/api/v1/pages/${rootPageId}/share-links`, {
        token: sessions.owner.token,
        body: {
          permission: 'view',
          isPublic: true,
          expiresAt: new Date(Date.now() + 1200).toISOString()
        }
      });
      assertCondition(shortRes.status === 201, `Setup short link failed (${shortRes.status})`);
      expiredShareId = shortRes.json.data.id;
      const expToken = shortRes.json.data.token;

      await new Promise((r) => setTimeout(r, 1500));
      const res = await apiRequest('GET', `/api/v1/share-links/${expToken}`);
      setStatus(res.status);
      assertCondition(res.status === 410, `Expected 410, got ${res.status}`);
      assertCondition(res.json?.error?.code === 'SHARE_LINK_EXPIRED', 'Expected SHARE_LINK_EXPIRED');
    });

    await check('Revoke share link makes subsequent access 404', 'DELETE /api/v1/share-links/:id', async (setStatus) => {
      const del = await apiRequest('DELETE', `/api/v1/share-links/${createdShareId}`, {
        token: sessions.owner.token
      });
      setStatus(del.status);
      assertCondition(del.status === 200, `Expected 200, got ${del.status}`);
      createdShareId = null;

      const after = await apiRequest('GET', `/api/v1/share-links/${shareToken}`);
      assertCondition(after.status === 404, `Expected 404 after revoke, got ${after.status}`);
    });

    // 6. Version snapshot and restore
    await check('Create manual version snapshot', 'POST /api/v1/pages/:id/versions', async (setStatus) => {
      const res = await apiRequest('POST', `/api/v1/pages/${rootPageId}/versions`, {
        token: sessions.owner.token,
        body: { title: `Smoke Snapshot ${runId}` }
      });
      setStatus(res.status);
      assertCondition(res.status === 201, `Expected 201, got ${res.status}`);
      snapshotId = res.json.data.id;
    });

    await check('Edit block then restore manual version snapshot', 'POST /api/v1/pages/:id/versions/:vId/restore', async (setStatus) => {
      const mutate = await apiRequest('PATCH', `/api/v1/blocks/${blockId}`, {
        token: sessions.owner.token,
        body: { expectedVersion: blockVersion, content: `Diverged before restore ${runId}` }
      });
      assertCondition(mutate.status === 200, `Expected 200 on pre-restore edit, got ${mutate.status}`);
      blockVersion = mutate.json.data.version;

      const restore = await apiRequest(
        'POST',
        `/api/v1/pages/${rootPageId}/versions/${snapshotId}/restore`,
        { token: sessions.owner.token }
      );
      setStatus(restore.status);
      assertCondition(restore.status === 200, `Expected 200, got ${restore.status}`);
      const restoredBlock = restore.json.data.blocks.find((b) => b.id === blockId);
      assertCondition(
        restoredBlock?.content === `Smoke block v2 ${runId}`,
        `Expected restored content "Smoke block v2 ${runId}", got "${restoredBlock?.content}"`
      );
      blockVersion = restoredBlock.version;
    });

    // 7. Import and export Markdown + Workspace Search
    await check('Import Markdown into page & export sanitized Markdown', 'POST /import-markdown + GET /export', async (setStatus) => {
      const pageRes = await apiRequest('POST', `/api/v1/workspaces/${smokeWorkspaceId}/pages`, {
        token: sessions.owner.token,
        body: { title: `Smoke Export ${runId}` }
      });
      assertCondition(pageRes.status === 201, `Create export page failed (${pageRes.status})`);
      importPageId = pageRes.json.data.id;

      const mdInput = [
        `# SmokeHeading ${runId}`,
        '',
        'Imported <script>alert(1)</script> body text.',
        '',
        '- [x] Checklist item',
        '',
        '```ts',
        'const ok = true;',
        '```'
      ].join('\n');

      const impRes = await apiRequest('POST', `/api/v1/pages/${importPageId}/import-markdown`, {
        token: sessions.owner.token,
        body: { content: mdInput, fileName: 'smoke.md' }
      });
      assertCondition(impRes.status === 201, `Import failed (${impRes.status})`);

      const expRes = await apiRequest('GET', `/api/v1/pages/${importPageId}/export?format=markdown`, {
        token: sessions.member.token
      });
      setStatus(expRes.status);
      assertCondition(expRes.status === 200, `Export failed (${expRes.status})`);
      assertCondition(expRes.text.includes(`# SmokeHeading ${runId}`), 'Export missing heading');
      assertCondition(expRes.text.includes('- [x] Checklist item'), 'Export missing checklist');
      assertCondition(!expRes.text.includes('<script'), 'Export leaked script tag');
    });

    await check('Search workspace finds imported smoke content', 'GET /api/v1/workspaces/:id/search', async (setStatus) => {
      const res = await apiRequest(
        'GET',
        `/api/v1/workspaces/${smokeWorkspaceId}/search?q=${encodeURIComponent(`SmokeHeading ${runId}`)}`,
        { token: sessions.member.token }
      );
      setStatus(res.status);
      assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
      assertCondition(res.json.data.length >= 1, 'Expected at least 1 search match');
    });

    // 8. 409 VERSION_CONFLICT
    await check('Stale expectedVersion triggers 409 VERSION_CONFLICT', 'PATCH /api/v1/blocks/:id', async (setStatus) => {
      const staleVersion = blockVersion;
      const fresh = await apiRequest('PATCH', `/api/v1/blocks/${blockId}`, {
        token: sessions.owner.token,
        body: { expectedVersion: staleVersion, content: `Fresh version ${runId}` }
      });
      assertCondition(fresh.status === 200, `Pre-conflict update failed (${fresh.status})`);
      blockVersion = fresh.json.data.version;

      const conflict = await apiRequest('PATCH', `/api/v1/blocks/${blockId}`, {
        token: sessions.owner.token,
        body: { expectedVersion: staleVersion, content: 'Stale overwrite' }
      });
      setStatus(conflict.status);
      assertCondition(conflict.status === 409, `Expected 409, got ${conflict.status}`);
      assertCondition(
        conflict.json?.error?.code === 'VERSION_CONFLICT',
        `Expected VERSION_CONFLICT, got ${conflict.json?.error?.code}`
      );
      assertCondition(
        conflict.json?.error?.details?.currentVersion === blockVersion,
        'Conflict details missing currentVersion'
      );
    });

    // 9. Two Socket.IO clients: live edit sync, then demote second client & confirm eviction
    await check('Two Socket.IO clients sync block edit, then demoted client is evicted', 'WS Socket.IO', async (setStatus) => {
      const ownerSock = await connectSocket(sessions.owner.token);
      const memberSock = await connectSocket(sessions.member.token);
      openSockets.push(ownerSock, memberSock);

      const joinAck1 = await ownerSock.emitWithAck('client:join_page', {
        pageId: rootPageId,
        workspaceId: smokeWorkspaceId
      });
      const joinAck2 = await memberSock.emitWithAck('client:join_page', {
        pageId: rootPageId,
        workspaceId: smokeWorkspaceId
      });
      assertCondition(joinAck1?.ok === true && joinAck2?.ok === true, 'Socket page join failed');

      const appliedPromise = waitForSocketEvent(memberSock, 'server:block_applied');
      const opAck = await ownerSock.emitWithAck('client:block_op', {
        opId: randomUUID(),
        type: 'update',
        blockId,
        pageId: rootPageId,
        workspaceId: smokeWorkspaceId,
        expectedVersion: blockVersion,
        payload: { content: `Socket live edit ${runId}` },
        timestamp: new Date().toISOString()
      });
      assertCondition(opAck?.ok === true, `Owner block_op rejected: ${JSON.stringify(opAck)}`);
      blockVersion = opAck.appliedVersion;

      const received = await appliedPromise;
      assertCondition(
        received?.block?.content === `Socket live edit ${runId}`,
        'Second socket did not receive live block edit'
      );

      // Demote member -> guest; expect server:permission_revoked ('ROLE_REVOKED') and full eviction
      const revokedPromise = waitForSocketEvent(memberSock, 'server:permission_revoked');
      const demoteRes = await apiRequest(
        'PATCH',
        `/api/v1/workspaces/${smokeWorkspaceId}/members/${sessions.member.user.id}`,
        {
          token: sessions.owner.token,
          body: { role: 'guest' }
        }
      );
      assertCondition(demoteRes.status === 200, `Demotion REST failed (${demoteRes.status})`);

      const revokedEvt = await revokedPromise;
      assertCondition(
        revokedEvt?.reason === 'ROLE_REVOKED' && revokedEvt?.workspaceId === smokeWorkspaceId,
        `Unexpected revocation event: ${JSON.stringify(revokedEvt)}`
      );

      // Confirm evicted client cannot send block ops AND no longer receives page broadcasts
      const rejectedAck = await memberSock.emitWithAck('client:block_op', {
        opId: randomUUID(),
        type: 'update',
        blockId,
        pageId: rootPageId,
        workspaceId: smokeWorkspaceId,
        expectedVersion: blockVersion,
        payload: { content: 'Post-eviction write' },
        timestamp: new Date().toISOString()
      });
      assertCondition(rejectedAck?.ok === false, 'Evicted socket op unexpectedly succeeded');

      const noLeakPromise = expectNoSocketEvent(memberSock, 'server:block_applied', 350);
      const afterEvictOp = await ownerSock.emitWithAck('client:block_op', {
        opId: randomUUID(),
        type: 'update',
        blockId,
        pageId: rootPageId,
        workspaceId: smokeWorkspaceId,
        expectedVersion: blockVersion,
        payload: { content: `Post-eviction edit ${runId}` },
        timestamp: new Date().toISOString()
      });
      assertCondition(afterEvictOp?.ok === true, 'Owner follow-up block_op failed');
      await noLeakPromise;
      setStatus('SYNC+EVICTED');
    });
  } finally {
    // Cleanup always executes even if earlier steps failed
    for (const sock of openSockets) {
      try {
        sock.removeAllListeners();
        sock.disconnect();
      } catch {
        // ignore
      }
    }

    const ownerToken = sessions.owner?.token;
    if (ownerToken) {
      if (commentId) {
        await apiRequest('DELETE', `/api/v1/comments/${commentId}`, { token: ownerToken }).catch(() => {});
      }
      if (createdShareId) {
        await apiRequest('DELETE', `/api/v1/share-links/${createdShareId}`, { token: ownerToken }).catch(() => {});
      }
      if (expiredShareId) {
        await apiRequest('DELETE', `/api/v1/share-links/${expiredShareId}`, { token: ownerToken }).catch(() => {});
      }
      for (const pId of [importPageId, childPageId, rootPageId]) {
        if (pId) {
          await apiRequest('DELETE', `/api/v1/pages/${pId}`, { token: ownerToken }).catch(() => {});
        }
      }
      if (smokeWorkspaceId) {
        for (const uid of invitedUserIds) {
          await apiRequest('DELETE', `/api/v1/workspaces/${smokeWorkspaceId}/members/${uid}`, {
            token: ownerToken
          }).catch(() => {});
        }
        await apiRequest('DELETE', `/api/v1/workspaces/${smokeWorkspaceId}`, {
          token: ownerToken
        }).catch(() => {});
      }
    }

    for (const sess of Object.values(sessions)) {
      if (sess?.cookie) {
        await apiRequest('POST', '/api/v1/auth/logout', {
          cookie: sess.cookie,
          origin: ORIGIN
        }).catch(() => {});
      }
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSmoke summary: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Fatal smoke script error:', err);
  process.exitCode = 1;
});
