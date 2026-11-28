import { Types } from 'mongoose';
import type { Socket } from 'socket.io';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CursorThrottle, SocketEventRateLimiter } from './cursorThrottle.js';
import { OpIdCache } from './opIdCache.js';
import { PresenceStore } from './presence.store.js';
import { createSocketAuthMiddleware, type AuthenticatedSocketData } from './realtime.auth.js';
import { parseSocketBlockOperation } from './realtime.schema.js';

const mockAuthenticateAccessToken = vi.hoisted(() => vi.fn());

vi.mock('../../middleware/requireAuth.js', () => ({
  authenticateAccessToken: mockAuthenticateAccessToken
}));

describe('Realtime utilities & middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('OpIdCache', () => {
    it('returns cached results within the 60s TTL and expires them afterwards', () => {
      let now = 1_000;
      const cache = new OpIdCache<{ ok: true }>({ ttlMs: 60_000, maxEntries: 100, now: () => now });

      cache.set('page1:op1', { ok: true });
      expect(cache.get('page1:op1')).toEqual({ ok: true });

      now += 59_999;
      expect(cache.get('page1:op1')).toEqual({ ok: true });

      now += 1;
      expect(cache.get('page1:op1')).toBeUndefined();
      expect(cache.size).toBe(0);
    });

    it('bounds memory by evicting the oldest entry when maxEntries is reached', () => {
      let now = 1_000;
      const cache = new OpIdCache<number>({ ttlMs: 60_000, maxEntries: 2, now: () => now });

      cache.set('op1', 1);
      now += 10;
      cache.set('op2', 2);
      now += 10;
      cache.set('op3', 3);

      expect(cache.size).toBe(2);
      expect(cache.get('op1')).toBeUndefined();
      expect(cache.get('op2')).toBe(2);
      expect(cache.get('op3')).toBe(3);
    });
  });

  describe('CursorThrottle & SocketEventRateLimiter', () => {
    it('throttles cursor events per (socket, page) within 50ms', () => {
      let now = 5_000;
      const throttle = new CursorThrottle({ minIntervalMs: 50, now: () => now });

      expect(throttle.shouldAllow('sock-1', 'page-a')).toBe(true);
      now += 20;
      expect(throttle.shouldAllow('sock-1', 'page-a')).toBe(false);
      expect(throttle.shouldAllow('sock-1', 'page-b')).toBe(true);

      now += 35;
      expect(throttle.shouldAllow('sock-1', 'page-a')).toBe(true);

      throttle.clearSocket('sock-1');
      expect(throttle.shouldAllow('sock-1', 'page-a')).toBe(true);
    });

    it('enforces per-socket event flood limits and resets after window', () => {
      let now = 1_000;
      const limiter = new SocketEventRateLimiter({ maxEvents: 3, windowMs: 1_000, now: () => now });

      expect(limiter.consume('sock-1')).toBe(true);
      expect(limiter.consume('sock-1')).toBe(true);
      expect(limiter.consume('sock-1')).toBe(true);
      expect(limiter.consume('sock-1')).toBe(false);

      now += 1_000;
      expect(limiter.consume('sock-1')).toBe(true);
    });
  });

  describe('PresenceStore', () => {
    it('tracks multi-socket presence per user and removes socket on disconnect', () => {
      const store = new PresenceStore();

      const first = store.joinPage('page-1', 'sock-1', {
        userId: 'user-1',
        name: 'Alice',
        color: '#2563EB'
      });
      expect(first.isFirstSocketForUser).toBe(true);
      expect(first.users).toHaveLength(1);

      const second = store.joinPage('page-1', 'sock-2', {
        userId: 'user-1',
        name: 'Alice',
        color: '#2563EB'
      });
      expect(second.isFirstSocketForUser).toBe(false);
      expect(second.users).toHaveLength(1);

      store.updateCursor('page-1', 'sock-2', 'block-1', 14);
      const afterCursor = store.listPageUsers('page-1');
      expect(afterCursor[0]?.activeBlockId).toBe('block-1');
      expect(afterCursor[0]?.cursorOffset).toBe(14);

      const removedFirst = store.removeSocketFromAllPages('sock-1');
      expect(removedFirst).toEqual([
        { pageId: 'page-1', userId: 'user-1', wasLastSocketForUser: false }
      ]);

      const removedSecond = store.removeSocketFromAllPages('sock-2');
      expect(removedSecond).toEqual([
        { pageId: 'page-1', userId: 'user-1', wasLastSocketForUser: true }
      ]);
      expect(store.listPageUsers('page-1')).toHaveLength(0);
    });
  });

  describe('parseSocketBlockOperation', () => {
    const validPageId = new Types.ObjectId().toHexString();
    const validWorkspaceId = new Types.ObjectId().toHexString();
    const opId = '11111111-1111-4111-8111-111111111111';
    const blockId = '22222222-2222-4222-8222-222222222222';

    it('defaults omitted clientId to socket.id for REALTIME_PROTOCOL compatibility', () => {
      const parsed = parseSocketBlockOperation(
        {
          opId,
          type: 'insert',
          pageId: validPageId,
          workspaceId: validWorkspaceId,
          blockId,
          expectedVersion: 0,
          payload: {
            type: 'paragraph',
            content: 'Hello',
            orderKey: 'a0'
          },
          timestamp: new Date().toISOString()
        },
        'socket-abc'
      );

      expect(parsed.clientId).toBe('socket-abc');
      expect(parsed.payload.content).toBe('Hello');
    });

    it('rejects prototype pollution keys and invalid order keys', () => {
      const dangerousProps = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
      expect(() =>
        parseSocketBlockOperation(
          {
            opId,
            clientId: 'c1',
            type: 'update',
            pageId: validPageId,
            workspaceId: validWorkspaceId,
            blockId,
            expectedVersion: 1,
            payload: { properties: dangerousProps },
            timestamp: new Date().toISOString()
          },
          'socket-abc'
        )
      ).toThrow(/Disallowed property key/i);

      expect(() =>
        parseSocketBlockOperation(
          {
            opId,
            type: 'move',
            pageId: validPageId,
            workspaceId: validWorkspaceId,
            blockId,
            expectedVersion: 1,
            payload: { orderKey: 'a0!invalid' },
            timestamp: new Date().toISOString()
          },
          'socket-abc'
        )
      ).toThrow(/orderKey/i);
    });
  });

  describe('createSocketAuthMiddleware', () => {
    it('rejects missing tokens before connection completes', async () => {
      const middleware = createSocketAuthMiddleware();
      const socket = { handshake: { auth: {} }, data: {} } as unknown as Socket;
      const next = vi.fn();

      await middleware(socket, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Unauthorized' }));
      expect(mockAuthenticateAccessToken).not.toHaveBeenCalled();
    });

    it('attaches authenticated user data on valid token and enforces connection cap', async () => {
      mockAuthenticateAccessToken.mockResolvedValue({
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          fullName: 'Alice',
          color: '#2563EB',
          sessionId: 'sess-1'
        },
        expiresAtMs: 1_900_000_000_000
      });

      const acceptMiddleware = createSocketAuthMiddleware();
      const okSocket = { handshake: { auth: { token: 'valid-jwt' } }, data: {} } as unknown as Socket;
      const nextOk = vi.fn();

      await acceptMiddleware(okSocket, nextOk);
      expect(nextOk).toHaveBeenCalledWith();
      const data = okSocket.data as AuthenticatedSocketData;
      expect(data.user).toEqual({
        userId: 'user-1',
        email: 'alice@example.com',
        name: 'Alice',
        color: '#2563EB',
        sessionId: 'sess-1'
      });
      expect(data.tokenExpMs).toBe(1_900_000_000_000);

      const cappedMiddleware = createSocketAuthMiddleware({
        onCanAcceptUser: () => {
          throw new Error('Too many concurrent connections');
        }
      });
      const cappedSocket = {
        handshake: { auth: { token: 'valid-jwt' } },
        data: {}
      } as unknown as Socket;
      const nextCapped = vi.fn();
      await cappedMiddleware(cappedSocket, nextCapped);
      expect(nextCapped).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Too many concurrent connections' })
      );
    });

    it('rejects deleted users or revoked sessions when authenticateAccessToken throws', async () => {
      mockAuthenticateAccessToken.mockRejectedValue(new Error('User account no longer exists'));
      const middleware = createSocketAuthMiddleware();
      const socket = {
        handshake: { auth: { token: 'deleted-user-jwt' } },
        data: {}
      } as unknown as Socket;
      const next = vi.fn();

      await middleware(socket, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Unauthorized' }));
    });
  });
});
