import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import type { Awareness } from 'y-protocols/awareness';

export interface YjsPresenceUser {
  clientId: number;
  userId: string;
  name: string;
  color: string;
  blockId?: string;
  cursor?: { x: number; y: number };
}

export interface YjsEditorOptions {
  docId: string;
  wsUrl: string;
  userId: string;
  userName: string;
  userColor: string;
  onAwarenessChange: (users: YjsPresenceUser[]) => void;
  onStatusChange?: (status: 'connected' | 'disconnected' | 'connecting') => void;
}

export class YjsEditor {
  private readonly ydoc: Y.Doc;
  private readonly provider: WebsocketProvider;
  private readonly awareness: Awareness;
  private readonly userId: string;
  private readonly userName: string;
  private readonly userColor: string;
  private disposed = false;

  constructor(opts: YjsEditorOptions) {
    this.userId = opts.userId;
    this.userName = opts.userName;
    this.userColor = opts.userColor;
    this.ydoc = new Y.Doc();

    this.provider = new WebsocketProvider(opts.wsUrl, opts.docId, this.ydoc, {
      params: {
        userId: opts.userId,
        userName: opts.userName,
        userColor: opts.userColor
      }
    });

    this.awareness = this.provider.awareness;

    this.awareness.setLocalState({
      user: {
        id: opts.userId,
        name: opts.userName,
        color: opts.userColor
      }
    });

    this.awareness.on('change', () => {
      if (this.disposed) return;
      const users: YjsPresenceUser[] = [];
      this.awareness.getStates().forEach((state, clientId) => {
        if (clientId === this.awareness.clientID) return;
        const remoteUser = state.user as { id?: string; name?: string; color?: string } | undefined;
        if (!remoteUser?.name) return;
        users.push({
          clientId,
          userId: remoteUser.id || String(clientId),
          name: remoteUser.name,
          color: remoteUser.color || '#9f351f',
          blockId: typeof state.blockId === 'string' ? state.blockId : undefined,
          cursor: state.cursor as { x: number; y: number } | undefined
        });
      });
      opts.onAwarenessChange(users);
    });

    this.provider.on('status', (event: { status: 'connected' | 'disconnected' | 'connecting' }) => {
      opts.onStatusChange?.(event.status);
    });
  }

  setActiveBlock(blockId: string): void {
    if (this.disposed) return;
    const current = this.awareness.getLocalState() ?? {};
    this.awareness.setLocalState({
      ...current,
      user: {
        id: this.userId,
        name: this.userName,
        color: this.userColor
      },
      blockId
    });
  }

  setCursorPosition(x: number, y: number): void {
    if (this.disposed) return;
    const current = this.awareness.getLocalState() ?? {};
    this.awareness.setLocalState({
      ...current,
      user: {
        id: this.userId,
        name: this.userName,
        color: this.userColor
      },
      cursor: { x, y }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.provider.destroy();
    this.ydoc.destroy();
  }
}
