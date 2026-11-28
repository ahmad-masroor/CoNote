import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createShareLinkHandler,
  getSharedPageByTokenHandler,
  listPageShareLinksHandler,
  revokeShareLinkHandler
} from './sharing.controller.js';
import {
  CreateShareLinkRequestSchema,
  ShareLinkIdParamSchema,
  SharePageParamSchema,
  ShareTokenParamSchema
} from './sharing.schema.js';

export function createPageShareLinksRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.post(
    '/:id/share-links',
    requireAuth,
    limiter,
    validateRequest({ params: SharePageParamSchema, body: CreateShareLinkRequestSchema }),
    createShareLinkHandler
  );

  router.get(
    '/:id/share-links',
    requireAuth,
    limiter,
    validateRequest({ params: SharePageParamSchema }),
    listPageShareLinksHandler
  );

  return router;
}

export function createShareLinksRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:token',
    limiter,
    validateRequest({ params: ShareTokenParamSchema }),
    getSharedPageByTokenHandler
  );

  router.delete(
    '/:id',
    requireAuth,
    limiter,
    validateRequest({ params: ShareLinkIdParamSchema }),
    revokeShareLinkHandler
  );

  return router;
}

export const pageShareLinksRouter = createPageShareLinksRouter();
export const shareLinksRouter = createShareLinksRouter();
