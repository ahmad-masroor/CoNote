import { Router } from 'express';
import { requireTrustedOrigin } from '../../middleware/csrfOrigin.js';
import {
  createAuthRateLimiter,
  createStrictAuthRateLimiter
} from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  authOptionsHandler,
  googleCallbackHandler,
  googleStartHandler,
  listSessionsHandler,
  loginHandler,
  logoutAllHandler,
  logoutHandler,
  meHandler,
  refreshHandler,
  registerCodeHandler,
  registerHandler,
  resetCodeHandler,
  resetPasswordHandler,
  revokeSessionHandler
} from './auth.controller.js';
import {
  EmailCodeRequestSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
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
  const emailCodeLimiter = createStrictAuthRateLimiter({
    windowMs: options?.strictWindowMs,
    max: options?.strictMax,
    message: 'Too many code requests, please try again later'
  });
  const resetLimiter = createStrictAuthRateLimiter({
    windowMs: options?.strictWindowMs,
    max: options?.strictMax,
    message: 'Too many password reset attempts, please try again later'
  });
  const generalAuthLimiter = createAuthRateLimiter({
    windowMs: options?.generalWindowMs,
    max: options?.generalMax
  });

  router.get('/options', authOptionsHandler);
  router.get('/google', generalAuthLimiter, googleStartHandler);
  router.get('/google/callback', generalAuthLimiter, googleCallbackHandler);
  router.post(
    '/register/code',
    emailCodeLimiter,
    validateRequest({ body: EmailCodeRequestSchema }),
    registerCodeHandler
  );
  router.post(
    '/password/code',
    emailCodeLimiter,
    validateRequest({ body: EmailCodeRequestSchema }),
    resetCodeHandler
  );
  router.post(
    '/password/reset',
    resetLimiter,
    validateRequest({ body: ResetPasswordRequestSchema }),
    resetPasswordHandler
  );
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
    requireTrustedOrigin,
    refreshHandler
  );
  router.post(
    '/logout',
    generalAuthLimiter,
    requireTrustedOrigin,
    logoutHandler
  );
  router.post('/logout-all', generalAuthLimiter, requireTrustedOrigin, requireAuth, logoutAllHandler);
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
