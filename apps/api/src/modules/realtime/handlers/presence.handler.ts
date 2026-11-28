import type { Socket } from 'socket.io';
import type { CursorThrottle } from '../cursorThrottle.js';
import type { PresenceStore } from '../presence.store.js';
import type { AuthenticatedSocketData } from '../realtime.auth.js';
import { SocketCursorMoveSchema } from '../realtime.schema.js';
import { pageRoom } from './rooms.handler.js';

export function registerPresenceHandlers(
  socket: Socket,
  presenceStore: PresenceStore,
  cursorThrottle: CursorThrottle,
  guardEvent: (fn: (...args: unknown[]) => Promise<void> | void) => (...args: unknown[]) => void
): void {
  const data = socket.data as AuthenticatedSocketData;

  socket.on(
    'client:cursor_move',
    guardEvent((rawPayload: unknown) => {
      const parsed = SocketCursorMoveSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return;
      }

      const { pageId, blockId, cursorOffset } = parsed.data;
      if (!socket.rooms.has(pageRoom(pageId))) {
        return;
      }

      if (!cursorThrottle.shouldAllow(socket.id, pageId)) {
        return;
      }

      presenceStore.updateCursor(pageId, socket.id, blockId, cursorOffset);

      socket.to(pageRoom(pageId)).emit('server:cursor_moved', {
        pageId,
        userId: data.user.userId,
        userName: data.user.name,
        userColor: data.user.color,
        blockId,
        cursorOffset,
        timestamp: new Date().toISOString()
      });
    })
  );
}
