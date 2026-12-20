import { describe, expect, it } from 'vitest';
import { matchRoute } from './route';

describe('matchRoute', () => {
  it('matches the overview for empty, hash-only, and trailing-slash paths', () => {
    for (const input of ['', '#', '/', '#/', '#//']) {
      const route = matchRoute(input);
      expect(route.name).toBe('overview');
      expect(route.path).toBe('/');
      expect(route.title).toBe('Overview');
    }
  });

  it('matches documented workspace routes with decoded dynamic params', () => {
    expect(matchRoute('#/p/page-one')).toMatchObject({
      name: 'page',
      path: '/p/page-one',
      params: { id: 'page-one' }
    });
    expect(matchRoute('/p/page%20one')).toMatchObject({
      name: 'page',
      params: { id: 'page one' }
    });
    expect(matchRoute('/db/db-1')).toMatchObject({
      name: 'database',
      params: { id: 'db-1' }
    });
    expect(matchRoute('/db/db-1/v/view-2')).toMatchObject({
      name: 'databaseView',
      params: { id: 'db-1', viewId: 'view-2' }
    });
    expect(matchRoute('/import')).toMatchObject({ name: 'import', title: 'Chat import' });
    expect(matchRoute('/members')).toMatchObject({ name: 'members', title: 'Members' });
    expect(matchRoute('/trash')).toMatchObject({ name: 'trash', title: 'Trash' });
    expect(matchRoute('/notifications')).toMatchObject({
      name: 'notifications',
      title: 'Notifications'
    });
    expect(matchRoute('/settings')).toMatchObject({ name: 'settings', title: 'Settings' });
  });

  it('matches public share routes without auth or workspace chrome', () => {
    const route = matchRoute('#/s/share-token-123');
    expect(route).toMatchObject({
      name: 'publicShare',
      title: 'Shared page',
      params: { token: 'share-token-123' },
      requiresAuth: false,
      workspaceChrome: false
    });
  });

  it('ignores query strings and trailing slashes', () => {
    expect(matchRoute('#/p/abc?block=b1&x=1')).toMatchObject({
      name: 'page',
      path: '/p/abc',
      params: { id: 'abc' }
    });
    expect(matchRoute('#/db/d1/v/v1/')).toMatchObject({
      name: 'databaseView',
      path: '/db/d1/v/v1',
      params: { id: 'd1', viewId: 'v1' }
    });
  });

  it('returns a 404 route for unknown or malformed paths', () => {
    for (const input of [
      '/nope',
      '/p',
      '/p/a/b/c',
      '/db/a/extra',
      '/db/a/v',
      '/s/',
      '/s/token/extra',
      '/p/%E0%A4%A'
    ]) {
      const route = matchRoute(input);
      expect(route.name).toBe('notFound');
      expect(route.title).toBe('Page not found');
      expect(route.params).toEqual({});
    }
  });

  it('keeps page, database, and database-view routes distinct', () => {
    expect(matchRoute('/').name).toBe('overview');
    expect(matchRoute('/p/x').name).toBe('page');
    expect(matchRoute('/db/x').name).toBe('database');
    expect(matchRoute('/db/x/v/y').name).toBe('databaseView');
    expect(matchRoute('/missing').path).toBe('/missing');
  });
});

describe('phase five and six routes', () => {
  it('matches activity and invite links', () => {
    expect(matchRoute('#/activity').name).toBe('activity');
    expect(matchRoute('#/board').name).toBe('board');
    expect(matchRoute('#/invite/abc_123')).toMatchObject({ name: 'invite', params: { token: 'abc_123' }, requiresAuth: true });
  });
});
