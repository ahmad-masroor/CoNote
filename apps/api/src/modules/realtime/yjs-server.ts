import type http from 'node:http';
import type { Duplex } from 'node:stream';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { logger } from '../../lib/logger.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { UserModel, type UserLean } from '../users/users.model.js';
import type { AccessRevocationTarget } from './realtime.broadcaster.js';
import { yjsTicketStore, type YjsTicketIdentity, type YjsTicketStore } from './yjs-ticket.store.js';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const YJS_PATH_PREFIX = '/yjs/';

export const DEFAULT_MAX_YJS_MESSAGE_BYTES = 64 * 1024;
export const DEFAULT_MAX_YJS_CONNECTIONS_PER_USER = 5;
export const DEFAULT_MAX_YJS_ROOMS_PER_WORKSPACE = 100;
export const DEFAULT_YJS_MAX_MESSAGES_PER_WINDOW = 120;
export const DEFAULT_YJS_RATE_WINDOW_MS = 10_000;

export interface YjsAccessVerification {
  workspaceId: string;
  user: YjsTicketIdentity;
}

export interface YjsServerOptions {
  ticketStore?: YjsTicketStore;
  verifyAccess?: (pageId: string, userId: string) => Promise<YjsAccessVerification | null>;
  maxConnectionsPerUser?: number;
  maxRoomsPerWorkspace?: number;
  maxMessageBytes?: number;
  maxMessagesPerWindow?: number;
  rateWindowMs?: number;
  now?: () => number;
}

export interface YjsGateway {
  wss: WebSocketServer;
  revoke: (target: AccessRevocationTarget, reason?: string) => void;
  close: () => Promise<void>;
}

interface ConnectionContext {
  userId: string;
  workspaceId: string;
  pageId: string;
  sessionId?: string;
  user: YjsTicketIdentity;
  ownedIds: Set<number>;
  rateWindowStartedAt: number;
  rateCount: number;
  closed: boolean;
}

interface YjsRoom {
  name: string;
  workspaceId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, ConnectionContext>;
}

interface ParsedYjsRequest {
  isYjs: boolean;
  roomName: string | null;
  ticket: string | null;
}

interface ResolvedYjsOptions {
  ticketStore: YjsTicketStore;
  verifyAccess: (pageId: string, userId: string) => Promise<YjsAccessVerification | null>;
  maxConnectionsPerUser: number;
  maxRoomsPerWorkspace: number;
  maxMessageBytes: number;
  maxMessagesPerWindow: number;
  rateWindowMs: number;
  now: () => number;
}

async function defaultVerifyAccess(pageId: string, userId: string): Promise<YjsAccessVerification | null> {
  try {
    const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);
    const user = await UserModel.findById(userId).lean<UserLean>().exec();
    if (!user) return null;
    return {
      workspaceId: String(page.workspaceId),
      user: {
        userId: String(user._id),
        name: user.fullName,
        color: user.color
      }
    };
  } catch {
    return null;
  }
}

function sendBinary(conn: WebSocket, message: Uint8Array): void {
  if (conn.readyState !== WebSocket.OPEN) return;
  conn.send(message, (err) => {
    if (err) {
      logger.warn('Failed to send Yjs WebSocket frame', { error: err.message });
    }
  });
}

function broadcastRoom(room: YjsRoom, message: Uint8Array, exclude?: WebSocket): void {
  for (const conn of room.conns.keys()) {
    if (conn !== exclude) {
      sendBinary(conn, message);
    }
  }
}

function parseYjsRequest(rawUrl: string | undefined): ParsedYjsRequest {
  if (!rawUrl) return { isYjs: false, roomName: null, ticket: null };
  const queryIndex = rawUrl.indexOf('?');
  const pathname = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  if (!pathname.startsWith(YJS_PATH_PREFIX)) {
    return { isYjs: false, roomName: null, ticket: null };
  }

  let roomName = '';
  try {
    roomName = decodeURIComponent(pathname.slice(YJS_PATH_PREFIX.length)).trim();
  } catch {
    roomName = '';
  }

  let ticket: string | null = null;
  if (queryIndex !== -1) {
    try {
      ticket = new URLSearchParams(rawUrl.slice(queryIndex + 1)).get('ticket');
    } catch {
      ticket = null;
    }
  }

  return { isYjs: true, roomName: roomName.length > 0 ? roomName : null, ticket };
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  try {
    if (socket.writable) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
  } finally {
    socket.destroy();
  }
}

export function sanitizeAwarenessUpdate(
  update: Uint8Array,
  identity: YjsTicketIdentity,
  ownedIds: Set<number>,
  foreignIds: ReadonlySet<number>
): Uint8Array | null {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  if (count > 1024) {
    throw new RangeError('Awareness update contains too many clients');
  }

  const entries: Array<{ clientId: number; clock: number; state: unknown }> = [];
  for (let index = 0; index < count; index += 1) {
    const clientId = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const rawState = decoding.readVarString(decoder);
    const parsedState: unknown = JSON.parse(rawState);

    if (foreignIds.has(clientId)) continue;

    let nextState = parsedState;
    if (parsedState !== null && typeof parsedState === 'object' && !Array.isArray(parsedState)) {
      nextState = {
        ...(parsedState as Record<string, unknown>),
        user: {
          id: identity.userId,
          name: identity.name,
          color: identity.color
        }
      };
    }
    entries.push({ clientId, clock, state: nextState });
  }

  if (entries.length === 0) return null;

  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  for (const entry of entries) {
    encoding.writeVarUint(encoder, entry.clientId);
    encoding.writeVarUint(encoder, entry.clock);
    encoding.writeVarString(encoder, JSON.stringify(entry.state));
    if (entry.state === null) {
      ownedIds.delete(entry.clientId);
    } else {
      ownedIds.add(entry.clientId);
    }
  }
  return encoding.toUint8Array(encoder);
}

export function attachYjsServer(httpServer: http.Server, options: YjsServerOptions = {}): YjsGateway {
  const settings: ResolvedYjsOptions = {
    ticketStore: options.ticketStore ?? yjsTicketStore,
    verifyAccess: options.verifyAccess ?? defaultVerifyAccess,
    maxConnectionsPerUser: options.maxConnectionsPerUser ?? DEFAULT_MAX_YJS_CONNECTIONS_PER_USER,
    maxRoomsPerWorkspace: options.maxRoomsPerWorkspace ?? DEFAULT_MAX_YJS_ROOMS_PER_WORKSPACE,
    maxMessageBytes: options.maxMessageBytes ?? DEFAULT_MAX_YJS_MESSAGE_BYTES,
    maxMessagesPerWindow: options.maxMessagesPerWindow ?? DEFAULT_YJS_MAX_MESSAGES_PER_WINDOW,
    rateWindowMs: options.rateWindowMs ?? DEFAULT_YJS_RATE_WINDOW_MS,
    now: options.now ?? Date.now
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: settings.maxMessageBytes });
  const rooms = new Map<string, YjsRoom>();
  const workspaceRooms = new Map<string, Set<string>>();
  const userConnections = new Map<string, Set<WebSocket>>();
  const sessionConnections = new Map<string, Set<WebSocket>>();

  function getOrCreateRoom(name: string, workspaceId: string): YjsRoom | null {
    const existing = rooms.get(name);
    if (existing) return existing;

    const roomsInWorkspace = workspaceRooms.get(workspaceId);
    if ((roomsInWorkspace?.size ?? 0) >= settings.maxRoomsPerWorkspace) {
      return null;
    }

    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);
    const conns = new Map<WebSocket, ConnectionContext>();
    const room: YjsRoom = { name, workspaceId, doc, awareness, conns };

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const exclude = origin instanceof WebSocket ? origin : undefined;
      broadcastRoom(room, encoding.toUint8Array(encoder), exclude);
    });

    awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ) => {
        const changedClients = added.concat(updated, removed);
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
        );
        const exclude = origin instanceof WebSocket ? origin : undefined;
        broadcastRoom(room, encoding.toUint8Array(encoder), exclude);
      }
    );

    rooms.set(name, room);
    let set = workspaceRooms.get(workspaceId);
    if (!set) {
      set = new Set<string>();
      workspaceRooms.set(workspaceId, set);
    }
    set.add(name);
    return room;
  }

  function removeConnection(room: YjsRoom, conn: WebSocket, context: ConnectionContext): void {
    if (context.closed) return;
    context.closed = true;
    room.conns.delete(conn);

    if (context.ownedIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(
        room.awareness,
        Array.from(context.ownedIds),
        conn
      );
      context.ownedIds.clear();
    }

    const userSet = userConnections.get(context.userId);
    if (userSet) {
      userSet.delete(conn);
      if (userSet.size === 0) userConnections.delete(context.userId);
    }
    if (context.sessionId) {
      const sessionSet = sessionConnections.get(context.sessionId);
      if (sessionSet) {
        sessionSet.delete(conn);
        if (sessionSet.size === 0) sessionConnections.delete(context.sessionId);
      }
    }

    if (room.conns.size === 0) {
      room.awareness.destroy();
      room.doc.destroy();
      rooms.delete(room.name);
      const roomsInWorkspace = workspaceRooms.get(room.workspaceId);
      if (roomsInWorkspace) {
        roomsInWorkspace.delete(room.name);
        if (roomsInWorkspace.size === 0) workspaceRooms.delete(room.workspaceId);
      }
    }
  }

  function attachConnection(room: YjsRoom, conn: WebSocket, context: ConnectionContext): void {
    room.conns.set(conn, context);
    let userSet = userConnections.get(context.userId);
    if (!userSet) {
      userSet = new Set<WebSocket>();
      userConnections.set(context.userId, userSet);
    }
    userSet.add(conn);
    if (context.sessionId) {
      let sessionSet = sessionConnections.get(context.sessionId);
      if (!sessionSet) {
        sessionSet = new Set<WebSocket>();
        sessionConnections.set(context.sessionId, sessionSet);
      }
      sessionSet.add(conn);
    }

    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, room.doc);
    sendBinary(conn, encoding.toUint8Array(syncEncoder));

    const states = room.awareness.getStates();
    if (states.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(states.keys()))
      );
      sendBinary(conn, encoding.toUint8Array(awarenessEncoder));
    }

    conn.on('message', (rawData: Buffer | ArrayBuffer | Buffer[]) => {
      if (context.closed) return;
      const data =
        rawData instanceof ArrayBuffer
          ? new Uint8Array(rawData)
          : Array.isArray(rawData)
            ? new Uint8Array(Buffer.concat(rawData))
            : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);

      if (data.byteLength > settings.maxMessageBytes) {
        conn.close(1009, 'Message too large');
        return;
      }

      const now = settings.now();
      if (now - context.rateWindowStartedAt >= settings.rateWindowMs) {
        context.rateWindowStartedAt = now;
        context.rateCount = 0;
      }
      context.rateCount += 1;
      if (context.rateCount > settings.maxMessagesPerWindow) {
        conn.close(1008, 'Rate limit exceeded');
        return;
      }

      try {
        const decoder = decoding.createDecoder(data);
        const messageType = decoding.readVarUint(decoder);

        if (messageType === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn);
          if (encoding.length(encoder) > 1) {
            sendBinary(conn, encoding.toUint8Array(encoder));
          }
        } else if (messageType === MESSAGE_AWARENESS) {
          const rawUpdate = decoding.readVarUint8Array(decoder);
          const foreignIds = new Set<number>();
          for (const [otherConn, otherContext] of room.conns) {
            if (otherConn === conn) continue;
            for (const clientId of otherContext.ownedIds) foreignIds.add(clientId);
          }
          const sanitized = sanitizeAwarenessUpdate(
            rawUpdate,
            context.user,
            context.ownedIds,
            foreignIds
          );
          if (sanitized) {
            awarenessProtocol.applyAwarenessUpdate(room.awareness, sanitized, conn);
          }
        }
      } catch (error) {
        logger.warn('Malformed Yjs WebSocket message', {
          room: room.name,
          error: error instanceof Error ? error.message : String(error)
        });
        conn.close(1008, 'Invalid message');
      }
    });

    conn.on('close', () => removeConnection(room, conn, context));
    conn.on('error', () => removeConnection(room, conn, context));
  }

  async function processUpgrade(
    req: http.IncomingMessage,
    socket: Duplex,
    head: Buffer,
    parsed: ParsedYjsRequest
  ): Promise<void> {
    if (!parsed.roomName || !parsed.ticket) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    const ticket = settings.ticketStore.consume(parsed.ticket);
    if (!ticket) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    if (ticket.pageId !== parsed.roomName) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    if ((userConnections.get(ticket.user.userId)?.size ?? 0) >= settings.maxConnectionsPerUser) {
      rejectUpgrade(socket, 429, 'Too Many Requests');
      return;
    }
    if (!rooms.has(ticket.pageId)) {
      const roomCount = workspaceRooms.get(ticket.workspaceId)?.size ?? 0;
      if (roomCount >= settings.maxRoomsPerWorkspace) {
        rejectUpgrade(socket, 503, 'Service Unavailable');
        return;
      }
    }

    const verified = await settings.verifyAccess(ticket.pageId, ticket.user.userId);
    if (!verified || verified.workspaceId !== ticket.workspaceId) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }
    if (socket.destroyed) return;

    const existingRoom = rooms.get(ticket.pageId);
    if ((userConnections.get(ticket.user.userId)?.size ?? 0) >= settings.maxConnectionsPerUser) {
      rejectUpgrade(socket, 429, 'Too Many Requests');
      return;
    }
    if (!existingRoom) {
      const roomCount = workspaceRooms.get(verified.workspaceId)?.size ?? 0;
      if (roomCount >= settings.maxRoomsPerWorkspace) {
        rejectUpgrade(socket, 503, 'Service Unavailable');
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const room = getOrCreateRoom(ticket.pageId, verified.workspaceId);
      if (!room) {
        ws.close(1013, 'Room capacity reached');
        return;
      }
      attachConnection(room, ws, {
        userId: ticket.user.userId,
        workspaceId: verified.workspaceId,
        pageId: ticket.pageId,
        ...(ticket.sessionId ? { sessionId: ticket.sessionId } : {}),
        user: verified.user,
        ownedIds: new Set<number>(),
        rateWindowStartedAt: settings.now(),
        rateCount: 0,
        closed: false
      });
    });
  }

  const handleUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    const parsed = parseYjsRequest(req.url);
    if (!parsed.isYjs) return;
    void processUpgrade(req, socket, head, parsed).catch((error) => {
      logger.warn('Yjs upgrade failed', {
        error: error instanceof Error ? error.message : String(error)
      });
      rejectUpgrade(socket, 500, 'Internal Server Error');
    });
  };

  httpServer.on('upgrade', handleUpgrade);

  function closeConnection(conn: WebSocket, reason: string): void {
    try {
      conn.close(1008, reason.slice(0, 120));
    } catch {
      conn.terminate();
    }
  }

  function revoke(target: AccessRevocationTarget, reason = 'Permission revoked'): void {
    switch (target.type) {
      case 'workspace-user': {
        const { workspaceId, userId } = target;
        for (const room of rooms.values()) {
          if (room.workspaceId !== workspaceId) continue;
          for (const [conn, context] of room.conns) {
            if (context.userId === userId) closeConnection(conn, reason);
          }
        }
        break;
      }
      case 'workspace': {
        const { workspaceId } = target;
        for (const room of rooms.values()) {
          if (room.workspaceId !== workspaceId) continue;
          for (const conn of room.conns.keys()) closeConnection(conn, reason);
        }
        break;
      }
      case 'page': {
        const { pageId } = target;
        const room = rooms.get(pageId);
        if (!room) break;
        for (const conn of room.conns.keys()) closeConnection(conn, reason);
        break;
      }
      case 'user': {
        const { userId } = target;
        for (const room of rooms.values()) {
          for (const [conn, context] of room.conns) {
            if (context.userId === userId) closeConnection(conn, reason);
          }
        }
        break;
      }
      case 'session': {
        const { sessionId } = target;
        for (const room of rooms.values()) {
          for (const [conn, context] of room.conns) {
            if (context.sessionId === sessionId) closeConnection(conn, reason);
          }
        }
        break;
      }
    }
  }

  const close = (): Promise<void> =>
    new Promise((resolveClose) => {
      httpServer.off('upgrade', handleUpgrade);
      for (const room of rooms.values()) {
        for (const conn of room.conns.keys()) {
          conn.close(1001, 'Server shutting down');
        }
        room.awareness.destroy();
        room.doc.destroy();
      }
      rooms.clear();
      workspaceRooms.clear();
      userConnections.clear();
      sessionConnections.clear();
      wss.close(() => resolveClose());
    });

  return { wss, revoke, close };
}
