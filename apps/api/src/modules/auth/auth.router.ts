import { Router } from 'express';
import { createAuthRateLimiter } from '../../middleware/rateLimit.js';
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

export const authRouter = Router();

const authLimiter = createAuthRateLimiter();

authRouter.post(
  '/register',
  authLimiter,
  validateRequest({ body: RegisterRequestSchema }),
  registerHandler
);
authRouter.post(
  '/login',
  authLimiter,
  validateRequest({ body: LoginRequestSchema }),
  loginHandler
);
authRouter.post(
  '/refresh',
  authLimiter,
  validateRequest({ body: RefreshTokenRequestSchema }),
  refreshHandler
);
authRouter.post('/logout', validateRequest({ body: LogoutRequestSchema }), logoutHandler);
authRouter.post('/logout-all', requireAuth, logoutAllHandler);
authRouter.get('/sessions', requireAuth, listSessionsHandler);
authRouter.delete(
  '/sessions/:sessionId',
  requireAuth,
  validateRequest({ params: SessionIdParamSchema }),
  revokeSessionHandler
);
authRouter.get('/me', requireAuth, meHandler);
