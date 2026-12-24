import type { Application, Router } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';

type Route = { method: 'get' | 'post' | 'patch' | 'put' | 'delete'; path: string };
type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: Router; regexp: RegExp };

/** Reads the routes Express actually serves, so a new one is covered automatically. */
function collectRoutes(stack: Layer[], prefix = ''): Route[] {
  return stack.flatMap(layer => {
    if (layer.route) {
      const path = prefix + (layer.route.path === '/' ? '' : layer.route.path);
      return Object.keys(layer.route.methods).map(method => ({ method: method as Route['method'], path }));
    }
    const nested = (layer.handle as unknown as { stack?: Layer[] })?.stack;
    if (!nested) return [];
    const mount = layer.regexp.source.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
    return collectRoutes(nested, prefix + (mount === '^' ? '' : mount));
  });
}

/** Routes that are meant to work without an access token. */
const PUBLIC = [
  /^(\/api\/v1)?\/(health|ready)/,
  /^\/api\/v1\/auth\/(register|login|refresh|logout)$/,
  // Sign-in steps that happen before a session exists.
  /^\/api\/v1\/auth\/(options|google|google\/callback|register\/code|password\/code|password\/reset)$/,
  // Cookie authenticated; refused without a trusted Origin (403).
  /^\/api\/v1\/auth\/logout-all$/,
  /^\/api\/v1\/share-links\/:token$/,
  /^\/api\/v1\/integrations\//
];

describe('Route authorization matrix', () => {
  let app: Application;
  let routes: Route[];

  beforeAll(async () => {
    await connectTestDatabase();
    await clearTestDatabase();
    app = (await import('../app.js')).createApp();
    routes = collectRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack);
  });
  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  const fill = (path: string, ids: Record<string, string>) => {
    const owner = path.split('/')[3];
    const main = owner === 'workspaces' || owner === 'users' ? ids.workspace
      : owner === 'blocks' ? ids.block
      : owner === 'pages' ? ids.page
      : ids.other;
    return path
      .replace(/:(id|wId|workspaceId)\b/, main)
      .replace(/:userId/, ids.user)
      .replace(/:token/, 'x'.repeat(32))
      .replace(/:\w+/g, ids.other);
  };

  it('discovers the API surface', () => {
    expect(routes.length).toBeGreaterThan(60);
    expect(routes.some(route => route.path === '/api/v1/workspaces/:id/templates')).toBe(true);
  });

  it('rejects anonymous requests on every protected route', async () => {
    const ids = { workspace: '1'.repeat(24), page: '2'.repeat(24), block: '3'.repeat(24), user: '4'.repeat(24), other: '5'.repeat(24) };
    const open: string[] = [];
    for (const route of routes.filter(item => !PUBLIC.some(pattern => pattern.test(item.path)))) {
      const res = await request(app)[route.method](fill(route.path, ids)).send({});
      if (res.status !== 401) open.push(`${route.method.toUpperCase()} ${route.path} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  }, 120_000);

  it('never lets an outsider read or change another workspace', async () => {
    const register = async (email: string) => {
      const res = await request(app).post('/api/v1/auth/register').send({ email, password: 'IntegrationPass!123', fullName: 'Tester' });
      return { id: res.body.data.user.id as string, auth: { Authorization: `Bearer ${res.body.data.accessToken}` } };
    };
    const owner = await register('matrix-owner@example.com');
    const outsider = await register('matrix-outsider@example.com');
    const workspace = (await request(app).post('/api/v1/workspaces').set(owner.auth).send({ name: 'Private' })).body.data.id;
    const page = (await request(app).post(`/api/v1/workspaces/${workspace}/pages`).set(owner.auth).send({ title: 'Secret' })).body.data.id;
    const block = (await request(app).post(`/api/v1/pages/${page}/blocks`).set(owner.auth).send({ type: 'paragraph', content: 'secret-content' })).body.data.id;
    const ids = { workspace, page, block, user: owner.id, other: '5'.repeat(24) };

    const leaks: string[] = [];
    const scoped = routes.filter(route => /^\/api\/v1\/(workspaces|pages|blocks|databases|comments|versions)\/:/.test(route.path));
    expect(scoped.length).toBeGreaterThan(40);
    for (const route of scoped) {
      const res = await request(app)[route.method](fill(route.path, ids)).set(outsider.auth).send({});
      // Validation may answer first (400/413/415); success or another tenant's data may not.
      if (res.status < 400 || res.status >= 500 || res.text.includes('secret-content') || res.text.includes('Secret')) {
        leaks.push(`${route.method.toUpperCase()} ${route.path} -> ${res.status}`);
      }
    }
    expect(leaks).toEqual([]);
  }, 120_000);
});
