import { config } from '../config/index.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levels: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

const SENSITIVE_KEY_PATTERN = /(password|secret|token|authorization|cookie|credential|jwt|apikey)/i;

export function resolveLogLevel(level: unknown): LogLevel {
  if (typeof level === 'string') {
    const normalized = level.trim().toLowerCase();
    if (
      normalized === 'debug' ||
      normalized === 'info' ||
      normalized === 'warn' ||
      normalized === 'error'
    ) {
      return normalized;
    }
  }
  return 'info';
}

function sanitizeMeta(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMeta(item, seen));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = sanitizeMeta(entry, seen);
    }
  }
  return sanitized;
}

function formatMessage(level: LogLevel, message: string, meta?: unknown): string {
  const timestamp = new Date().toISOString();
  if (meta === undefined) {
    return `[${timestamp}] [${level.toUpperCase()}] ${message}`;
  }

  let payload = '';
  try {
    payload = ` ${JSON.stringify(sanitizeMeta(meta))}`;
  } catch {
    payload = ' [Unserializable metadata]';
  }

  return `[${timestamp}] [${level.toUpperCase()}] ${message}${payload}`;
}

export function createLogger(configuredLevel: unknown = config.LOG_LEVEL) {
  const activeLevel = resolveLogLevel(configuredLevel);
  const threshold = levels[activeLevel];

  return {
    level: activeLevel,
    debug: (message: string, meta?: unknown) => {
      if (threshold <= levels.debug) {
        console.debug(formatMessage('debug', message, meta));
      }
    },
    info: (message: string, meta?: unknown) => {
      if (threshold <= levels.info) {
        console.info(formatMessage('info', message, meta));
      }
    },
    warn: (message: string, meta?: unknown) => {
      if (threshold <= levels.warn) {
        console.warn(formatMessage('warn', message, meta));
      }
    },
    error: (message: string, meta?: unknown) => {
      if (threshold <= levels.error) {
        console.error(formatMessage('error', message, meta));
      }
    }
  };
}

export const logger = createLogger(config.LOG_LEVEL);
