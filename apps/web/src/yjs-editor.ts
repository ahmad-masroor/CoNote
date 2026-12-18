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
  getTicket: () => Promise<string>;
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
  private readonly getTicket: () => Promise<string>;
  private readonly userId: string;
  private readonly userName: string;
  private readonly userColor: string;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;

  constructor(opts: YjsEditorOptions) {
    this.userId = opts.userId;
    this.userName = opts.userName;
    this.userColor = opts.userColor;
    this.getTicket = opts.getTicket;
    this.ydoc = new Y.Doc();

    this.provider = new WebsocketProvider(opts.wsUrl, opts.docId, this.ydoc, {
      connect: false,
      params: {},
      shouldReconnect: () => false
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
      if (event.status === 'connected') this.reconnectAttempts = 0;
      opts.onStatusChange?.(event.status);
    });
    this.provider.on('connection-close', () => this.scheduleReconnect());
    void this.connectWithFreshTicket();
  }

  private connectWithFreshTicket = async (): Promise<void> => {
    if (this.disposed) return;
    try {
      const ticket = await this.getTicket();
      if (this.disposed) return;
      this.provider.params = { ticket };
      this.provider.connect();
    } catch {
      this.scheduleReconnect();
    }
  };

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const delayMs = Math.min(15_000, 2000 * 2 ** Math.min(this.reconnectAttempts - 1, 3));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectWithFreshTicket();
    }, delayMs);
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
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.provider.destroy();
    this.ydoc.destroy();
  }
}
