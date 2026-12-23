import type { NextFunction, Request, Response } from 'express';
import type { EmailCodeRequest, LoginRequest, RegisterRequest, ResetPasswordRequest } from '@conote/contracts';
import { config, parseAllowedOrigins } from '../../config/index.js';
import { parseDurationToMs, verifyAccessToken } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getUserProfileById } from '../users/users.service.js';
import {
  getAuthOptions,
  listUserSessions,
  loginUser,
  loginWithGoogle,
  logoutAllSessions,
  logoutSession,
  refreshAuthSession,
  registerUser,
  requestPasswordResetCode,
  requestRegistrationCode,
  resetPassword,
  revokeUserSession,
  type SessionRequestContext
} from './auth.service.js';
import { completeGoogleSignIn, createGoogleSignIn, GOOGLE_FLOW_TTL_MS } from './google.service.js';

export const REFRESH_TOKEN_COOKIE_NAME = 'conote_refresh_token';
export const GOOGLE_FLOW_COOKIE_NAME = 'conote_google_flow';

function getRefreshCookieBaseOptions() {
  return {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: config.COOKIE_SAMESITE,
    path: '/api/v1/auth'
  };
}

function getRefreshCookieOptions() {
  return {
    ...getRefreshCookieBaseOptions(),
    maxAge: parseDurationToMs(config.REFRESH_TOKEN_EXPIRES_IN)
  };
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, getRefreshCookieBaseOptions());
}

function extractRefreshToken(req: Request): string | undefined {
  const cookieToken = req.cookies?.[REFRESH_TOKEN_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }

  return undefined;
}

function extractSessionContext(req: Request): SessionRequestContext {
  const userAgent = req.get('user-agent');
  return {
    userAgent: userAgent ? userAgent.slice(0, 512) : null,
    ipAddress: req.ip ? req.ip.slice(0, 128) : null
  };
}

function extractOptionalBearerSession(req: Request): { userId?: string; sessionId?: string } {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {};
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return {};
  }
  try {
    const claims = verifyAccessToken(token);
    return {
      userId: claims.userId,
      sessionId: claims.sessionId
    };
  } catch {
    return {};
  }
}

export function authOptionsHandler(_req: Request, res: Response): void {
  res.status(200).json({ success: true, data: getAuthOptions() });
}

export async function registerCodeHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await requestRegistrationCode((req.body as EmailCodeRequest).email);
    res.status(202).json({ success: true, data: { sent: true } });
  } catch (error) {
    next(error);
  }
}

export async function resetCodeHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await requestPasswordResetCode((req.body as EmailCodeRequest).email);
    res.status(202).json({ success: true, data: { sent: true } });
  } catch (error) {
    next(error);
  }
}

export async function resetPasswordHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { refreshToken, ...authData } = await resetPassword(
      req.body as ResetPasswordRequest,
      extractSessionContext(req)
    );
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
    res.status(200).json({ success: true, data: authData });
  } catch (error) {
    next(error);
  }
}

/** Lax, not COOKIE_SAMESITE: Google's redirect back is a cross-site navigation that must carry it. */
function getGoogleFlowCookieOptions() {
  return {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/api/v1/auth/google'
  };
}

/** The origin comes only from CLIENT_ORIGIN and returnTo stays in the hash, so this cannot redirect elsewhere. */
function clientUrl(returnTo: string, authError?: string): string {
  const query = authError ? `?authError=${encodeURIComponent(authError)}` : '';
  return `${parseAllowedOrigins(config.CLIENT_ORIGIN)[0]}/${query}#${returnTo}`;
}

export function googleStartHandler(req: Request, res: Response, next: NextFunction): void {
  try {
    const { url, flowToken } = createGoogleSignIn(req.query.returnTo);
    res.cookie(GOOGLE_FLOW_COOKIE_NAME, flowToken, {
      ...getGoogleFlowCookieOptions(),
      maxAge: GOOGLE_FLOW_TTL_MS
    });
    res.redirect(302, url);
  } catch (error) {
    next(error);
  }
}

/** The browser is navigating here, so every outcome goes back to the web app instead of returning JSON. */
export async function googleCallbackHandler(req: Request, res: Response): Promise<void> {
  res.clearCookie(GOOGLE_FLOW_COOKIE_NAME, getGoogleFlowCookieOptions());
  try {
    const { profile, returnTo } = await completeGoogleSignIn(
      req.query,
      req.cookies?.[GOOGLE_FLOW_COOKIE_NAME]
    );
    const { refreshToken } = await loginWithGoogle(profile, extractSessionContext(req));
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
    res.redirect(302, clientUrl(returnTo));
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'GOOGLE_SIGN_IN_FAILED';
    if (code !== 'GOOGLE_CANCELLED') {
      logger.warn('Google sign-in failed', {
        code,
        reason: error instanceof Error ? error.message : 'unknown'
      });
    }
    res.redirect(302, clientUrl('/', code));
  }
}

export async function registerHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { refreshToken, ...authData } = await registerUser(
      req.body as RegisterRequest,
      extractSessionContext(req)
    );
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());

    res.status(201).json({
      success: true,
      data: authData
    });
  } catch (error) {
    next(error);
  }
}

export async function loginHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { refreshToken, ...authData } = await loginUser(
      req.body as LoginRequest,
      extractSessionContext(req)
    );
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());

    res.status(200).json({
      success: true,
      data: authData
    });
  } catch (error) {
    next(error);
  }
}

export async function refreshHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawRefreshToken = extractRefreshToken(req);
    if (!rawRefreshToken) {
      throw new AppError('Refresh token is required', 401, 'REFRESH_TOKEN_REQUIRED');
    }

    const { refreshToken, ...authData } = await refreshAuthSession(
      rawRefreshToken,
      extractSessionContext(req)
    );
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, getRefreshCookieOptions());

    res.status(200).json({
      success: true,
      data: authData
    });
  } catch (error) {
    next(error);
  }
}

export async function logoutHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawRefreshToken = extractRefreshToken(req);
    if (!rawRefreshToken) {
      throw new AppError('Refresh token is required', 401, 'REFRESH_TOKEN_REQUIRED');
    }

    const bearerSession = extractOptionalBearerSession(req);
    const result = await logoutSession({
      rawRefreshToken,
      userId: bearerSession.userId,
      sessionId: bearerSession.sessionId
    });

    clearRefreshCookie(res);

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function logoutAllHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const result = await logoutAllSessions(req.user.id);
    clearRefreshCookie(res);

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function listSessionsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const sessions = await listUserSessions(req.user.id, req.user.sessionId);
    res.status(200).json({
      success: true,
      data: sessions
    });
  } catch (error) {
    next(error);
  }
}

export async function revokeSessionHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const result = await revokeUserSession(req.user.id, req.params.sessionId);
    if (req.user.sessionId === req.params.sessionId) {
      clearRefreshCookie(res);
    }

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function meHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const user = await getUserProfileById(req.user.id);
    res.status(200).json({
      success: true,
      data: { user }
    });
  } catch (error) {
    next(error);
  }
}
