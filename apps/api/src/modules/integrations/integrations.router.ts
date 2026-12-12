import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { importChatHandler } from './integrations.controller.js';
import { ChatImportBodySchema } from './integrations.schema.js';

export function createIntegrationsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.post(
    '/chats/import',
    requireAuth,
    limiter,
    validateRequest({ body: ChatImportBodySchema }),
    importChatHandler
  );

  return router;
}

export const integrationsRouter = createIntegrationsRouter();
