import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { issueYjsTicketHandler } from './yjs.controller.js';
import { YjsPageParamSchema } from './yjs.schema.js';

export function createPageYjsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.post(
    '/:id/yjs-ticket',
    requireAuth,
    limiter,
    validateRequest({ params: YjsPageParamSchema }),
    issueYjsTicketHandler
  );

  return router;
}

export const pageYjsRouter = createPageYjsRouter();
