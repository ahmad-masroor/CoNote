import { Router } from 'express';
import { createApiRateLimiter, createShareLinkRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createShareLinkHandler,
  duplicateSharedPageHandler,
  getPageAccessHandler,
  getSharedPageByTokenHandler,
  listPageShareLinksHandler,
  revokeShareLinkHandler
} from './sharing.controller.js';
import {
  CreateShareLinkRequestSchema,
  DuplicateSharedPageRequestSchema,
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

  router.get(
    '/:id/access',
    requireAuth,
    limiter,
    validateRequest({ params: SharePageParamSchema }),
    getPageAccessHandler
  );

  return router;
}

export interface ShareLinksRouterRateLimitOptions {
  tokenWindowMs?: number;
  tokenMax?: number;
}

export function createShareLinksRouter(options?: ShareLinksRouterRateLimitOptions): Router {
  const router = Router();
  const limiter = createApiRateLimiter();
  const tokenLimiter = createShareLinkRateLimiter({
    windowMs: options?.tokenWindowMs,
    max: options?.tokenMax
  });

  router.get(
    '/:token',
    tokenLimiter,
    validateRequest({ params: ShareTokenParamSchema }),
    getSharedPageByTokenHandler
  );

  router.post(
    '/:token/duplicate',
    requireAuth,
    tokenLimiter,
    validateRequest({ params: ShareTokenParamSchema, body: DuplicateSharedPageRequestSchema }),
    duplicateSharedPageHandler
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
