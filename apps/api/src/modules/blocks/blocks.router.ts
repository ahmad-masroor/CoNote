import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  applyPageBlockBatchHandler,
  createBlockHandler,
  deleteBlockHandler,
  getPageBlockEditingCapabilitiesHandler,
  listPageBlocksHandler,
  moveBlockHandler,
  updateBlockHandler
} from './blocks.controller.js';
import {
  BlockIdParamSchema,
  CreateBlockBodySchema,
  DeleteBlockBodySchema,
  DeleteBlockQuerySchema,
  MoveBlockBodySchema,
  PageBlockBatchBodySchema,
  PageBlocksParamSchema,
  UpdateBlockBodySchema
} from './blocks.schema.js';

export interface BlocksRouterRateLimitOptions {
  windowMs?: number;
  max?: number;
}

export function createPageBlocksRouter(options?: BlocksRouterRateLimitOptions): Router {
  const router = Router();
  const limiter = createApiRateLimiter(options);

  // Per-route requireAuth prevents double execution when mounted alongside pagesRouter on /pages.
  router.get(
    '/:id/blocks',
    requireAuth,
    limiter,
    validateRequest({ params: PageBlocksParamSchema }),
    listPageBlocksHandler
  );

  router.post(
    '/:id/blocks',
    requireAuth,
    limiter,
    validateRequest({ params: PageBlocksParamSchema, body: CreateBlockBodySchema }),
    createBlockHandler
  );

  router.get(
    '/:id/blocks/capabilities',
    requireAuth,
    limiter,
    validateRequest({ params: PageBlocksParamSchema }),
    getPageBlockEditingCapabilitiesHandler
  );

  router.post(
    '/:id/blocks/batch',
    requireAuth,
    limiter,
    validateRequest({ params: PageBlocksParamSchema, body: PageBlockBatchBodySchema }),
    applyPageBlockBatchHandler
  );

  return router;
}

export function createBlocksRouter(options?: BlocksRouterRateLimitOptions): Router {
  const router = Router();
  const limiter = createApiRateLimiter(options);

  router.use(requireAuth);
  router.use(limiter);

  router.patch(
    '/:id',
    validateRequest({ params: BlockIdParamSchema, body: UpdateBlockBodySchema }),
    updateBlockHandler
  );

  router.post(
    '/:id/move',
    validateRequest({ params: BlockIdParamSchema, body: MoveBlockBodySchema }),
    moveBlockHandler
  );

  router.delete(
    '/:id',
    validateRequest({
      params: BlockIdParamSchema,
      body: DeleteBlockBodySchema,
      query: DeleteBlockQuerySchema
    }),
    deleteBlockHandler
  );

  return router;
}

export const pageBlocksRouter = createPageBlocksRouter();
export const blocksRouter = createBlocksRouter();
