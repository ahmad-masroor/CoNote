import type http from 'node:http';
import type { Duplex } from 'node:stream';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { logger } from '../../lib/logger.js';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const YJS_PATH_PREFIX = '/yjs/';

interface YjsRoom {
  name: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, Set<number>>;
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

function extractRoomName(url: string | undefined): string | null {
  if (!url) return null;
  const pathname = url.split('?')[0];
  if (!pathname.startsWith(YJS_PATH_PREFIX)) return null;
  const roomName = decodeURIComponent(pathname.slice(YJS_PATH_PREFIX.length)).trim();
  return roomName.length > 0 ? roomName : null;
}

export interface YjsGateway {
  wss: WebSocketServer;
  close: () => Promise<void>;
}

export function attachYjsServer(httpServer: http.Server): YjsGateway {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, YjsRoom>();

  function getOrCreateRoom(name: string): YjsRoom {
    const existing = rooms.get(name);
    if (existing) return existing;

    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);
    const conns = new Map<WebSocket, Set<number>>();
    const room: YjsRoom = { name, doc, awareness, conns };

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
        if (origin instanceof WebSocket) {
          const controlledIds = room.conns.get(origin);
          if (controlledIds) {
            for (const clientId of added) controlledIds.add(clientId);
            for (const clientId of removed) controlledIds.delete(clientId);
          }
        }

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
        );
        broadcastRoom(room, encoding.toUint8Array(encoder));
      }
    );

    rooms.set(name, room);
    return room;
  }

  function closeConnection(room: YjsRoom, conn: WebSocket): void {
    const controlledIds = room.conns.get(conn);
    if (controlledIds) {
      room.conns.delete(conn);
      if (controlledIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlledIds), null);
      }
    }

    if (room.conns.size === 0) {
      room.awareness.destroy();
      room.doc.destroy();
      rooms.delete(room.name);
    }
  }

  wss.on('connection', (conn: WebSocket, req: http.IncomingMessage) => {
    const roomName = extractRoomName(req.url);
    if (!roomName) {
      conn.close(1008, 'Invalid Yjs room path');
      return;
    }

    const room = getOrCreateRoom(roomName);
    room.conns.set(conn, new Set<number>());

    // Send Sync Step 1
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, room.doc);
    sendBinary(conn, encoding.toUint8Array(syncEncoder));

    // Send initial awareness states if any clients are present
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
      const data =
        rawData instanceof ArrayBuffer
          ? new Uint8Array(rawData)
          : Array.isArray(rawData)
            ? new Uint8Array(Buffer.concat(rawData))
            : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);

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
        awarenessProtocol.applyAwarenessUpdate(
          room.awareness,
          decoding.readVarUint8Array(decoder),
          conn
        );
      }
    });

    conn.on('close', () => {
      closeConnection(room, conn);
    });

    conn.on('error', () => {
      closeConnection(room, conn);
    });
  });

  const handleUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!extractRoomName(req.url)) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  httpServer.on('upgrade', handleUpgrade);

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
      wss.close(() => resolveClose());
    });

  return { wss, close };
}
