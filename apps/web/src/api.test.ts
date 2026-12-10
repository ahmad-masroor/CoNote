import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';

afterEach(() => vi.unstubAllGlobals());

it('loads every workspace page without removing existing query parameters', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'first' }], meta: { hasMore: true } }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'next' }], meta: { hasMore: false } }));
  vi.stubGlobal('fetch', fetch);

  expect(await api.list('/workspaces?includeArchived=true')).toEqual([{ id: 'first' }, { id: 'next' }]);
  const urls = fetch.mock.calls.map(([path]) => new URL(path));
  expect(urls.map(url => url.searchParams.get('page'))).toEqual(['1', '2']);
  expect(urls.every(url => url.searchParams.get('includeArchived') === 'true')).toBe(true);
});

it('propagates failed list requests rather than returning a partial successful list', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'first' }], meta: { hasMore: true } }))
    .mockResolvedValueOnce(Response.json({ error: { code: 'FORBIDDEN', message: 'Access denied' } }, { status: 403 }));
  vi.stubGlobal('fetch', fetch);

  await expect(api.list('/workspaces/id/members')).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
