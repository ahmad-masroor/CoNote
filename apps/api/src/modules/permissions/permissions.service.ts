import mongoose, { type ClientSession } from 'mongoose';
import type { WorkspaceRole } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { PageModel, type PageLean } from '../pages/pages.model.js';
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
  allowedRoles?: readonly WorkspaceRole[],
  session?: ClientSession
): Promise<{ workspace: WorkspaceLean; membership: WorkspaceMembershipLean }> {
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    throw new AppError('Invalid workspace ID format', 400, 'VALIDATION_ERROR');
  }

  const workspaceQuery = WorkspaceModel.findById(workspaceId);
  if (session) workspaceQuery.session(session);
  const workspace = await workspaceQuery.lean<WorkspaceLean>().exec();
  if (!workspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }

  const membershipQuery = WorkspaceMembershipModel.findOne({ workspaceId, userId });
  if (session) membershipQuery.session(session);
  const membership = await membershipQuery.lean<WorkspaceMembershipLean>().exec();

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

export interface AssertPageAccessOptions {
  requireActiveWorkspace?: boolean;
  deletedPageBehavior?: 'not_found' | 'bad_request' | 'allow';
  session?: ClientSession;
}

/**
 * Shared page authorization check for REST endpoints and Socket.IO room/op handlers.
 * Verifies valid page ID, page existence, workspace membership/RBAC, and optional
 * active-workspace / non-deleted-page invariants.
 */
export async function assertPageAccess(
  pageId: string,
  userId: string,
  allowedRoles?: readonly WorkspaceRole[],
  options?: AssertPageAccessOptions
): Promise<{ page: PageLean; workspace: WorkspaceLean; membership: WorkspaceMembershipLean }> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const pageQuery = PageModel.findById(pageId);
  if (options?.session) pageQuery.session(options.session);
  const page = await pageQuery.lean<PageLean>().exec();
  if (!page) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const { workspace, membership } = await assertWorkspaceAccess(
    String(page.workspaceId),
    userId,
    allowedRoles,
    options?.session
  );

  if (options?.requireActiveWorkspace && workspace.isArchived) {
    throw new AppError('Cannot modify content in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  const deletedBehavior = options?.deletedPageBehavior ?? 'not_found';
  if (page.isDeleted && deletedBehavior !== 'allow') {
    if (deletedBehavior === 'bad_request') {
      throw new AppError('Cannot modify a deleted page; restore it first', 400, 'PAGE_DELETED');
    }
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  return { page, workspace, membership };
}
