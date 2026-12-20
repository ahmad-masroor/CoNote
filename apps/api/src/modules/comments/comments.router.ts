import { Router } from 'express';
import { createApiRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createBlockCommentHandler,
  deleteCommentHandler,
  getWorkspaceUnresolvedCommentCountsHandler,
  listBlockCommentsHandler,
  listPageCommentsHandler,
  updateCommentHandler
} from './comments.controller.js';
import {
  BlockCommentsParamSchema,
  CommentIdParamSchema,
  CreateCommentRequestSchema,
  ListPageCommentsQuerySchema,
  PageCommentsParamSchema,
  UpdateCommentRequestSchema,
  WorkspaceCommentsParamSchema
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

export function createPageCommentsRouter(): Router {
  const router = Router();
  const limiter = createApiRateLimiter();

  router.get(
    '/:id/comments',
    requireAuth,
    limiter,
    validateRequest({ params: PageCommentsParamSchema, query: ListPageCommentsQuerySchema }),
    listPageCommentsHandler
  );

  return router;
}

export function createWorkspaceCommentsRouter(): Router {
  const router = Router({ mergeParams: true });
  const limiter = createApiRateLimiter();

  router.get(
    '/:wId/comments/unresolved-counts',
    requireAuth,
    limiter,
    validateRequest({ params: WorkspaceCommentsParamSchema }),
    getWorkspaceUnresolvedCommentCountsHandler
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
export const pageCommentsRouter = createPageCommentsRouter();
export const workspaceCommentsRouter = createWorkspaceCommentsRouter();
export const commentsRouter = createCommentsRouter();
