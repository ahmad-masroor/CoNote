import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { requireWorkspaceMember, requireWorkspaceRole } from '../permissions/permissions.middleware.js';
import {
  createPageHandler,
  deletePageHandler,
  getPageHandler,
  getWorkspacePageTreeHandler,
  listWorkspacePagesHandler,
  restorePageHandler,
  updatePageHandler
} from './pages.controller.js';
import {
  CreatePageBodySchema,
  GetPageQuerySchema,
  ListPagesQuerySchema,
  PageIdParamSchema,
  UpdatePageBodySchema,
  WorkspacePagesParamSchema
} from './pages.schema.js';

export const workspacePagesRouter = Router({ mergeParams: true });

// Apply requireAuth per route rather than router-wide so mounting at /workspaces
// alongside workspacesRouter does not execute requireAuth twice on workspace requests.
workspacePagesRouter.get(
  '/:wId/pages',
  requireAuth,
  validateRequest({ params: WorkspacePagesParamSchema, query: ListPagesQuerySchema }),
  requireWorkspaceMember('wId'),
  listWorkspacePagesHandler
);

workspacePagesRouter.get(
  '/:wId/page-tree',
  requireAuth,
  validateRequest({ params: WorkspacePagesParamSchema }),
  requireWorkspaceMember('wId'),
  getWorkspacePageTreeHandler
);

workspacePagesRouter.post(
  '/:wId/pages',
  requireAuth,
  validateRequest({ params: WorkspacePagesParamSchema, body: CreatePageBodySchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.EDIT_CONTENT, 'wId'),
  createPageHandler
);

export const pagesRouter = Router();

pagesRouter.use(requireAuth);

pagesRouter.get(
  '/:id',
  validateRequest({ params: PageIdParamSchema, query: GetPageQuerySchema }),
  getPageHandler
);

pagesRouter.patch(
  '/:id',
  validateRequest({ params: PageIdParamSchema, body: UpdatePageBodySchema }),
  updatePageHandler
);

pagesRouter.delete(
  '/:id',
  validateRequest({ params: PageIdParamSchema }),
  deletePageHandler
);

pagesRouter.post(
  '/:id/restore',
  validateRequest({ params: PageIdParamSchema }),
  restorePageHandler
);
