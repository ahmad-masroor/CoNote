import { beforeEach, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createApp } from './app.js';
import { errorHandler } from './middleware/errorHandler.js';

const databaseState = vi.hoisted(() => ({
  status: 'disconnected' as 'disconnected' | 'connecting' | 'connected' | 'disconnecting',
  isConnected: false,
  readyState: 0
}));

vi.mock('./db/connection.js', () => ({
  getDatabaseStatus: () => databaseState
}));

describe('API Foundation & Health Endpoints', () => {
  const app = createApp();

  beforeEach(() => {
    databaseState.status = 'disconnected';
    databaseState.isConnected = false;
    databaseState.readyState = 0;
  });

  it('GET /health returns 200 with status ok and service metadata', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('conote-api');
    expect(res.body.data.version).toBe('0.1.0');
    expect(res.body.data.timestamp).toBeDefined();
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
  });

  it('GET /api/v1/health returns 200 with matching schema', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
  });

  it('liveness stays healthy while MongoDB is disconnected', async () => {
    const res = await request(app).get('/health/live');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
  });

  it('readiness returns 503 while MongoDB is disconnected', async () => {
    const res = await request(app).get('/ready');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      success: false,
      data: { status: 'not_ready', checks: { database: 'disconnected' } }
    });
  });

  it('readiness returns 200 when MongoDB is connected', async () => {
    databaseState.status = 'connected';
    databaseState.isConnected = true;
    databaseState.readyState = 1;

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: { status: 'ready', checks: { database: 'connected' } }
    });
  });

  it('returns standard 404 error shape for unknown routes', async () => {
    const res = await request(app).get('/api/v1/unknown-endpoint');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBeDefined();
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(res.body.error.timestamp).toBeDefined();
    expect(res.body.error.path).toBe('/api/v1/unknown-endpoint');
  });

  it('disables trust proxy by default and configures it from TRUST_PROXY when enabled', async () => {
    expect(app.get('trust proxy')).toBe(false);

    vi.stubEnv('TRUST_PROXY', '1');
    vi.resetModules();
    const { createApp: createProxiedApp } = await import('./app.js');
    const proxiedApp = createProxiedApp();
    expect(proxiedApp.get('trust proxy')).toBe(1);

    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('sets defensive Helmet security headers per SECURITY.md', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('enforces the 1MB global JSON body limit with 413 PAYLOAD_TOO_LARGE', async () => {
    const oversizedPayload = { name: 'x'.repeat(1_200_000) };
    const res = await request(app).post('/api/v1/workspaces').send(oversizedPayload);

    expect(res.status).toBe(413);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('never exposes stack traces or internal error messages on 500 responses', async () => {
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const testApp = express();
    testApp.get('/boom', () => {
      throw new Error('Sensitive DB connection failure details');
    });
    testApp.use(errorHandler);

    const res = await request(testApp).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.message).toBe('An unexpected internal server error occurred');
    expect(JSON.stringify(res.body)).not.toContain('Sensitive DB connection failure');
    expect(res.body.error.stack).toBeUndefined();

    consoleErrSpy.mockRestore();
  });
});
