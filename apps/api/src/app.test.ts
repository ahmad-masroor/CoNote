import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';

describe('API Foundation & Health Endpoints', () => {
  const app = createApp();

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

  it('returns standard 404 error shape for unknown routes', async () => {
    const res = await request(app).get('/api/v1/unknown-endpoint');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBeDefined();
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(res.body.error.timestamp).toBeDefined();
    expect(res.body.error.path).toBe('/api/v1/unknown-endpoint');
  });
});
