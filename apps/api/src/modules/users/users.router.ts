import { Router } from 'express';
import { createUserSearchRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { getMeHandler, searchUsersHandler, updateMeHandler } from './users.controller.js';
import { UpdateProfileRequestSchema, UserSearchQuerySchema } from './users.schema.js';

export interface UsersRouterRateLimitOptions {
  searchWindowMs?: number;
  searchMax?: number;
}

export function createUsersRouter(options?: UsersRouterRateLimitOptions): Router {
  const router = Router();
  const searchLimiter = createUserSearchRateLimiter({
    windowMs: options?.searchWindowMs,
    max: options?.searchMax
  });

  router.use(requireAuth);

  router.get('/me', getMeHandler);
  router.patch('/me', validateRequest({ body: UpdateProfileRequestSchema }), updateMeHandler);
  router.get(
    '/search',
    searchLimiter,
    validateRequest({ query: UserSearchQuerySchema }),
    searchUsersHandler
  );

  return router;
}

export const usersRouter = createUsersRouter();
