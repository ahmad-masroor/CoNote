import { afterEach, describe, expect, it, vi } from 'vitest';

describe('MongoDB environment configuration', () => {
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
});
