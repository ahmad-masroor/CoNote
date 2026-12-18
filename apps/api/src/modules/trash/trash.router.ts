import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  emptyTrashHandler,
  listTrashHandler,
  permanentlyDeletePageHandler
} from './trash.controller.js';
import {
  ListTrashQuerySchema,
  TrashPageParamSchema,
  WorkspaceTrashParamSchema
} from './trash.schema.js';

export function createWorkspaceTrashRouter(): Router {
  const router = Router({ mergeParams: true });
  const limiter = createApiRateLimiter();

  router.get(
    '/:wId/trash',
    requireAuth,
    limiter,
    validateRequest({ params: WorkspaceTrashParamSchema, query: ListTrashQuerySchema }),
    listTrashHandler
  );

  router.delete(
    '/:wId/trash',
    requireAuth,
    limiter,
    validateRequest({ params: WorkspaceTrashParamSchema }),
    emptyTrashHandler
  );

  return router;
}

export function createPageTrashRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.delete(
    '/:id/permanent',
    requireAuth,
    limiter,
    validateRequest({ params: TrashPageParamSchema }),
    permanentlyDeletePageHandler
  );

  return router;
}

export const workspaceTrashRouter = createWorkspaceTrashRouter();
export const pageTrashRouter = createPageTrashRouter();
