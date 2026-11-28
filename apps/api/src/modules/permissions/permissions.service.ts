import mongoose from 'mongoose';
import type { WorkspaceRole } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import {
  WorkspaceMembershipModel,
  WorkspaceModel,
  type WorkspaceLean,
  type WorkspaceMembershipLean
} from '../workspaces/workspaces.model.js';
import { WORKSPACE_ROLE_WEIGHT } from './permissions.constants.js';

export function hasMinimumWorkspaceRole(
  actualRole: WorkspaceRole,
  requiredRole: WorkspaceRole
): boolean {
  return WORKSPACE_ROLE_WEIGHT[actualRole] >= WORKSPACE_ROLE_WEIGHT[requiredRole];
}

export async function assertWorkspaceAccess(
  workspaceId: string,
  userId: string,
  allowedRoles?: readonly WorkspaceRole[]
): Promise<{ workspace: WorkspaceLean; membership: WorkspaceMembershipLean }> {
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    throw new AppError('Invalid workspace ID format', 400, 'VALIDATION_ERROR');
  }

  const workspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>().exec();
  if (!workspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }

  const membership = await WorkspaceMembershipModel.findOne({ workspaceId, userId })
    .lean<WorkspaceMembershipLean>()
    .exec();

  if (!membership) {
    throw new AppError('You do not have access to this workspace', 403, 'FORBIDDEN');
  }

  if (allowedRoles && !allowedRoles.includes(membership.role)) {
    throw new AppError(
      'You do not have sufficient permissions for this action',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  return { workspace, membership };
}
