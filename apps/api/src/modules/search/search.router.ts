import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { searchWorkspaceHandler } from './search.controller.js';
import { WorkspaceSearchParamSchema, WorkspaceSearchRequestSchema } from './search.schema.js';

export function createWorkspaceSearchRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:id/search',
    requireAuth,
    limiter,
    validateRequest({
      params: WorkspaceSearchParamSchema,
      query: WorkspaceSearchRequestSchema
    }),
    searchWorkspaceHandler
  );

  return router;
}

export const workspaceSearchRouter = createWorkspaceSearchRouter();
