import type { Server, Socket } from 'socket.io';
import { WORKSPACE_PERMISSIONS } from '../../permissions/permissions.constants.js';
import { assertPageAccess, assertWorkspaceAccess } from '../../permissions/permissions.service.js';
import type { PresenceStore } from '../presence.store.js';
import type { AuthenticatedSocketData } from '../realtime.auth.js';
import {
  SocketJoinPageSchema,
  SocketLeavePageSchema,
  SocketWorkspaceRoomSchema
} from '../realtime.schema.js';

export const pageRoom = (pageId: string) => `page:${pageId}`;
export const workspaceRoom = (workspaceId: string) => `workspace:${workspaceId}`;
export const userRoom = (userId: string) => `user:${userId}`;

type AckCallback = (response: Record<string, unknown>) => void;

export function registerRoomHandlers(
  io: Server,
  socket: Socket,
  presenceStore: PresenceStore,
  guardEvent: (fn: (...args: unknown[]) => Promise<void> | void) => (...args: unknown[]) => void
): void {
  const data = socket.data as AuthenticatedSocketData;

  socket.on(
    'client:join_page',
    guardEvent(async (rawPayload: unknown, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as AckCallback) : undefined;
      const parsed = SocketJoinPageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        const errPayload = {
          code: 'FORBIDDEN_PAGE_ACCESS',
          message: 'Invalid join_page payload'
        };
        socket.emit('server:error', errPayload);
        reply?.({ ok: false, error: errPayload });
        return;
      }

      const { pageId, workspaceId } = parsed.data;
      try {
        const { page } = await assertPageAccess(
          pageId,
          data.user.userId,
          WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
        );

        if (String(page.workspaceId) !== workspaceId) {
          const errPayload = {
            code: 'FORBIDDEN_PAGE_ACCESS',
            message: 'Page does not belong to the requested workspace'
          };
          socket.emit('server:error', errPayload);
          reply?.({ ok: false, error: errPayload });
          return;
        }

        await socket.join(pageRoom(pageId));
        data.pageWorkspaces.set(pageId, workspaceId);

        const { users, isFirstSocketForUser, presence } = presenceStore.joinPage(
          pageId,
          socket.id,
          data.user
        );

        socket.emit('server:page_joined', { pageId, workspaceId, users });
        socket.emit('server:presence_sync', { pageId, users });

        if (isFirstSocketForUser) {
          socket.to(pageRoom(pageId)).emit('server:user_joined', { pageId, user: presence });
        }

        reply?.({ ok: true, pageId, workspaceId, users });
      } catch {
        const errPayload = {
          code: 'FORBIDDEN_PAGE_ACCESS',
          message: 'You do not have access to this page'
        };
        socket.emit('server:error', errPayload);
        reply?.({ ok: false, error: errPayload });
      }
    })
  );

  socket.on(
    'client:leave_page',
    guardEvent(async (rawPayload: unknown, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as AckCallback) : undefined;
      const parsed = SocketLeavePageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        reply?.({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid pageId' } });
        return;
      }

      const { pageId } = parsed.data;
      await socket.leave(pageRoom(pageId));
      data.pageWorkspaces.delete(pageId);

      const left = presenceStore.leavePage(pageId, socket.id);
      if (left?.wasLastSocketForUser) {
        io.to(pageRoom(pageId)).emit('server:user_left', {
          pageId,
          userId: left.userId
        });
      }

      reply?.({ ok: true, pageId });
    })
  );

  socket.on(
    'client:join_workspace',
    guardEvent(async (rawPayload: unknown, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as AckCallback) : undefined;
      const parsed = SocketWorkspaceRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        const errPayload = {
          code: 'FORBIDDEN_WORKSPACE_ACCESS',
          message: 'Invalid workspaceId'
        };
        socket.emit('server:error', errPayload);
        reply?.({ ok: false, error: errPayload });
        return;
      }

      const { workspaceId } = parsed.data;
      try {
        await assertWorkspaceAccess(
          workspaceId,
          data.user.userId,
          WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
        );
        await socket.join(workspaceRoom(workspaceId));
        data.workspaceRooms.add(workspaceId);
        socket.emit('server:workspace_joined', { workspaceId });
        reply?.({ ok: true, workspaceId });
      } catch {
        const errPayload = {
          code: 'FORBIDDEN_WORKSPACE_ACCESS',
          message: 'You do not have access to this workspace'
        };
        socket.emit('server:error', errPayload);
        reply?.({ ok: false, error: errPayload });
      }
    })
  );

  socket.on(
    'client:leave_workspace',
    guardEvent(async (rawPayload: unknown, ack?: unknown) => {
      const reply = typeof ack === 'function' ? (ack as AckCallback) : undefined;
      const parsed = SocketWorkspaceRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        reply?.({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid workspaceId' } });
        return;
      }

      const { workspaceId } = parsed.data;
      await socket.leave(workspaceRoom(workspaceId));
      data.workspaceRooms.delete(workspaceId);
      reply?.({ ok: true, workspaceId });
    })
  );
}
