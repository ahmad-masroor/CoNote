import dotenv from 'dotenv';
import { z } from 'zod';

// Load .env if present
dotenv.config();

const ConfigSchema = z.object({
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
  JWT_SECRET: z.string().default('development_jwt_secret_change_in_production_min32chars'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(15 * 60 * 1000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(100),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info')
});

export type Config = z.infer<typeof ConfigSchema>;

const parsedConfig = ConfigSchema.safeParse(process.env);

if (!parsedConfig.success) {
  console.error('Invalid environment configuration:', parsedConfig.error.format());
  throw new Error('Invalid application configuration');
}

export const config = parsedConfig.data;
