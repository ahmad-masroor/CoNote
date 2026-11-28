import { config } from '../config/index.js';
import { appStore } from '../state/store.js';

class RealtimeClient {
  constructor() {
    this.socket = null;
    this.eventListeners = new Map();
  }

  connect() {
    if (typeof window.io === 'undefined') {
      console.warn('[Realtime] Socket.IO client library not loaded in window. Operating in offline/mock mode.');
      appStore.setState({ connectionStatus: 'ready' });
      return;
    }

    const token = localStorage.getItem('conote_token');
    this.socket = window.io(config.realtimeUrl, {
      auth: { token },
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    });

    this.socket.on('connect', () => {
      console.log('[Realtime] Connected to Socket.IO server with ID:', this.socket.id);
      appStore.setState({ connectionStatus: 'connected' });
    });

    this.socket.on('disconnect', (reason) => {
      console.warn('[Realtime] Disconnected from server:', reason);
      appStore.setState({ connectionStatus: 'disconnected' });
    });

    this.socket.on('connect_error', (error) => {
      console.error('[Realtime] Connection error:', error.message);
      appStore.setState({ connectionStatus: 'error' });
    });
  }

  joinPage(pageId, workspaceId) {
    if (!this.socket) return;
    this.socket.emit('client:join_page', { pageId, workspaceId });
  }

  leavePage(pageId) {
    if (!this.socket) return;
    this.socket.emit('client:leave_page', { pageId });
  }

  sendBlockOp(operation) {
    if (!this.socket) return;
    this.socket.emit('client:block_op', operation);
  }

  sendCursorMove(pageId, blockId, cursorOffset) {
    if (!this.socket) return;
    this.socket.emit('client:cursor_move', { pageId, blockId, cursorOffset });
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}

export const realtime = new RealtimeClient();
