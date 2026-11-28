import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createBlockCommentHandler,
  deleteCommentHandler,
  listBlockCommentsHandler,
  updateCommentHandler
} from './comments.controller.js';
import {
  BlockCommentsParamSchema,
  CommentIdParamSchema,
  CreateCommentRequestSchema,
  UpdateCommentRequestSchema
} from './comments.schema.js';

export function createBlockCommentsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:id/comments',
    requireAuth,
    limiter,
    validateRequest({ params: BlockCommentsParamSchema }),
    listBlockCommentsHandler
  );

  router.post(
    '/:id/comments',
    requireAuth,
    limiter,
    validateRequest({ params: BlockCommentsParamSchema, body: CreateCommentRequestSchema }),
    createBlockCommentHandler
  );

  return router;
}

export function createCommentsRouter(): Router {
  const router = Router();
  router.use(requireAuth, createApiRateLimiter());

  router.patch(
    '/:id',
    validateRequest({ params: CommentIdParamSchema, body: UpdateCommentRequestSchema }),
    updateCommentHandler
  );

  router.delete(
    '/:id',
    validateRequest({ params: CommentIdParamSchema }),
    deleteCommentHandler
  );

  return router;
}

export const blockCommentsRouter = createBlockCommentsRouter();
export const commentsRouter = createCommentsRouter();
