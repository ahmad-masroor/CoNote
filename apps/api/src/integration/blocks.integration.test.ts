import { randomUUID } from 'node:crypto';
import type { Application } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import {
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase
} from './testDb.js';

describe('Real-MongoDB Blocks Integration Suite', () => {
  let app: Application;

  beforeAll(async () => {
    await connectTestDatabase();
    const { createApp } = await import('../app.js');
    app = createApp();
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  async function setupWorkspaceAndPage(email = 'blocks.owner@example.com') {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'BlocksPass!123',
      fullName: 'Blocks Owner'
    });
    const token = reg.body.data.accessToken as string;

    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Blocks Workspace' });
    const workspaceId = ws.body.data.id as string;

    const page = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Document 1' });
    const pageId = page.body.data.id as string;

    return { token, workspaceId, pageId };
  }

  it('persists create, insert-between, and reorder (move) in sorted order in real MongoDB', async () => {
    const { token, pageId } = await setupWorkspaceAndPage();

    const first = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'heading_1', content: 'Intro', properties: { level: 1 } });
    expect(first.status).toBe(201);

    const third = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'paragraph', content: 'Body' });
    expect(third.status).toBe(201);

    const middle = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'quote',
        content: 'Middle Quote',
        afterBlockId: first.body.data.id,
        beforeBlockId: third.body.data.id
      });
    expect(middle.status).toBe(201);

    const fetched = await request(app)
      .get(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.map((b: { content: string }) => b.content)).toEqual([
      'Intro',
      'Middle Quote',
      'Body'
    ]);

    // Move 'Body' before 'Intro'
    const moved = await request(app)
      .post(`/api/v1/blocks/${third.body.data.id}/move`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedVersion: 1, beforeBlockId: first.body.data.id });
    expect(moved.status).toBe(200);
    expect(moved.body.data.version).toBe(2);

    const afterMove = await request(app)
      .get(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`);
    expect(afterMove.body.data.map((b: { content: string }) => b.content)).toEqual([
      'Body',
      'Intro',
      'Middle Quote'
    ]);
  });

  it('creates required block indexes in MongoDB', async () => {
    const indexes = await BlockModel.collection.indexes();
    expect(
      indexes.some(
        (idx) =>
          idx.key?.pageId === 1 && idx.key?.isDeleted === 1 && idx.key?.orderKey === 1
      )
    ).toBe(true);
    expect(indexes.some((idx) => idx.key?.pageId === 1 && idx.key?.orderKey === 1)).toBe(true);
    expect(indexes.some((idx) => idx.key?.pageId === 1 && idx.key?._id === 1)).toBe(true);
    expect(indexes.some((idx) => idx.key?.workspaceId === 1 && idx.key?.pageId === 1)).toBe(true);
  });

  it('resolves concurrent updates to the same block atomically: one succeeds (200) and one receives 409 VERSION_CONFLICT', async () => {
    const { token, pageId } = await setupWorkspaceAndPage('concurrent@example.com');

    const created = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'paragraph', content: 'Initial' });
    const blockId = created.body.data.id as string;

    const [resA, resB] = await Promise.all([
      request(app)
        .patch(`/api/v1/blocks/${blockId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ expectedVersion: 1, content: 'Edit A' }),
      request(app)
        .patch(`/api/v1/blocks/${blockId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ expectedVersion: 1, content: 'Edit B' })
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winner = resA.status === 200 ? resA : resB;
    const loser = resA.status === 409 ? resA : resB;

    expect(winner.body.data.version).toBe(2);
    expect(loser.body.error.code).toBe('VERSION_CONFLICT');
    expect(loser.body.error.details.currentVersion).toBe(2);
    expect(loser.body.error.details.currentBlock.content).toBe(winner.body.data.content);
  });

  it('denies cross-workspace access and enforces guest read-only and malformed ID checks without 500s', async () => {
    const wsA = await setupWorkspaceAndPage('owner.a@example.com');
    const wsB = await setupWorkspaceAndPage('owner.b@example.com');

    const guestReg = await request(app).post('/api/v1/auth/register').send({
      email: 'guest.a@example.com',
      password: 'BlocksPass!123',
      fullName: 'Guest A'
    });
    const guestToken = guestReg.body.data.accessToken as string;
    await request(app)
      .post(`/api/v1/workspaces/${wsA.workspaceId}/members`)
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ email: 'guest.a@example.com', role: 'guest' });

    const blockRes = await request(app)
      .post(`/api/v1/pages/${wsA.pageId}/blocks`)
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ type: 'paragraph', content: 'Secret A' });
    const blockId = blockRes.body.data.id as string;

    // Cross-workspace user B cannot read or modify blocks in workspace A
    const crossRead = await request(app)
      .get(`/api/v1/pages/${wsA.pageId}/blocks`)
      .set('Authorization', `Bearer ${wsB.token}`);
    expect(crossRead.status).toBe(403);

    const crossCreate = await request(app)
      .post(`/api/v1/pages/${wsA.pageId}/blocks`)
      .set('Authorization', `Bearer ${wsB.token}`)
      .send({ type: 'paragraph', content: 'Cross Inject' });
    expect(crossCreate.status).toBe(403);

    const crossPatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${wsB.token}`)
      .send({ expectedVersion: 1, content: 'Cross Edit' });
    expect(crossPatch.status).toBe(403);

    const crossMove = await request(app)
      .post(`/api/v1/blocks/${blockId}/move`)
      .set('Authorization', `Bearer ${wsB.token}`)
      .send({ expectedVersion: 1, orderKey: 'b0' });
    expect(crossMove.status).toBe(403);

    const crossDelete = await request(app)
      .delete(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${wsB.token}`)
      .send({ expectedVersion: 1 });
    expect(crossDelete.status).toBe(403);

    // Guest can read, cannot modify
    const guestRead = await request(app)
      .get(`/api/v1/pages/${wsA.pageId}/blocks`)
      .set('Authorization', `Bearer ${guestToken}`);
    expect(guestRead.status).toBe(200);
    expect(guestRead.body.data).toHaveLength(1);

    const guestPatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ expectedVersion: 1, content: 'Guest Edit' });
    expect(guestPatch.status).toBe(403);

    // Malformed IDs return 400; missing valid UUIDs return 404 (never 500)
    const badPage = await request(app)
      .get('/api/v1/pages/malformed-id/blocks')
      .set('Authorization', `Bearer ${wsA.token}`);
    expect(badPage.status).toBe(400);

    const badBlock = await request(app)
      .patch('/api/v1/blocks/malformed-uuid')
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ expectedVersion: 1, content: 'x' });
    expect(badBlock.status).toBe(400);

    const missingBlock = await request(app)
      .patch(`/api/v1/blocks/${randomUUID()}`)
      .set('Authorization', `Bearer ${wsA.token}`)
      .send({ expectedVersion: 1, content: 'x' });
    expect(missingBlock.status).toBe(404);
  });
});
