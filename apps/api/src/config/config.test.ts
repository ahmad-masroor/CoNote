import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeIncompleteSignInConfig, loadConfig } from './index.js';

const VALID_JWT_SECRET = 'jwt_prod_secret_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d';
const VALID_REFRESH_SECRET = 'refresh_prod_secret_1f2e3d4c5b6a79887766554433221100';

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

  it('rejects missing mandatory secrets in development and production without leaking values', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development'
      })
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production'
      })
    ).toThrow(/REFRESH_TOKEN_SECRET/);

    errorSpy.mockRestore();
  });

  it('rejects known example placeholder and low-entropy JWT and refresh secrets', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        JWT_SECRET: 'replace_with_a_secure_random_string_min_32_chars',
        REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET
      })
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: VALID_JWT_SECRET,
        REFRESH_TOKEN_SECRET: 'replace_with_a_different_random_refresh_secret_at_least_32_chars'
      })
    ).toThrow(/REFRESH_TOKEN_SECRET/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        JWT_SECRET: 'a'.repeat(40),
        REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET
      })
    ).toThrow(/JWT_SECRET/);

    const loggedText = errorSpy.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain(VALID_JWT_SECRET);
    expect(loggedText).not.toContain(VALID_REFRESH_SECRET);

    errorSpy.mockRestore();
  });

  it('enforces independent JWT_SECRET and REFRESH_TOKEN_SECRET values', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        JWT_SECRET: VALID_JWT_SECRET,
        REFRESH_TOKEN_SECRET: VALID_JWT_SECRET
      })
    ).toThrow(/REFRESH_TOKEN_SECRET must differ from JWT_SECRET/);

    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: VALID_JWT_SECRET,
      REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET
    });

    expect(prodConfig.BCRYPT_ROUNDS).toBe(12);
    expect(prodConfig.JWT_EXPIRES_IN).toBe('15m');
    expect(prodConfig.REFRESH_TOKEN_EXPIRES_IN).toBe('7d');

    errorSpy.mockRestore();
  });

  it('preserves test-environment compatibility while still validating explicit overrides', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const testConfig = loadConfig({
      NODE_ENV: 'test',
      BCRYPT_ROUNDS: '4'
    });

    expect(testConfig.BCRYPT_ROUNDS).toBe(4);
    expect(testConfig.JWT_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(testConfig.REFRESH_TOKEN_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(testConfig.JWT_SECRET).not.toBe(testConfig.REFRESH_TOKEN_SECRET);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        JWT_SECRET: 'replace_with_a_secure_random_string_min_32_chars'
      })
    ).toThrow(/JWT_SECRET/);

    errorSpy.mockRestore();
  });

  it('enforces bcrypt cost factor >= 12 outside test mode and validates token durations', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        JWT_SECRET: VALID_JWT_SECRET,
        REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET,
        BCRYPT_ROUNDS: '8'
      })
    ).toThrow(/BCRYPT_ROUNDS/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        JWT_SECRET: VALID_JWT_SECRET,
        REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET,
        JWT_EXPIRES_IN: 'forever'
      })
    ).toThrow(/JWT_EXPIRES_IN/);

    errorSpy.mockRestore();
  });

  it('validates TRUST_PROXY safely (off by default, rejects permissive true) and rate-limit defaults', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const defaultCfg = loadConfig({ NODE_ENV: 'test' });
    expect(defaultCfg.TRUST_PROXY).toBe(false);
    expect(defaultCfg.AUTH_RATE_LIMIT_MAX_REQUESTS).toBeLessThan(defaultCfg.RATE_LIMIT_MAX_REQUESTS);
    expect(defaultCfg.INVITE_RATE_LIMIT_MAX_REQUESTS).toBe(20);
    expect(defaultCfg.SHARE_LINK_RATE_LIMIT_MAX_REQUESTS).toBe(60);

    const hopCfg = loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '1' });
    expect(hopCfg.TRUST_PROXY).toBe(1);

    const presetCfg = loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'loopback' });
    expect(presetCfg.TRUST_PROXY).toBe('loopback');

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        TRUST_PROXY: 'true'
      })
    ).toThrow(/TRUST_PROXY/);

    errorSpy.mockRestore();
  });

  it('derives COOKIE_SECURE/COOKIE_SAMESITE safely, requires explicit flag for SameSite=None, and rejects wildcard CLIENT_ORIGIN', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const devCfg = loadConfig({ NODE_ENV: 'test' });
    expect(devCfg.COOKIE_SECURE).toBe(false);
    expect(devCfg.COOKIE_SAMESITE).toBe('lax');
    expect(devCfg.COOKIE_ALLOW_SAMESITE_NONE).toBe(false);

    const prodCfg = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: VALID_JWT_SECRET,
      REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET
    });
    expect(prodCfg.COOKIE_SECURE).toBe(true);
    expect(prodCfg.COOKIE_SAMESITE).toBe('lax');

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: VALID_JWT_SECRET,
        REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET,
        COOKIE_SAMESITE: 'none'
      })
    ).toThrow(/COOKIE_ALLOW_SAMESITE_NONE/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        COOKIE_SAMESITE: 'none',
        COOKIE_ALLOW_SAMESITE_NONE: 'true'
      })
    ).toThrow(/COOKIE_SECURE/);

    const crossSiteCfg = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: VALID_JWT_SECRET,
      REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET,
      COOKIE_SAMESITE: 'none',
      COOKIE_ALLOW_SAMESITE_NONE: 'true'
    });
    expect(crossSiteCfg.COOKIE_SAMESITE).toBe('none');
    expect(crossSiteCfg.COOKIE_SECURE).toBe(true);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        CLIENT_ORIGIN: '*'
      })
    ).toThrow(/CLIENT_ORIGIN/);

    errorSpy.mockRestore();
  });

  it('treats blank sign-in settings as unset and names what is missing', () => {
    const base = { NODE_ENV: 'production', JWT_SECRET: VALID_JWT_SECRET, REFRESH_TOKEN_SECRET: VALID_REFRESH_SECRET };
    const blank = loadConfig({ ...base, GOOGLE_CLIENT_ID: '', RESEND_API_KEY: ' ', API_PUBLIC_URL: '' });
    expect(blank.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(blank.API_PUBLIC_URL).toBeUndefined();
    expect(describeIncompleteSignInConfig(blank)).toEqual([]);

    const partial = loadConfig({ ...base, GOOGLE_CLIENT_ID: 'id', RESEND_API_KEY: 'key' });
    expect(describeIncompleteSignInConfig(partial)).toEqual([
      'Google sign-in is off: GOOGLE_CLIENT_SECRET and API_PUBLIC_URL not set',
      'Email verification is off: EMAIL_FROM not set'
    ]);
  });

  it('validates the public API URL and the sender address', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = (env: Record<string, string>) => loadConfig({ NODE_ENV: 'test', ...env });
    expect(load({ API_PUBLIC_URL: 'https://api.example.com/' }).API_PUBLIC_URL).toBe('https://api.example.com');
    expect(load({}).API_PUBLIC_URL).toBe('http://localhost:5000');
    expect(() => load({ API_PUBLIC_URL: 'https://api.example.com/api/v1' })).toThrow(/API_PUBLIC_URL/);
    expect(load({ EMAIL_FROM: 'CoNote <login@example.com>' }).EMAIL_FROM).toBe('CoNote <login@example.com>');
    expect(load({ EMAIL_FROM: 'login@example.com' }).EMAIL_FROM).toBe('login@example.com');
    expect(() => load({ EMAIL_FROM: 'CoNote' })).toThrow(/EMAIL_FROM/);
    errorSpy.mockRestore();
  });
});
