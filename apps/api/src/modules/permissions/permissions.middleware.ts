import type { NextFunction, Request, Response } from 'express';
import type { WorkspaceRole } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { assertWorkspaceAccess } from './permissions.service.js';

export function requireWorkspaceRole(allowedRoles?: readonly WorkspaceRole[], paramName = 'id') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
      }

      const workspaceId = req.params[paramName];
      if (!workspaceId) {
        throw new AppError('Workspace ID is required', 400, 'VALIDATION_ERROR');
      }

      const { membership } = await assertWorkspaceAccess(workspaceId, req.user.id, allowedRoles);
      req.workspaceMembership = {
        id: String(membership._id),
        workspaceId: String(membership.workspaceId),
        userId: String(membership.userId),
        role: membership.role
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireWorkspaceMember = (paramName = 'id') =>
  requireWorkspaceRole(undefined, paramName);
