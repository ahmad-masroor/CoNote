type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levels: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

const currentLevel: LogLevel = (process.env.LOG_LEVEL as LogLevel) || 'info';

function formatMessage(level: LogLevel, message: string, meta?: unknown) {
  const timestamp = new Date().toISOString();
  const payload = meta ? ` ${JSON.stringify(meta)}` : '';
  return `[${timestamp}] [${level.toUpperCase()}] ${message}${payload}`;
}

export const logger = {
  debug: (message: string, meta?: unknown) => {
    if (levels[currentLevel] <= levels.debug) {
      console.debug(formatMessage('debug', message, meta));
    }
  },
  info: (message: string, meta?: unknown) => {
    if (levels[currentLevel] <= levels.info) {
      console.info(formatMessage('info', message, meta));
    }
  },
  warn: (message: string, meta?: unknown) => {
    if (levels[currentLevel] <= levels.warn) {
      console.warn(formatMessage('warn', message, meta));
    }
  },
  error: (message: string, meta?: unknown) => {
    if (levels[currentLevel] <= levels.error) {
      console.error(formatMessage('error', message, meta));
    }
  }
};
