import request from 'supertest';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';
import type { Application } from 'express';
describe('Linked pages', () => {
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

  it('resolves current titles and checks membership for backlinks', async () => {
    const { owner, guest, workspaceId, pageId } = await setupWorkspace();
    const auth = { Authorization: 'Bearer ' + owner.token };
    const outsider = await registerUser('unrelated@links.dev', 'Outside User');
    const source = await request(app)
      .post('/api/v1/workspaces/' + workspaceId + '/pages')
      .set(auth)
      .send({ title: 'Notes' })
      .expect(201);
    const sourcePath = '/api/v1/pages/' + source.body.data.id;
    await request(app)
      .post(sourcePath + '/blocks')
      .set(auth)
      .send({ type: 'page_link', content: '', properties: { pageRef: pageId } })
      .expect(201);
    await request(app).patch(sourcePath).set(auth).send({ title: 'Renamed' }).expect(200);
    const path = '/api/v1/pages/' + pageId + '/backlinks';
    await request(app)
      .get(path)
      .set('Authorization', 'Bearer ' + outsider.token)
      .expect(403);
    const result = await request(app)
      .get(path)
      .set('Authorization', 'Bearer ' + guest.token)
      .expect(200);
    expect(result.body.data).toEqual([{ id: source.body.data.id, title: 'Renamed' }]);
  });
});
