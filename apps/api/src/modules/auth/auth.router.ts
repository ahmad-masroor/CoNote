import { Router } from 'express';
import {
  createAuthRateLimiter,
  createStrictAuthRateLimiter
} from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  listSessionsHandler,
  loginHandler,
  logoutAllHandler,
  logoutHandler,
  meHandler,
  refreshHandler,
  registerHandler,
  revokeSessionHandler
} from './auth.controller.js';
import {
  LoginRequestSchema,
  LogoutRequestSchema,
  RefreshTokenRequestSchema,
  RegisterRequestSchema,
  SessionIdParamSchema
} from './auth.schema.js';

export interface AuthRouterRateLimitOptions {
  strictWindowMs?: number;
  strictMax?: number;
  generalWindowMs?: number;
  generalMax?: number;
}

export function createAuthRouter(options?: AuthRouterRateLimitOptions): Router {
  const router = Router();

  const registerLimiter = createStrictAuthRateLimiter({
    windowMs: options?.strictWindowMs,
    max: options?.strictMax
  });
  const loginLimiter = createStrictAuthRateLimiter({
    windowMs: options?.strictWindowMs,
    max: options?.strictMax
  });
  const generalAuthLimiter = createAuthRateLimiter({
    windowMs: options?.generalWindowMs,
    max: options?.generalMax
  });

  router.post(
    '/register',
    registerLimiter,
    validateRequest({ body: RegisterRequestSchema }),
    registerHandler
  );
  router.post(
    '/login',
    loginLimiter,
    validateRequest({ body: LoginRequestSchema }),
    loginHandler
  );
  router.post(
    '/refresh',
    generalAuthLimiter,
    validateRequest({ body: RefreshTokenRequestSchema }),
    refreshHandler
  );
  router.post(
    '/logout',
    generalAuthLimiter,
    validateRequest({ body: LogoutRequestSchema }),
    logoutHandler
  );
  router.post('/logout-all', generalAuthLimiter, requireAuth, logoutAllHandler);
  router.get('/sessions', generalAuthLimiter, requireAuth, listSessionsHandler);
  router.delete(
    '/sessions/:sessionId',
    generalAuthLimiter,
    requireAuth,
    validateRequest({ params: SessionIdParamSchema }),
    revokeSessionHandler
  );
  router.get('/me', generalAuthLimiter, requireAuth, meHandler);

  return router;
}

export const authRouter = createAuthRouter();
