import type http from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { config, parseAllowedOrigins } from '../../config/index.js';
import { logger } from '../../lib/logger.js';
import { CursorThrottle, SocketEventRateLimiter } from './cursorThrottle.js';
import { registerBlockHandlers, type CachedOpResult } from './handlers/blocks.handler.js';
import { registerPresenceHandlers } from './handlers/presence.handler.js';
import {
  pageRoom,
  registerRoomHandlers,
  userRoom,
  workspaceRoom
} from './handlers/rooms.handler.js';
import { OpIdCache } from './opIdCache.js';
import { PresenceStore } from './presence.store.js';
import {
  authenticateSocketToken,
  createSocketAuthMiddleware,
  type AuthenticatedSocketData
} from './realtime.auth.js';
import {
  resetRealtimeBroadcaster,
  setRealtimeBroadcaster,
  type AccessRevocationTarget,
  type PermissionRevokedReason,
  type RealtimeBroadcaster
} from './realtime.broadcaster.js';
import { SocketReauthSchema } from './realtime.schema.js';

export const DEFAULT_MAX_HTTP_BUFFER_SIZE = 128 * 1024;
export const DEFAULT_MAX_SOCKETS_PER_USER = 10;
const MAX_TIMEOUT_MS = 2_147_483_647;

export interface RealtimeGatewayOptions {
  maxHttpBufferSize?: number;
  maxConnectionsPerUser?: number;
  opIdTtlMs?: number;
  opIdMaxEntries?: number;
  cursorThrottleMs?: number;
  eventRateLimitMax?: number;
  eventRateLimitWindowMs?: number;
  onAccessRevoked?: (target: AccessRevocationTarget, reason?: string) => void | Promise<void>;
}

export interface RealtimeGateway {
  io: SocketIOServer;
  broadcaster: RealtimeBroadcaster;
  close: () => Promise<void>;
}

export function createRealtimeGateway(
  httpServer: http.Server,
  options?: RealtimeGatewayOptions
): RealtimeGateway {
  const allowedOrigins = parseAllowedOrigins(config.CLIENT_ORIGIN);
  const maxConnectionsPerUser = options?.maxConnectionsPerUser ?? DEFAULT_MAX_SOCKETS_PER_USER;

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
      methods: ['GET', 'POST'],
      credentials: true
    },
    maxHttpBufferSize: options?.maxHttpBufferSize ?? DEFAULT_MAX_HTTP_BUFFER_SIZE,
    pingTimeout: 20000,
    pingInterval: 25000
  });

  const presenceStore = new PresenceStore();
  const opIdCache = new OpIdCache<CachedOpResult>({
    ttlMs: options?.opIdTtlMs,
    maxEntries: options?.opIdMaxEntries
  });
  const cursorThrottle = new CursorThrottle({ minIntervalMs: options?.cursorThrottleMs });
  const eventRateLimiter = new SocketEventRateLimiter({
    maxEvents: options?.eventRateLimitMax,
    windowMs: options?.eventRateLimitWindowMs
  });

  const userSockets = new Map<string, Set<Socket>>();
  const sessionSockets = new Map<string, Set<Socket>>();
  const expiryTimers = new Map<string, NodeJS.Timeout>();

  function clearExpiryTimer(socketId: string): void {
    const timer = expiryTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      expiryTimers.delete(socketId);
    }
  }

  function scheduleExpiryTimer(socket: Socket): void {
    clearExpiryTimer(socket.id);
    const data = socket.data as AuthenticatedSocketData;
    if (data.tokenExpMs === null) return;

    const remainingMs = data.tokenExpMs - Date.now();
    if (remainingMs <= 0) {
      socket.emit('server:error', {
        code: 'TOKEN_EXPIRED',
        message: 'Access token expired; please reconnect with a refreshed token'
      });
      socket.disconnect(true);
      return;
    }

    const delayMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      expiryTimers.delete(socket.id);
      if (!socket.connected) return;

      if (data.tokenExpMs !== null && Date.now() < data.tokenExpMs) {
        scheduleExpiryTimer(socket);
        return;
      }

      socket.emit('server:error', {
        code: 'TOKEN_EXPIRED',
        message: 'Access token expired; please reconnect with a refreshed token'
      });
      socket.disconnect(true);
    }, delayMs);

    timer.unref();
    expiryTimers.set(socket.id, timer);
  }

  function trackSocket(socket: Socket): void {
    const data = socket.data as AuthenticatedSocketData;
    let byUser = userSockets.get(data.user.userId);
    if (!byUser) {
      byUser = new Set<Socket>();
      userSockets.set(data.user.userId, byUser);
    }
    byUser.add(socket);

    if (data.user.sessionId) {
      let bySession = sessionSockets.get(data.user.sessionId);
      if (!bySession) {
        bySession = new Set<Socket>();
        sessionSockets.set(data.user.sessionId, bySession);
      }
      bySession.add(socket);
    }
  }

  function untrackSocket(socket: Socket): void {
    const data = socket.data as AuthenticatedSocketData;
    const byUser = userSockets.get(data.user?.userId);
    if (byUser) {
      byUser.delete(socket);
      if (byUser.size === 0) {
        userSockets.delete(data.user.userId);
      }
    }

    if (data.user?.sessionId) {
      const bySession = sessionSockets.get(data.user.sessionId);
      if (bySession) {
        bySession.delete(socket);
        if (bySession.size === 0) {
          sessionSockets.delete(data.user.sessionId);
        }
      }
    }
  }

  async function evictSocketFromPage(
    socket: Socket,
    pageId: string,
    workspaceId: string,
    reason: PermissionRevokedReason
  ): Promise<void> {
    const data = socket.data as AuthenticatedSocketData;
    socket.emit('server:permission_revoked', { pageId, workspaceId, reason });
    await socket.leave(pageRoom(pageId));
    data.pageWorkspaces.delete(pageId);

    const left = presenceStore.leavePage(pageId, socket.id);
    if (left?.wasLastSocketForUser) {
      io.to(pageRoom(pageId)).emit('server:user_left', {
        pageId,
        userId: left.userId
      });
    }
  }

  async function evictSocketFromWorkspace(
    socket: Socket,
    workspaceId: string,
    reason: PermissionRevokedReason
  ): Promise<void> {
    const data = socket.data as AuthenticatedSocketData;
    const matchedPages: string[] = [];
    for (const [pageId, pageWsId] of data.pageWorkspaces.entries()) {
      if (pageWsId === workspaceId) {
        matchedPages.push(pageId);
      }
    }

    const inWorkspaceRoom = data.workspaceRooms.has(workspaceId);
    if (!inWorkspaceRoom && matchedPages.length === 0) {
      return;
    }

    socket.emit('server:permission_revoked', { workspaceId, reason });

    if (inWorkspaceRoom) {
      await socket.leave(workspaceRoom(workspaceId));
      data.workspaceRooms.delete(workspaceId);
    }

    for (const pageId of matchedPages) {
      await socket.leave(pageRoom(pageId));
      data.pageWorkspaces.delete(pageId);
      const left = presenceStore.leavePage(pageId, socket.id);
      if (left?.wasLastSocketForUser) {
        io.to(pageRoom(pageId)).emit('server:user_left', {
          pageId,
          userId: left.userId
        });
      }
    }
  }

  const broadcaster: RealtimeBroadcaster = {
    emitBlockApplied: (event) => {
      io.to(pageRoom(event.pageId)).emit('server:block_applied', {
        opId: event.opId,
        block: event.block,
        appliedVersion: event.appliedVersion,
        actorId: event.actorId,
        ...(event.opType ? { opType: event.opType } : {})
      });
    },
    emitPageEvent: (pageId, eventName, payload) => {
      io.to(pageRoom(pageId)).emit(eventName, payload);
    },
    emitWorkspaceEvent: (workspaceId, eventName, payload) => {
      io.to(workspaceRoom(workspaceId)).emit(eventName, payload);
    },
    emitToUser: (userId, eventName, payload) => {
      io.to(userRoom(userId)).emit(eventName, payload);
    },
    evictWorkspaceUser: async (workspaceId, userId, reason) => {
      await options?.onAccessRevoked?.({ type: 'workspace-user', workspaceId, userId }, reason);
      const sockets = [...(userSockets.get(userId) ?? [])];
      await Promise.all(
        sockets.map((socket) => evictSocketFromWorkspace(socket, workspaceId, reason))
      );
    },
    evictWorkspace: async (workspaceId, reason) => {
      await options?.onAccessRevoked?.({ type: 'workspace', workspaceId }, reason);
      const allSockets = [...io.sockets.sockets.values()];
      await Promise.all(
        allSockets.map((socket) => evictSocketFromWorkspace(socket, workspaceId, reason))
      );
    },
    evictPage: async (pageId, workspaceId, reason) => {
      await options?.onAccessRevoked?.({ type: 'page', pageId }, reason);
      const allSockets = [...io.sockets.sockets.values()];
      await Promise.all(
        allSockets
          .filter((socket) => socket.rooms.has(pageRoom(pageId)))
          .map((socket) => evictSocketFromPage(socket, pageId, workspaceId, reason))
      );
    },
    disconnectUser: async (userId, reason) => {
      await options?.onAccessRevoked?.({ type: 'user', userId }, reason);
      const sockets = [...(userSockets.get(userId) ?? [])];
      for (const socket of sockets) {
        socket.emit('server:error', {
          code: 'SESSION_REVOKED',
          message: reason ?? 'Session revoked'
        });
        socket.disconnect(true);
      }
    },
    disconnectSession: async (sessionId, reason) => {
      await options?.onAccessRevoked?.({ type: 'session', sessionId }, reason);
      const sockets = [...(sessionSockets.get(sessionId) ?? [])];
      for (const socket of sockets) {
        socket.emit('server:error', {
          code: 'SESSION_REVOKED',
          message: reason ?? 'Session revoked'
        });
        socket.disconnect(true);
      }
    }
  };

  setRealtimeBroadcaster(broadcaster);

  io.use(
    createSocketAuthMiddleware({
      onCanAcceptUser: (userId) => {
        const activeCount = userSockets.get(userId)?.size ?? 0;
        if (activeCount >= maxConnectionsPerUser) {
          throw new Error('Too many concurrent connections');
        }
      }
    })
  );

  io.on('connection', (socket) => {
    const data = socket.data as AuthenticatedSocketData;
    trackSocket(socket);
    void socket.join(userRoom(data.user.userId));
    scheduleExpiryTimer(socket);

    logger.debug(`Socket connected: ${socket.id}`);

    const guardEvent =
      (fn: (...args: unknown[]) => Promise<void> | void) =>
      (...args: unknown[]): void => {
        if (data.tokenExpMs !== null && Date.now() >= data.tokenExpMs) {
          socket.emit('server:error', {
            code: 'TOKEN_EXPIRED',
            message: 'Access token expired; please reconnect with a refreshed token'
          });
          socket.disconnect(true);
          return;
        }

        if (!eventRateLimiter.consume(socket.id)) {
          socket.emit('server:error', {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many realtime events; slow down'
          });
          return;
        }

        Promise.resolve(fn(...args)).catch((err) => {
          logger.error('Unhandled realtime event error', {
            socketId: socket.id,
            error: err instanceof Error ? err.message : String(err)
          });
        });
      };

    socket.on('client:reauth', async (rawPayload: unknown, ack?: unknown) => {
      const reply =
        typeof ack === 'function' ? (ack as (res: Record<string, unknown>) => void) : undefined;
      const parsed = SocketReauthSchema.safeParse(rawPayload);
      if (!parsed.success) {
        socket.emit('server:error', { code: 'UNAUTHORIZED', message: 'Invalid reauth payload' });
        reply?.({ ok: false, code: 'UNAUTHORIZED' });
        socket.disconnect(true);
        return;
      }

      try {
        const { user, tokenExpMs } = await authenticateSocketToken(parsed.data.token);
        if (user.userId !== data.user.userId) {
          socket.emit('server:error', {
            code: 'UNAUTHORIZED',
            message: 'Reauth token user does not match connection user'
          });
          reply?.({ ok: false, code: 'UNAUTHORIZED' });
          socket.disconnect(true);
          return;
        }

        if (data.user.sessionId && data.user.sessionId !== user.sessionId) {
          const oldSet = sessionSockets.get(data.user.sessionId);
          oldSet?.delete(socket);
          if (oldSet && oldSet.size === 0) {
            sessionSockets.delete(data.user.sessionId);
          }
        }

        data.user = user;
        data.tokenExpMs = tokenExpMs;
        if (user.sessionId) {
          let newSet = sessionSockets.get(user.sessionId);
          if (!newSet) {
            newSet = new Set<Socket>();
            sessionSockets.set(user.sessionId, newSet);
          }
          newSet.add(socket);
        }

        scheduleExpiryTimer(socket);
        socket.emit('server:reauth_ok', { expiresAtMs: tokenExpMs });
        reply?.({ ok: true, expiresAtMs: tokenExpMs });
      } catch {
        socket.emit('server:error', {
          code: 'UNAUTHORIZED',
          message: 'Re-authentication failed'
        });
        reply?.({ ok: false, code: 'UNAUTHORIZED' });
        socket.disconnect(true);
      }
    });

    registerRoomHandlers(io, socket, presenceStore, guardEvent);
    registerPresenceHandlers(socket, presenceStore, cursorThrottle, guardEvent);
    registerBlockHandlers(io, socket, opIdCache, guardEvent);

    socket.on('disconnect', () => {
      clearExpiryTimer(socket.id);
      untrackSocket(socket);
      cursorThrottle.clearSocket(socket.id);
      eventRateLimiter.clearSocket(socket.id);

      const leftPages = presenceStore.removeSocketFromAllPages(socket.id);
      for (const left of leftPages) {
        if (left.wasLastSocketForUser) {
          io.to(pageRoom(left.pageId)).emit('server:user_left', {
            pageId: left.pageId,
            userId: left.userId
          });
        }
      }
    });
  });

  async function close(): Promise<void> {
    for (const timer of expiryTimers.values()) {
      clearTimeout(timer);
    }
    expiryTimers.clear();
    userSockets.clear();
    sessionSockets.clear();
    presenceStore.clear();
    opIdCache.clear();
    cursorThrottle.clear();
    eventRateLimiter.clear();
    resetRealtimeBroadcaster();

    await new Promise<void>((resolveClose, rejectClose) => {
      io.close((error) => {
        if (!error) {
          resolveClose();
          return;
        }
        // Socket.IO returns "Server is not running." if httpServer was never listening.
        if (error instanceof Error && error.message.includes('Server is not running')) {
          resolveClose();
          return;
        }
        rejectClose(error);
      });
    });
  }

  return { io, broadcaster, close };
}
