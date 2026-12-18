import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createPageVersionHandler,
  getPageVersionByIdHandler,
  listPageVersionsHandler,
  renamePageVersionHandler,
  restorePageVersionHandler
} from './versions.controller.js';
import {
  CreateVersionRequestSchema,
  ListVersionsQuerySchema,
  RestorePageVersionParamsSchema,
  UpdateVersionRequestSchema,
  VersionIdParamSchema,
  VersionsPageParamSchema
} from './versions.schema.js';

export function createPageVersionsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:id/versions',
    requireAuth,
    limiter,
    validateRequest({ params: VersionsPageParamSchema, query: ListVersionsQuerySchema }),
    listPageVersionsHandler
  );

  router.post(
    '/:id/versions',
    requireAuth,
    limiter,
    validateRequest({ params: VersionsPageParamSchema, body: CreateVersionRequestSchema }),
    createPageVersionHandler
  );

  router.post(
    '/:id/versions/:vId/restore',
    requireAuth,
    limiter,
    validateRequest({ params: RestorePageVersionParamsSchema }),
    restorePageVersionHandler
  );

  return router;
}

export function createVersionsRouter(): Router {
  const router = Router();
  router.use(requireAuth, createApiRateLimiter());

  router.get(
    '/:id',
    validateRequest({ params: VersionIdParamSchema }),
    getPageVersionByIdHandler
  );

  router.patch(
    '/:id',
    validateRequest({ params: VersionIdParamSchema, body: UpdateVersionRequestSchema }),
    renamePageVersionHandler
  );

  return router;
}

export const pageVersionsRouter = createPageVersionsRouter();
export const versionsRouter = createVersionsRouter();
