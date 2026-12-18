import request from 'supertest';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';
import type { Application } from 'express';
describe('Page attachment permissions', () => {
  let app: Application;
  beforeAll(async () => {
    await connectTestDatabase();
    await clearTestDatabase();
    app = (await import('../app.js')).createApp();
  });
  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });
  async function registerUser(email: string, fullName: string) {
    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Phase2Pass!123',
      fullName
    });
    expect(res.status).toBe(201);
    return {
      user: res.body.data.user as { id: string; email: string; fullName: string },
      token: res.body.data.accessToken as string
    };
  }

  async function setupWorkspace() {
    const owner = await registerUser('p2.owner@example.com', 'Owner One');
    const member = await registerUser('p2.member@example.com', 'Member Two');
    const guest = await registerUser('p2.guest@example.com', 'Guest Three');
    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Phase 2 Workspace' });
    const workspaceId = wsRes.body.data.id as string;
    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: member.user.email, role: 'member' });
    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: guest.user.email, role: 'guest' });
    const pageRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Root Page' });
    return {
      owner,
      member,
      guest,
      workspaceId,
      pageId: pageRes.body.data.id as string
    };
  }

  it('detects content, limits upload access and checks downloads', async () => {
    const { pageId, owner, guest } = await setupWorkspace();
    const outsider = await registerUser('outsider@files.dev', 'Outside User');
    const path = '/api/v1/pages/' + pageId + '/files';
    const post = (token: string, data: string) =>
      request(app)
        .post(path)
        .set('Authorization', 'Bearer ' + token)
        .type('application/octet-stream')
        .send(Buffer.from(data));
    await post(guest.token, 'hello').expect(403);
    await post(owner.token, '<svg></svg>').expect(415);
    await request(app)
      .post(path)
      .set('Authorization', 'Bearer ' + owner.token)
      .type('application/octet-stream')
      .send(Buffer.alloc(5242881))
      .expect(413);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRswAAAAASUVORK5CYII=',
      'base64'
    );
    const image = await request(app)
      .post(path)
      .set('Authorization', 'Bearer ' + owner.token)
      .type('application/octet-stream')
      .send(png)
      .expect(201);
    expect(image.body.data.mime).toBe('image/png');
    const result = await post(owner.token, 'attached text').expect(201);
    const filePath = path + '/' + result.body.data.id;
    await request(app).get(filePath).expect(401);
    await request(app)
      .get(filePath)
      .set('Authorization', 'Bearer ' + outsider.token)
      .expect(403);
    const downloaded = await request(app)
      .get(filePath)
      .set('Authorization', 'Bearer ' + guest.token)
      .expect(200);
    expect(downloaded.headers['x-content-type-options']).toBe('nosniff');
    expect(downloaded.text).toBe('attached text');
  });
});
