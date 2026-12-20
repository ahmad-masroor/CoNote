import { getPageLastEdit } from '../activity/activity.service.js';
import { FileParamsSchema } from '@conote/contracts';
import { upload, download } from './attachments.controller.js';
import { Router, raw } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { requireWorkspaceMember, requireWorkspaceRole } from '../permissions/permissions.middleware.js';
import {
  createPageHandler,
  deletePageHandler,
  duplicatePageHandler,
  getBacklinksHandler,
  getPageHandler,
  getWorkspacePageTreeHandler,
  listWorkspacePagesHandler,
  restorePageHandler,
  reorderPageHandler,
  updatePageHandler
} from './pages.controller.js';
import {
  CreatePageBodySchema,
  DuplicatePageRequestSchema,
  GetPageQuerySchema,
  ListPagesQuerySchema,
  PageIdParamSchema,
  ReorderPageBodySchema,
  UpdatePageBodySchema,
  WorkspacePagesParamSchema
} from './pages.schema.js';

export const workspacePagesRouter = Router({ mergeParams: true });

const workspacePagesLimiter = createApiRateLimiter();

// Apply requireAuth per route rather than router-wide so mounting at /workspaces
// alongside workspacesRouter does not execute requireAuth twice on workspace requests.
workspacePagesRouter.get(
  '/:wId/pages',
  requireAuth,
  workspacePagesLimiter,
  validateRequest({ params: WorkspacePagesParamSchema, query: ListPagesQuerySchema }),
  requireWorkspaceMember('wId'),
  listWorkspacePagesHandler
);

workspacePagesRouter.get(
  '/:wId/page-tree',
  requireAuth,
  workspacePagesLimiter,
  validateRequest({ params: WorkspacePagesParamSchema }),
  requireWorkspaceMember('wId'),
  getWorkspacePageTreeHandler
);

workspacePagesRouter.post(
  '/:wId/pages',
  requireAuth,
  workspacePagesLimiter,
  validateRequest({ params: WorkspacePagesParamSchema, body: CreatePageBodySchema }),
  requireWorkspaceRole(WORKSPACE_PERMISSIONS.EDIT_CONTENT, 'wId'),
  createPageHandler
);

export const pagesRouter = Router();

pagesRouter.use(requireAuth, createApiRateLimiter());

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

pagesRouter.post(
  '/:id/reorder',
  validateRequest({ params: PageIdParamSchema, body: ReorderPageBodySchema }),
  reorderPageHandler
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

pagesRouter.post(
  '/:id/duplicate',
  validateRequest({ params: PageIdParamSchema, body: DuplicatePageRequestSchema }),
  duplicatePageHandler
);

pagesRouter.post('/:id/files', validateRequest({params:PageIdParamSchema}),
  raw({type:'application/octet-stream',limit:'5mb',inflate:false}),upload);
pagesRouter.get('/:id/files/:fileId',validateRequest({params:FileParamsSchema}),download);

pagesRouter.get('/:id/last-edit', validateRequest({ params: PageIdParamSchema }), async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await getPageLastEdit(req.params.id, req.user!.id) });
  } catch (error) {
    next(error);
  }
});
pagesRouter.get('/:id/backlinks',validateRequest({params:PageIdParamSchema}),getBacklinksHandler);
