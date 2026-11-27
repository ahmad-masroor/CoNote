import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './index.js';

describe('Environment configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('allows tests and deployments to override the database URI and timeout', async () => {
    vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1:27019/conote_test');
    vi.stubEnv('MONGO_CONNECT_TIMEOUT_MS', '2500');
    vi.resetModules();

    const { config } = await import('./index.js');

    expect(config.MONGO_URI).toBe('mongodb://127.0.0.1:27019/conote_test');
    expect(config.MONGO_CONNECT_TIMEOUT_MS).toBe(2500);
  });

  it('requires explicit high-entropy secrets in production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production'
      })
    ).toThrow('Invalid application configuration');

    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: 'a_very_secure_production_jwt_secret_value_1234',
      REFRESH_TOKEN_SECRET: 'a_separate_production_refresh_secret_value_5678'
    });

    expect(prodConfig.BCRYPT_ROUNDS).toBe(12);
    expect(prodConfig.REFRESH_TOKEN_EXPIRES_IN).toBe('7d');
  });

  it('enforces bcrypt cost factor >= 12 outside test mode', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        BCRYPT_ROUNDS: '8'
      })
    ).toThrow('Invalid application configuration');

    const testConfig = loadConfig({
      NODE_ENV: 'test',
      BCRYPT_ROUNDS: '4'
    });

    expect(testConfig.BCRYPT_ROUNDS).toBe(4);
  });
});
