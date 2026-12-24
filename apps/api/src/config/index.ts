import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_DOTENV_PATH = resolve(process.cwd(), '.env');
const ROOT_DOTENV_PATH = resolve(__dirname, '../../../../.env');

// Load .env outside test runs so test suites remain isolated from developer local files.
if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  if (existsSync(API_DOTENV_PATH)) {
    dotenv.config({ path: API_DOTENV_PATH });
  } else if (existsSync(ROOT_DOTENV_PATH)) {
    dotenv.config({ path: ROOT_DOTENV_PATH });
  } else {
    dotenv.config();
  }
}

const DURATION_REGEX = /^\d+(ms|s|m|h|d)$/i;

const KNOWN_INSECURE_SECRETS = new Set([
  'development_jwt_secret_change_in_production_min32chars',
  'development_refresh_secret_change_in_production_min32chars',
  'replace_with_a_secure_random_string_min_32_chars',
  'replace_with_a_separate_secure_random_string_min_32_chars',
  'replace_with_a_secure_random_jwt_secret_at_least_32_chars',
  'replace_with_a_different_random_refresh_secret_at_least_32_chars'
]);

const PLACEHOLDER_PREFIX_REGEX =
  /^(replace[-_]with|change[-_]me|example[-_]|your[-_]|placeholder|<replace)/i;

export function isPlaceholderOrWeakSecret(secret: string): boolean {
  const normalized = secret.trim();
  if (KNOWN_INSECURE_SECRETS.has(normalized.toLowerCase())) {
    return true;
  }
  if (PLACEHOLDER_PREFIX_REGEX.test(normalized)) {
    return true;
  }
  // Reject trivial single-character repeated strings (e.g. "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").
  if (new Set(normalized).size < 8) {
    return true;
  }
  return false;
}

function makeSecretSchema(variableName: string) {
  return z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? `${variableName} is required`
          : `${variableName} must be a string`
    })
    .trim()
    .min(32, `${variableName} must be at least 32 characters`)
    .refine(
      (value) => !isPlaceholderOrWeakSecret(value),
      `${variableName} must not use an example placeholder or low-entropy value`
    );
}

export function parseAllowedOrigins(clientOrigin: string): string[] {
  const entries = clientOrigin
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    throw new Error('CLIENT_ORIGIN must contain at least one valid origin');
  }

  return entries.map((entry) => {
    if (entry === '*') {
      throw new Error('CLIENT_ORIGIN must not contain wildcard "*" when credentials are enabled');
    }
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(`CLIENT_ORIGIN contains invalid URL "${entry}"`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`CLIENT_ORIGIN "${entry}" must use http: or https:`);
    }
    if (parsed.origin !== entry.replace(/\/+$/, '')) {
      throw new Error(`CLIENT_ORIGIN "${entry}" must be an exact origin without path or query`);
    }
    return parsed.origin;
  });
}

const BooleanFlagSchema = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

/** Hosting dashboards often store a cleared variable as an empty string; treat that as unset. */
const OptionalStringSchema = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    CLIENT_ORIGIN: z
      .string()
      .trim()
      .min(1)
      .default('http://localhost:3000')
      .superRefine((value, ctx) => {
        try {
          parseAllowedOrigins(value);
        } catch (error) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: error instanceof Error ? error.message : 'Invalid CLIENT_ORIGIN'
          });
        }
      }),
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
    JWT_SECRET: makeSecretSchema('JWT_SECRET'),
    JWT_EXPIRES_IN: z
      .string()
      .trim()
      .regex(DURATION_REGEX, 'JWT_EXPIRES_IN must be a valid duration (e.g. 15m, 1h, 7d)')
      .default('15m'),
    REFRESH_TOKEN_SECRET: makeSecretSchema('REFRESH_TOKEN_SECRET'),
    REFRESH_TOKEN_EXPIRES_IN: z
      .string()
      .trim()
      .regex(
        DURATION_REGEX,
        'REFRESH_TOKEN_EXPIRES_IN must be a valid duration (e.g. 7d, 30d)'
      )
      .default('7d'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    COOKIE_SECURE: BooleanFlagSchema.optional(),
    COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    COOKIE_ALLOW_SAMESITE_NONE: BooleanFlagSchema.default(false),
    TRUST_PROXY: z
      .string()
      .trim()
      .default('false')
      .transform((value, ctx): boolean | number | string => {
        const lower = value.toLowerCase();
        if (lower === 'false' || lower === '0' || value === '') {
          return false;
        }
        if (lower === 'true') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              'TRUST_PROXY cannot be "true" because trusting all proxies allows IP spoofing; use "false", a hop count (e.g. 1), or a trusted proxy preset/IP'
          });
          return z.NEVER;
        }
        if (/^\d+$/.test(value)) {
          return Number(value);
        }
        return value;
      }),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(100),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(10),
    INVITE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    INVITE_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(20),
    SHARE_LINK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    SHARE_LINK_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(60),
    IMPORT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    IMPORT_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(20),
    MAX_IMPORT_FILE_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(50 * 1024 * 1024)
      .default(5 * 1024 * 1024),
    API_PUBLIC_URL: OptionalStringSchema.transform((value, ctx) => {
      if (!value) return undefined;
      try {
        return parseAllowedOrigins(value)[0];
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'API_PUBLIC_URL must be an exact origin such as https://api.example.com'
        });
        return z.NEVER;
      }
    }),
    GOOGLE_CLIENT_ID: OptionalStringSchema,
    GOOGLE_CLIENT_SECRET: OptionalStringSchema,
    RESEND_API_KEY: OptionalStringSchema,
    EMAIL_FROM: OptionalStringSchema.refine(
      (value) => value === undefined || /^[^<>@\s]+@[^<>@\s]+$|^[^<>]+<[^<>@\s]+@[^<>@\s]+>$/.test(value),
      'EMAIL_FROM must look like login@example.com or Name <login@example.com>'
    ),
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

    if (data.JWT_SECRET === data.REFRESH_TOKEN_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REFRESH_TOKEN_SECRET'],
        message: 'REFRESH_TOKEN_SECRET must differ from JWT_SECRET'
      });
    }

    const effectiveCookieSecure = data.COOKIE_SECURE ?? data.NODE_ENV === 'production';

    if (data.COOKIE_SAMESITE === 'none') {
      if (!data.COOKIE_ALLOW_SAMESITE_NONE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SAMESITE'],
          message:
            'COOKIE_SAMESITE="none" is disabled unless COOKIE_ALLOW_SAMESITE_NONE=true is explicitly set'
        });
      }
      if (!effectiveCookieSecure) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SAMESITE="none" requires COOKIE_SECURE=true'
        });
      }
    }
  })
  .transform((data) => ({
    ...data,
    COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV === 'production',
    API_PUBLIC_URL:
      data.API_PUBLIC_URL ??
      (data.NODE_ENV === 'production' ? undefined : `http://localhost:${data.PORT}`)
  }));

export type Config = z.infer<typeof ConfigSchema>;

function normalizeInputEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const effectiveEnv: NodeJS.ProcessEnv = { ...env };
  const nodeEnv = effectiveEnv.NODE_ENV ?? 'development';

  // Generate ephemeral per-process test secrets only in test mode when not explicitly supplied.
  if (nodeEnv === 'test') {
    if (effectiveEnv.JWT_SECRET === undefined) {
      effectiveEnv.JWT_SECRET = randomBytes(32).toString('hex');
    }
    if (effectiveEnv.REFRESH_TOKEN_SECRET === undefined) {
      effectiveEnv.REFRESH_TOKEN_SECRET = randomBytes(32).toString('hex');
    }
  }

  return effectiveEnv;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse(normalizeInputEnv(env));

  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'config'}: ${issue.message}`)
      .join('; ');
    // Never log env values or secrets — only variable names and validation messages.
    console.error(`Invalid environment configuration: ${issueSummary}`);
    throw new Error(`Invalid application configuration (${issueSummary})`);
  }

  return parsed.data;
}

export const config = loadConfig(process.env);

export function isGoogleSignInEnabled(): boolean {
  return Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET && config.API_PUBLIC_URL);
}

export function isEmailEnabled(): boolean {
  return Boolean(config.RESEND_API_KEY && config.EMAIL_FROM);
}

/** Names the missing variables when a sign-in method is only partly configured, so it is off by mistake. */
export function describeIncompleteSignInConfig(
  source: Pick<
    Config,
    'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'API_PUBLIC_URL' | 'RESEND_API_KEY' | 'EMAIL_FROM'
  > = config
): string[] {
  const problems: string[] = [];
  const check = (feature: string, keys: (keyof typeof source)[], started: boolean) => {
    const missing = keys.filter((key) => !source[key]);
    if (started && missing.length > 0) {
      problems.push(`${feature} is off: ${missing.join(' and ')} not set`);
    }
  };
  check(
    'Google sign-in',
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'API_PUBLIC_URL'],
    Boolean(source.GOOGLE_CLIENT_ID || source.GOOGLE_CLIENT_SECRET)
  );
  check(
    'Email verification',
    ['RESEND_API_KEY', 'EMAIL_FROM'],
    Boolean(source.RESEND_API_KEY || source.EMAIL_FROM)
  );
  return problems;
}
