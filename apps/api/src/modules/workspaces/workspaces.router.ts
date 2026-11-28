import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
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

export const workspacesRouter = Router();

workspacesRouter.use(requireAuth, createApiRateLimiter());

workspacesRouter.post(
  '/',
  validateRequest({ body: CreateWorkspaceRequestSchema }),
  createWorkspaceHandler
);

workspacesRouter.get(
  '/',
  validateRequest({ query: ListWorkspacesQuerySchema }),
  listWorkspacesHandler
);

workspacesRouter.get(
  '/:id',
  validateRequest({ params: WorkspaceIdParamSchema }),
  requireWorkspaceMember(),
  getWorkspaceHandler
);

workspacesRouter.patch(
  '/:id',
  validateRequest({ params: WorkspaceIdParamSchema, body: UpdateWorkspaceRequestSchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.MANAGE_SETTINGS),
  updateWorkspaceHandler
);

workspacesRouter.delete(
  '/:id',
  validateRequest({ params: WorkspaceIdParamSchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.ARCHIVE_WORKSPACE),
  deleteWorkspaceHandler
);

workspacesRouter.get(
  '/:id/members',
  validateRequest({ params: WorkspaceIdParamSchema, query: PaginationQuerySchema }),
  requireWorkspaceMember(),
  listWorkspaceMembersHandler
);

workspacesRouter.post(
  '/:id/members',
  validateRequest({ params: WorkspaceIdParamSchema, body: InviteWorkspaceMemberRequestSchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.INVITE_MEMBERS),
  inviteWorkspaceMemberHandler
);

workspacesRouter.patch(
  '/:id/members/:userId',
  validateRequest({
    params: WorkspaceMemberParamsSchema,
    body: UpdateWorkspaceMemberRoleRequestSchema
  }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.INVITE_MEMBERS),
  updateWorkspaceMemberRoleHandler
);

workspacesRouter.delete(
  '/:id/members/:userId',
  validateRequest({ params: WorkspaceMemberParamsSchema }),
  requireWorkspaceMember(),
  removeWorkspaceMemberHandler
);
