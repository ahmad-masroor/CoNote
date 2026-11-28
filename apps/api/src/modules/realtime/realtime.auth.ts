import type { Socket } from 'socket.io';
import { authenticateAccessToken } from '../../middleware/requireAuth.js';

export interface SocketUserContext {
  userId: string;
  email: string;
  name: string;
  color: string;
  sessionId?: string;
}

export interface AuthenticatedSocketData {
  user: SocketUserContext;
  tokenExpMs: number | null;
  pageWorkspaces: Map<string, string>;
  workspaceRooms: Set<string>;
}

export async function authenticateSocketToken(rawToken: unknown): Promise<{
  user: SocketUserContext;
  tokenExpMs: number | null;
}> {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    throw new Error('Unauthorized');
  }

  const { user, expiresAtMs } = await authenticateAccessToken(rawToken.trim());
  return {
    user: {
      userId: user.id,
      email: user.email,
      name: user.fullName,
      color: user.color,
      ...(user.sessionId ? { sessionId: user.sessionId } : {})
    },
    tokenExpMs: expiresAtMs
  };
}

export function createSocketAuthMiddleware(options?: {
  onCanAcceptUser?: (userId: string) => void;
}) {
  return async (socket: Socket, next: (err?: Error) => void): Promise<void> => {
    try {
      const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
      const { user, tokenExpMs } = await authenticateSocketToken(token);

      options?.onCanAcceptUser?.(user.userId);

      const data = socket.data as AuthenticatedSocketData;
      data.user = user;
      data.tokenExpMs = tokenExpMs;
      data.pageWorkspaces = new Map<string, string>();
      data.workspaceRooms = new Set<string>();

      next();
    } catch (error) {
      if (error instanceof Error && error.message.includes('Too many')) {
        next(error);
        return;
      }
      next(new Error('Unauthorized'));
    }
  };
}
