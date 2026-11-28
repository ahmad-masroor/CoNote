import type { NextFunction, Request, Response } from 'express';
import type { LoginRequest, RegisterRequest } from '@conote/contracts';
import { config } from '../../config/index.js';
import { parseDurationToMs, verifyAccessToken } from '../../lib/crypto.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getUserProfileById } from '../users/users.service.js';
import {
  listUserSessions,
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshAuthSession,
  registerUser,
  revokeUserSession,
  type SessionRequestContext
} from './auth.service.js';

export const REFRESH_TOKEN_COOKIE_NAME = 'conote_refresh_token';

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
