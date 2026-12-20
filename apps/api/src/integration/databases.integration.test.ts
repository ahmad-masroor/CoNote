import request from 'supertest';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';
import type { Application } from 'express';
describe('Database workspace and row isolation', () => {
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

  it('checks roles, typed values, cursor order, views, conflicts and trash', async () => {
    const { workspaceId, owner, guest } = await setupWorkspace();
    const outsider = await registerUser('outside@test.dev', 'Outside User');
    const auth = { Authorization: 'Bearer ' + owner.token };
    const limited = { Authorization: 'Bearer ' + guest.token };
    const list = '/api/v1/workspaces/' + workspaceId + '/databases';
    const created = await request(app).post(list).set(auth).send({ name: 'Tasks' }).expect(201);
    const path = '/api/v1/databases/' + created.body.data.id;
    await request(app)
      .get(path)
      .set('Authorization', 'Bearer ' + outsider.token)
      .expect(403);
    await request(app)
      .post(path + '/rows')
      .set(limited)
      .send({})
      .expect(403);
    await request(app)
      .post(path + '/rows')
      .set(auth)
      .send({ properties: { due: 'yesterday' } })
      .expect(400);
    const first = await request(app)
      .post(path + '/rows')
      .set(auth)
      .send({ properties: { title: 'A', status: 'Done' } })
      .expect(201);
    const row = first.body.data;
    expect(row.pageId).toBeTruthy();
    const rowPath = path + '/rows/' + row.id;
    await request(app).get(rowPath).set(limited).expect(200);
    await request(app)
      .post(path + '/rows')
      .set(auth)
      .send({ properties: { title: 'B' } })
      .expect(201);
    const page = await request(app)
      .get(path + '?limit=1')
      .set(auth)
      .expect(200);
    const more = await request(app)
      .get(path + '?cursor=' + page.body.data.nextCursor)
      .set(auth)
      .expect(200);
    expect(more.body.data.rows[0].properties.title).toBe('B');
    const view = await request(app)
      .post(path + '/views')
      .set(auth)
      .send({
        name: 'Done',
        type: 'kanban',
        config: {
          groups: [{ mode: 'and', rules: [{ field: 'status', op: 'is', value: 'Done' }] }]
        }
      })
      .expect(201);
    const filtered = await request(app)
      .get(path + '?viewId=' + view.body.data.id)
      .set(auth)
      .expect(200);
    expect(filtered.body.data.total).toBe(1);
    await request(app)
      .patch(rowPath)
      .set(auth)
      .send({ expectedVersion: 1, properties: { title: 'C' } })
      .expect(200);
    await request(app)
      .patch(rowPath)
      .set(auth)
      .send({ expectedVersion: 1, properties: { title: 'D' } })
      .expect(409);
    await request(app).patch('/api/v1/pages/' + row.pageId).set(auth).send({ title: 'Renamed page' }).expect(200);
    const renamed = await request(app).get(rowPath).set(auth).expect(200);
    expect(renamed.body.data.row.properties.title).toBe('Renamed page');
    await request(app).delete(rowPath).set(auth).send({ expectedVersion: 2 }).expect(409);
    await request(app).delete(rowPath).set(auth).send({ expectedVersion: 3 }).expect(200);
    await request(app).delete(path).set(auth).expect(200);
    await request(app)
      .post(path + '/restore')
      .set(limited)
      .expect(403);
    await request(app).delete(path + '/permanent').set(limited).expect(403);
    await request(app)
      .post(path + '/restore')
      .set(auth)
      .expect(200);
    expect((await request(app).get(path).set(auth)).body.data.total).toBe(1);
    await request(app).delete(path).set(auth).expect(200);
    await request(app).delete(path + '/permanent').set(auth).expect(200);
    await request(app).post(path + '/restore').set(auth).expect(404);
  });
});
