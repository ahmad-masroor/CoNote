import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { WebSocket } from 'ws';
import {
  attachYjsServer,
  sanitizeAwarenessUpdate,
  type YjsGateway,
  type YjsServerOptions
} from './yjs-server.js';
import { YjsTicketStore, type YjsTicketIdentity } from './yjs-ticket.store.js';

const ALICE: YjsTicketIdentity = { userId: 'u1', name: 'Alice', color: '#9f351f' };
const BOB: YjsTicketIdentity = { userId: 'u2', name: 'Bob', color: '#315d4a' };

function listenOnEphemeralPort(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Expected numeric port'));
        return;
      }
      resolve(address.port);
    });
  });
}

function wsUrl(port: number, room: string, ticket?: string): string {
  return `ws://127.0.0.1:${port}/yjs/${room}${ticket ? `?ticket=${encodeURIComponent(ticket)}` : ''}`;
}

function connectYjsClient(port: number, room: string, ticket?: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl(port, room, ticket));
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('Timed out connecting Yjs client'));
    }, 3000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once('unexpected-response', (_req, res) => {
      clearTimeout(timer);
      reject(new Error(`Unexpected HTTP status ${res.statusCode}`));
    });
    ws.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function attemptConnect(
  port: number,
  room: string,
  ticket?: string
): Promise<{ status: number | null; closeCode: number | null }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl(port, room, ticket));
    let settled = false;
    const finish = (result: { status: number | null; closeCode: number | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: null, closeCode: null }), 3000);
    ws.on('error', () => undefined);
    ws.once('unexpected-response', (_req, res) => {
      const status = typeof res.statusCode === 'number' ? res.statusCode : null;
      res.resume();
      finish({ status, closeCode: null });
    });
    ws.once('open', () => {
      ws.close();
      finish({ status: 101, closeCode: null });
    });
    ws.once('close', (code) => finish({ status: null, closeCode: code }));
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      reject(new Error('Socket already closed'));
      return;
    }
    const timer = setTimeout(() => reject(new Error('Timed out waiting for close')), 3000);
    ws.once('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

function awarenessMessage(state: Record<string, unknown>, clientId = 1): Uint8Array {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, 1);
  encoding.writeVarUint(update, clientId);
  encoding.writeVarUint(update, 1);
  encoding.writeVarString(update, JSON.stringify(state));

  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 1);
  encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
  return encoding.toUint8Array(message);
}

describe('attachYjsServer authentication and control', () => {
  let httpServer: http.Server | null = null;
  let gateway: YjsGateway | null = null;
  let store: YjsTicketStore;
  let clock: number;
  let verifyAccess: ReturnType<typeof vi.fn>;
  const sockets: WebSocket[] = [];

  function start(options: Partial<YjsServerOptions> = {}) {
    httpServer = http.createServer();
    store = new YjsTicketStore({ ttlMs: 30_000, now: () => clock });
    verifyAccess = vi.fn(
      async (pageId: string, userId: string) => {
        const workspaceId = pageId === 'page-other' ? 'ws-2' : 'ws-1';
        const identity = userId === 'u1' ? ALICE : userId === 'u2' ? BOB : null;
        return identity ? { workspaceId, user: identity } : null;
      }
    );
    gateway = attachYjsServer(httpServer, {
      ticketStore: store,
      verifyAccess,
      now: () => clock,
      ...options
    });
    return listenOnEphemeralPort(httpServer);
  }

  function ticketFor(
    pageId: string,
    identity: YjsTicketIdentity,
    workspaceId = 'ws-1',
    sessionId?: string
  ): string {
    return store.issue({
      pageId,
      workspaceId,
      user: identity,
      ...(sessionId ? { sessionId } : {})
    }).ticket;
  }

  beforeEach(() => {
    clock = 1_700_000_000_000;
  });

  afterEach(async () => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    sockets.length = 0;
    if (gateway) {
      await gateway.close();
      gateway = null;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = null;
    }
  });

  it('rejects missing, invalid, expired, reused, and unauthorized tickets', async () => {
    const port = await start();

    expect(await attemptConnect(port, 'page-123')).toEqual({ status: 400, closeCode: null });
    expect(await attemptConnect(port, 'page-123', 'not-a-valid-ticket')).toEqual({
      status: 401,
      closeCode: null
    });

    const expired = ticketFor('page-123', ALICE);
    clock += 31_000;
    expect(await attemptConnect(port, 'page-123', expired)).toEqual({
      status: 401,
      closeCode: null
    });

    const reusable = ticketFor('page-123', ALICE);
    const ws = await connectYjsClient(port, 'page-123', reusable);
    sockets.push(ws);
    expect(await attemptConnect(port, 'page-123', reusable)).toEqual({
      status: 401,
      closeCode: null
    });

    verifyAccess.mockResolvedValueOnce(null);
    const deniedTicket = ticketFor('page-123', ALICE);
    expect(await attemptConnect(port, 'page-123', deniedTicket)).toEqual({
      status: 403,
      closeCode: null
    });
  });

  it('rejects wrong-room and wrong-workspace tickets', async () => {
    const port = await start();
    const pageTicket = ticketFor('page-123', ALICE);
    expect(await attemptConnect(port, 'page-other', pageTicket)).toEqual({
      status: 403,
      closeCode: null
    });

    verifyAccess.mockResolvedValueOnce({
      workspaceId: 'ws-other',
      user: ALICE
    });
    const workspaceMismatchTicket = ticketFor('page-123', ALICE, 'ws-1');
    expect(await attemptConnect(port, 'page-123', workspaceMismatchTicket)).toEqual({
      status: 403,
      closeCode: null
    });
  });

  it('syncs document updates and replaces client-supplied awareness identity with the server identity', async () => {
    const port = await start();
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awarenessA = new awarenessProtocol.Awareness(docA);
    const awarenessB = new awarenessProtocol.Awareness(docB);

    const wsA = await connectYjsClient(port, 'page-123', ticketFor('page-123', ALICE));
    const wsB = await connectYjsClient(port, 'page-123', ticketFor('page-123', BOB));
    sockets.push(wsA, wsB);

    const wireClient = (ws: WebSocket, doc: Y.Doc, awareness: awarenessProtocol.Awareness) => {
      ws.on('message', (raw: Buffer) => {
        const decoder = decoding.createDecoder(new Uint8Array(raw));
        const type = decoding.readVarUint(decoder);
        if (type === 0) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, 0);
          syncProtocol.readSyncMessage(decoder, encoder, doc, 'remote');
          if (encoding.length(encoder) > 1) {
            ws.send(encoding.toUint8Array(encoder));
          }
        } else if (type === 1) {
          awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), 'remote');
        }
      });

      doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === 'remote') return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        syncProtocol.writeUpdate(encoder, update);
        ws.send(encoding.toUint8Array(encoder));
      });

      awareness.on(
        'update',
        ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
          if (origin === 'remote') return;
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, 1);
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(awareness, added.concat(updated, removed))
          );
          ws.send(encoding.toUint8Array(encoder));
        }
      );
    };

    wireClient(wsA, docA, awarenessA);
    wireClient(wsB, docB, awarenessB);

    docA.getArray<string>('blocks').push(['hello yjs']);
    awarenessA.setLocalState({
      user: { id: 'spoofed-user', name: 'Mallory', color: '#000000' },
      cursor: { x: 42, y: 84 }
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for Yjs sync')), 3000);
      const check = () => {
        const syncedText = docB.getArray<string>('blocks').toArray();
        const remoteState = awarenessB.getStates().get(docA.clientID) as
          | { cursor?: { x: number; y: number }; user?: { id: string; name: string; color: string } }
          | undefined;
        if (
          syncedText[0] === 'hello yjs' &&
          remoteState?.cursor?.x === 42 &&
          remoteState?.cursor?.y === 84 &&
          remoteState?.user?.id === 'u1'
        ) {
          clearTimeout(timeout);
          resolve();
        }
      };
      docB.on('update', check);
      awarenessB.on('change', check);
    });

    const remoteState = awarenessB.getStates().get(docA.clientID) as {
      user: { id: string; name: string; color: string };
    };
    expect(remoteState.user).toEqual({ id: 'u1', name: 'Alice', color: '#9f351f' });

    awarenessA.destroy();
    awarenessB.destroy();
    docA.destroy();
    docB.destroy();
  });

  it('ignores awareness updates that try to modify another connection client id', () => {
    const owned = new Set<number>();
    const foreign = new Set<number>([7]);
    const update = encoding.createEncoder();
    encoding.writeVarUint(update, 1);
    encoding.writeVarUint(update, 7);
    encoding.writeVarUint(update, 5);
    encoding.writeVarString(update, JSON.stringify({ user: { id: 'u2' }, cursor: { x: 1, y: 1 } }));

    expect(sanitizeAwarenessUpdate(encoding.toUint8Array(update), ALICE, owned, foreign)).toBeNull();
    expect(owned.size).toBe(0);
  });

  it('caps connections per user and rooms per workspace', async () => {
    const port = await start({ maxConnectionsPerUser: 2, maxRoomsPerWorkspace: 1 });

    const first = await connectYjsClient(port, 'page-123', ticketFor('page-123', ALICE));
    const second = await connectYjsClient(port, 'page-123', ticketFor('page-123', ALICE));
    sockets.push(first, second);

    expect(await attemptConnect(port, 'page-123', ticketFor('page-123', ALICE))).toEqual({
      status: 429,
      closeCode: null
    });

    expect(await attemptConnect(port, 'page-2', ticketFor('page-2', BOB, 'ws-1'))).toEqual({
      status: 503,
      closeCode: null
    });
  });

  it('closes a flooding connection and oversized messages', async () => {
    const port = await start({ maxMessagesPerWindow: 4, rateWindowMs: 60_000, maxMessageBytes: 512 });

    const flood = await connectYjsClient(port, 'page-123', ticketFor('page-123', ALICE));
    sockets.push(flood);
    const closed = waitForClose(flood);
    const message = awarenessMessage({ cursor: { x: 1, y: 1 } });
    for (let i = 0; i < 6; i += 1) {
      if (flood.readyState === WebSocket.OPEN) flood.send(message);
    }
    const floodClose = await closed;
    expect(floodClose.code).toBe(1008);
    expect(floodClose.reason).toContain('Rate limit');

    const oversized = await connectYjsClient(port, 'page-123', ticketFor('page-123', BOB));
    sockets.push(oversized);
    const oversizedClosed = waitForClose(oversized);
    oversized.send(Buffer.alloc(700, 1));
    const oversizedClose = await oversizedClosed;
    expect([1009, 1006]).toContain(oversizedClose.code);
  });

  it('closes sockets when access is revoked by user, page, and session', async () => {
    const port = await start();
    const alice = await connectYjsClient(port, 'page-123', ticketFor('page-123', ALICE, 'ws-1', 'session-a'));
    const bob = await connectYjsClient(port, 'page-123', ticketFor('page-123', BOB));
    sockets.push(alice, bob);

    const aliceClosed = waitForClose(alice);
    gateway!.revoke({ type: 'workspace-user', workspaceId: 'ws-1', userId: 'u1' }, 'ROLE_REVOKED');
    const result = await aliceClosed;
    expect(result.code).toBe(1008);
    expect(result.reason).toContain('ROLE_REVOKED');
    expect(bob.readyState).toBe(WebSocket.OPEN);

    const bobClosed = waitForClose(bob);
    gateway!.revoke({ type: 'page', pageId: 'page-123' }, 'PAGE_DELETED');
    expect((await bobClosed).code).toBe(1008);

    const sessionSocket = await connectYjsClient(port, 'page-123', ticketFor('page-123', BOB, 'ws-1', 'session-b'));
    sockets.push(sessionSocket);
    const sessionClosed = waitForClose(sessionSocket);
    gateway!.revoke({ type: 'session', sessionId: 'session-b' }, 'SESSION_REVOKED');
    expect((await sessionClosed).code).toBe(1008);
  });
});
