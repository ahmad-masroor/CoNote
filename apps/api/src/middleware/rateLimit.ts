import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit';
import { config } from '../config/index.js';

export function createAuthRateLimiter(options?: {
  windowMs?: number;
  max?: number;
}): RateLimitRequestHandler {
  return rateLimit({
    windowMs: options?.windowMs ?? config.RATE_LIMIT_WINDOW_MS,
    limit: options?.max ?? config.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many authentication requests, please try again later',
          timestamp: new Date().toISOString(),
          path: req.originalUrl
        }
      });
    }
  });
}
