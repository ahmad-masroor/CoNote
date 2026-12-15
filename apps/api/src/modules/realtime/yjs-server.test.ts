import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { WebSocket } from 'ws';
import { attachYjsServer, type YjsGateway } from './yjs-server.js';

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

function connectYjsClient(port: number, room: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/${room}`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

describe('attachYjsServer', () => {
  let httpServer: http.Server | null = null;
  let yjsGateway: YjsGateway | null = null;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
    sockets.length = 0;

    if (yjsGateway) {
      await yjsGateway.close();
      yjsGateway = null;
    }

    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = null;
    }
  });

  it('syncs Yjs document updates and awareness state between two clients in the same room', async () => {
    httpServer = http.createServer();
    yjsGateway = attachYjsServer(httpServer);
    const port = await listenOnEphemeralPort(httpServer);

    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const awarenessA = new awarenessProtocol.Awareness(docA);
    const awarenessB = new awarenessProtocol.Awareness(docB);

    const wsA = await connectYjsClient(port, 'page-123');
    const wsB = await connectYjsClient(port, 'page-123');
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
    awarenessA.setLocalState({ user: { id: 'u1', name: 'Alice', color: '#9f351f' }, cursor: { x: 42, y: 84 } });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for Yjs sync')), 3000);
      const check = () => {
        const syncedText = docB.getArray<string>('blocks').toArray();
        const remoteCursor = awarenessB.getStates().get(docA.clientID)?.cursor as { x: number; y: number } | undefined;
        if (syncedText[0] === 'hello yjs' && remoteCursor?.x === 42 && remoteCursor?.y === 84) {
          clearTimeout(timeout);
          resolve();
        }
      };
      docB.on('update', check);
      awarenessB.on('change', check);
    });

    expect(docB.getArray<string>('blocks').toArray()).toEqual(['hello yjs']);
    expect(awarenessB.getStates().get(docA.clientID)?.cursor).toEqual({ x: 42, y: 84 });

    awarenessA.destroy();
    awarenessB.destroy();
    docA.destroy();
    docB.destroy();
  });
});
