import { Router } from 'express';
import { createApiRateLimiter, createInviteRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { requireWorkspaceMember, requireWorkspaceRole } from '../permissions/permissions.middleware.js';
import {
  createWorkspaceHandler,
  deleteWorkspaceHandler,
  getWorkspaceHandler,
  inviteWorkspaceMemberHandler,
  listWorkspaceMembersHandler,
  listWorkspacesHandler,
  removeWorkspaceMemberHandler,
  updateWorkspaceHandler,
  updateWorkspaceMemberRoleHandler
} from './workspaces.controller.js';
import {
  CreateWorkspaceRequestSchema,
  InviteWorkspaceMemberRequestSchema,
  ListWorkspacesQuerySchema,
  PaginationQuerySchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  UpdateWorkspaceRequestSchema,
  WorkspaceIdParamSchema,
  WorkspaceMemberParamsSchema
} from './workspaces.schema.js';

export interface WorkspacesRouterRateLimitOptions {
  inviteWindowMs?: number;
  inviteMax?: number;
}

export function createWorkspacesRouter(options?: WorkspacesRouterRateLimitOptions): Router {
  const router = Router();
  const inviteLimiter = createInviteRateLimiter({
    windowMs: options?.inviteWindowMs,
    max: options?.inviteMax
  });

  router.use(requireAuth, createApiRateLimiter());

  router.post(
    '/',
    validateRequest({ body: CreateWorkspaceRequestSchema }),
    createWorkspaceHandler
  );

  router.get(
    '/',
    validateRequest({ query: ListWorkspacesQuerySchema }),
    listWorkspacesHandler
  );

  router.get(
    '/:id',
    validateRequest({ params: WorkspaceIdParamSchema }),
    requireWorkspaceMember(),
    getWorkspaceHandler
  );

  router.patch(
    '/:id',
    validateRequest({ params: WorkspaceIdParamSchema, body: UpdateWorkspaceRequestSchema }),
    requireWorkspaceRole(WORKSPACE_PERMISSIONS.MANAGE_SETTINGS),
    updateWorkspaceHandler
  );

  router.delete(
    '/:id',
    validateRequest({ params: WorkspaceIdParamSchema }),
    requireWorkspaceRole(WORKSPACE_PERMISSIONS.ARCHIVE_WORKSPACE),
    deleteWorkspaceHandler
  );

  router.get(
    '/:id/members',
    validateRequest({ params: WorkspaceIdParamSchema, query: PaginationQuerySchema }),
    requireWorkspaceMember(),
    listWorkspaceMembersHandler
  );

  router.post(
    '/:id/members',
    inviteLimiter,
    validateRequest({ params: WorkspaceIdParamSchema, body: InviteWorkspaceMemberRequestSchema }),
    requireWorkspaceRole(WORKSPACE_PERMISSIONS.INVITE_MEMBERS),
    inviteWorkspaceMemberHandler
  );

  router.patch(
    '/:id/members/:userId',
    validateRequest({
      params: WorkspaceMemberParamsSchema,
      body: UpdateWorkspaceMemberRoleRequestSchema
    }),
    requireWorkspaceRole(WORKSPACE_PERMISSIONS.INVITE_MEMBERS),
    updateWorkspaceMemberRoleHandler
  );

  router.delete(
    '/:id/members/:userId',
    validateRequest({ params: WorkspaceMemberParamsSchema }),
    requireWorkspaceMember(),
    removeWorkspaceMemberHandler
  );

  return router;
}

export const workspacesRouter = createWorkspacesRouter();
