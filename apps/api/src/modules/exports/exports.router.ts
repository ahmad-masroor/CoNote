import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { exportPageHandler } from './exports.controller.js';
import { ExportPageParamSchema, ExportPageQuerySchema } from './exports.schema.js';

export function createPageExportsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:id/export',
    requireAuth,
    limiter,
    validateRequest({ params: ExportPageParamSchema, query: ExportPageQuerySchema }),
    exportPageHandler
  );

  return router;
}

export const pageExportsRouter = createPageExportsRouter();
