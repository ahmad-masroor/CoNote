import type { NextFunction, Request, Response } from 'express';
import { config, parseAllowedOrigins } from '../config/index.js';
import { AppError } from './errorHandler.js';

function extractNormalizedOrigin(rawHeader: string | undefined): string | null {
  if (!rawHeader) {
    return null;
  }

  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed === 'null') {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Verifies Origin (or fallback Referer origin) against the configured CORS
 * CLIENT_ORIGIN allowlist for cookie-authenticated auth endpoints.
 */
export function requireTrustedOrigin(req: Request, _res: Response, next: NextFunction): void {
  const allowedOrigins = new Set(parseAllowedOrigins(config.CLIENT_ORIGIN));
  const originHeader = req.get('origin');

  if (originHeader !== undefined) {
    const origin = extractNormalizedOrigin(originHeader);
    if (!origin || !allowedOrigins.has(origin)) {
      next(new AppError('Cross-site request blocked: untrusted Origin', 403, 'CSRF_ORIGIN_MISMATCH'));
      return;
    }
    next();
    return;
  }

  const refererHeader = req.get('referer');
  if (refererHeader !== undefined) {
    const refererOrigin = extractNormalizedOrigin(refererHeader);
    if (!refererOrigin || !allowedOrigins.has(refererOrigin)) {
      next(
        new AppError('Cross-site request blocked: untrusted Referer', 403, 'CSRF_ORIGIN_MISMATCH')
      );
      return;
    }
    next();
    return;
  }

  next(
    new AppError(
      'Cross-site request blocked: Origin or Referer header is required',
      403,
      'CSRF_ORIGIN_MISMATCH'
    )
  );
}
