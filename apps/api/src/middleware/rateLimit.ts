import type { Request } from 'express';
import rateLimit, { ipKeyGenerator, type RateLimitRequestHandler } from 'express-rate-limit';
import { config } from '../config/index.js';

interface RateLimiterOptions {
  windowMs?: number;
  max?: number;
  message?: string;
}

function createRateLimiter(
  defaults: { windowMs: number; max: number; message: string },
  options?: RateLimiterOptions & {
    keyGenerator?: (req: Request) => string;
  }
): RateLimitRequestHandler {
  const errorMessage = options?.message ?? defaults.message;

  return rateLimit({
    windowMs: options?.windowMs ?? defaults.windowMs,
    limit: options?.max ?? defaults.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(options?.keyGenerator ? { keyGenerator: options.keyGenerator } : {}),
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: errorMessage,
          timestamp: new Date().toISOString(),
          path: req.originalUrl
        }
      });
    }
  });
}

export function createAuthRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      max: config.RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many authentication requests, please try again later'
    },
    options
  );
}

export function createStrictAuthRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.AUTH_RATE_LIMIT_WINDOW_MS,
      max: config.AUTH_RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many login or registration attempts, please try again later'
    },
    options
  );
}

export function createInviteRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.INVITE_RATE_LIMIT_WINDOW_MS,
      max: config.INVITE_RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many workspace invite requests, please try again later'
    },
    {
      ...options,
      keyGenerator: (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? '127.0.0.1')
    }
  );
}

export function createShareLinkRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.SHARE_LINK_RATE_LIMIT_WINDOW_MS,
      max: config.SHARE_LINK_RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many share link requests, please try again later'
    },
    {
      ...options,
      keyGenerator: (req: Request) => ipKeyGenerator(req.ip ?? '127.0.0.1')
    }
  );
}

export function createApiRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      max: config.RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many requests, please try again later'
    },
    options
  );
}

export function createImportRateLimiter(options?: RateLimiterOptions): RateLimitRequestHandler {
  return createRateLimiter(
    {
      windowMs: config.IMPORT_RATE_LIMIT_WINDOW_MS,
      max: config.IMPORT_RATE_LIMIT_MAX_REQUESTS,
      message: 'Too many import requests, please try again later'
    },
    {
      ...options,
      keyGenerator: (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? '127.0.0.1')
    }
  );
}
