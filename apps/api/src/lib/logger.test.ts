import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, resolveLogLevel } from './logger.js';

describe('Logger configuration and behavior', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('consumes validated LOG_LEVEL from config', async () => {
    vi.stubEnv('LOG_LEVEL', 'debug');
    vi.resetModules();

    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const { logger } = await import('./logger.js');

    expect(logger.level).toBe('debug');
    logger.debug('debug message');
    expect(debugSpy).toHaveBeenCalledTimes(1);
  });

  it('filters log output accurately for valid LOG_LEVEL values', () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const warnLogger = createLogger('warn');
    warnLogger.debug('hidden debug');
    warnLogger.info('hidden info');
    warnLogger.warn('visible warn');
    warnLogger.error('visible error');

    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back safely to info on invalid LOG_LEVEL values instead of silencing logs', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(resolveLogLevel('VERBOSE')).toBe('info');
    expect(resolveLogLevel('')).toBe('info');
    expect(resolveLogLevel(undefined)).toBe('info');

    const fallbackLogger = createLogger('invalid_level');
    expect(fallbackLogger.level).toBe('info');

    fallbackLogger.info('info still logs');
    fallbackLogger.error('error still logs');

    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('redacts sensitive metadata fields and rejects invalid LOG_LEVEL in config', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const customLogger = createLogger('info');
    customLogger.info('auth event', {
      userId: '123',
      password: 'plain-password',
      accessToken: 'jwt-value',
      refreshToken: 'refresh-value'
    });

    const logged = String(infoSpy.mock.calls[0]?.[0]);
    expect(logged).toContain('userId');
    expect(logged).toContain('[REDACTED]');
    expect(logged).not.toContain('plain-password');
    expect(logged).not.toContain('jwt-value');
    expect(logged).not.toContain('refresh-value');

    const { loadConfig } = await import('../config/index.js');
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'verbose'
      })
    ).toThrow(/LOG_LEVEL/);
    expect(errorSpy).toHaveBeenCalled();
  });
});
