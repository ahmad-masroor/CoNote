import type { WorkspaceRole } from '@conote/contracts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  color: string;
  sessionId?: string;
}

export interface ActiveWorkspaceMembership {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      workspaceMembership?: ActiveWorkspaceMembership;
    }
  }
}

export {};
