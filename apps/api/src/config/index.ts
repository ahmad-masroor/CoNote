import dotenv from 'dotenv';
import { z } from 'zod';

// Load .env if present
dotenv.config();

const DEFAULT_DEV_JWT_SECRET = 'development_jwt_secret_change_in_production_min32chars';
const DEFAULT_DEV_REFRESH_SECRET = 'development_refresh_secret_change_in_production_min32chars';

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(5000),
    CLIENT_ORIGIN: z.string().default('http://localhost:3000'),
    MONGO_URI: z
      .string()
      .trim()
      .min(1, 'MONGO_URI must not be empty')
      .refine(
        (uri) => uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://'),
        'MONGO_URI must be a MongoDB connection URI'
      )
      .default('mongodb://127.0.0.1:27017/conote_dev'),
    MONGO_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(10000),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').default(DEFAULT_DEV_JWT_SECRET),
    JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
    REFRESH_TOKEN_SECRET: z
      .string()
      .min(32, 'REFRESH_TOKEN_SECRET must be at least 32 characters')
      .default(DEFAULT_DEV_REFRESH_SECRET),
    REFRESH_TOKEN_EXPIRES_IN: z.string().trim().min(1).default('7d'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(100),
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info')
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'test' && data.BCRYPT_ROUNDS < 12) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BCRYPT_ROUNDS'],
        message: 'BCRYPT_ROUNDS must be at least 12 outside test environments'
      });
    }

    if (data.NODE_ENV === 'production') {
      if (data.JWT_SECRET === DEFAULT_DEV_JWT_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be explicitly configured in production'
        });
      }
      if (data.REFRESH_TOKEN_SECRET === DEFAULT_DEV_REFRESH_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REFRESH_TOKEN_SECRET'],
          message: 'REFRESH_TOKEN_SECRET must be explicitly configured in production'
        });
      }
      if (data.JWT_SECRET === data.REFRESH_TOKEN_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REFRESH_TOKEN_SECRET'],
          message: 'REFRESH_TOKEN_SECRET must differ from JWT_SECRET in production'
        });
      }
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse(env);

  if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.format());
    throw new Error('Invalid application configuration');
  }

  return parsed.data;
}

export const config = loadConfig(process.env);
