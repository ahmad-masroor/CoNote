import { deflateRawSync } from 'node:zlib';
import type { Application } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';

/** Minimal ZIP writer for fixtures. CRCs are left at zero; the reader ignores them. */
function zip(files: Record<string, Buffer | string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const body = deflateRawSync(raw);
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, path, body);
    central.push(entry, path);
    offset += 30 + path.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('Phase 5 and 6 features', () => {
  let app: Application;
  let count = 0;

  beforeAll(async () => {
    await connectTestDatabase();
    app = (await import('../app.js')).createApp();
  });
  beforeEach(clearTestDatabase);
  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  async function register(name: string) {
    const email = `${name}${++count}@example.com`;
    const res = await request(app).post('/api/v1/auth/register').send({ email, password: 'IntegrationPass!123', fullName: name });
    expect(res.status).toBe(201);
    const auth = { Authorization: `Bearer ${res.body.data.accessToken}` };
    return { auth, email, id: res.body.data.user.id as string };
  }

  async function setup() {
    const owner = await register('owner');
    const created = await request(app).post('/api/v1/workspaces').set(owner.auth).send({ name: 'Team' });
    const workspaceId = created.body.data.id as string;
    const base = `/api/v1/workspaces/${workspaceId}`;
    const page = await request(app).post(`${base}/pages`).set(owner.auth).send({ title: 'Plan' });
    return { owner, workspaceId, base, pageId: page.body.data.id as string };
  }

  const join = async (base: string, owner: { auth: Record<string, string> }, email: string, role: string) =>
    request(app).post(`${base}/members`).set(owner.auth).send({ email, role });

  it('shares templates with the workspace and limits who can delete them', async () => {
    const { owner, base } = await setup();
    const guest = await register('guest');
    const member = await register('member');
    await join(base, owner, guest.email, 'guest');
    await join(base, owner, member.email, 'member');

    const body = { name: 'Retro', blocks: [{ type: 'heading_2', content: 'Went well' }] };
    expect((await request(app).post(`${base}/templates`).set(guest.auth).send(body)).status).toBe(403);
    const created = await request(app).post(`${base}/templates`).set(owner.auth).send(body);
    expect(created.status).toBe(201);
    const listed = await request(app).get(`${base}/templates`).set(guest.auth);
    expect(listed.body.data.map((item: { name: string }) => item.name)).toEqual(['Retro']);

    const path = `${base}/templates/${created.body.data.id}`;
    expect((await request(app).delete(path).set(member.auth)).status).toBe(403);
    expect((await request(app).delete(path).set(owner.auth)).status).toBe(200);
    expect((await request(app).get(`${base}/templates`).set(owner.auth)).body.data).toEqual([]);
  });

  it('accepts an invite link once, only for the invited email', async () => {
    const { owner, base, workspaceId } = await setup();
    const invitedEmail = `late${count + 2}@example.com`;
    const invite = await request(app).post(`${base}/invites`).set(owner.auth).send({ email: invitedEmail, role: 'guest' });
    expect(invite.status).toBe(201);
    const { token } = invite.body.data;
    expect(JSON.stringify(invite.body.data.invite)).not.toContain(token);

    const stranger = await register('stranger');
    const accept = (auth: Record<string, string>) => request(app).post('/api/v1/invites/accept').set(auth).send({ token });
    expect((await accept(stranger.auth)).status).toBe(404);

    const late = await register('late');
    expect(late.email).toBe(invitedEmail);
    const accepted = await accept(late.auth);
    expect(accepted.body.data).toEqual({ workspaceId });
    expect((await accept(late.auth)).status).toBe(404);
    expect((await request(app).get(base).set(late.auth)).body.data.role).toBe('guest');
    expect((await request(app).get(`${base}/invites`).set(late.auth)).status).toBe(403);
    expect((await request(app).get(`${base}/invites`).set(owner.auth)).body.data).toEqual([]);
  });

  it('replaces the link when re-inviting and lets an admin revoke it', async () => {
    const { owner, base } = await setup();
    const send = () => request(app).post(`${base}/invites`).set(owner.auth).send({ email: 'x@example.com' });
    const first = await send();
    const second = await send();
    expect(second.body.data.invite.id).toBe(first.body.data.invite.id);
    expect(second.body.data.token).not.toBe(first.body.data.token);
    expect((await request(app).delete(`${base}/invites/${first.body.data.invite.id}`).set(owner.auth)).status).toBe(200);
    expect((await request(app).get(`${base}/invites`).set(owner.auth)).body.data).toEqual([]);
  });

  it('honours muted notification types', async () => {
    const { owner, base } = await setup();
    const friend = await register('friend');
    const path = '/api/v1/users/me/notification-preferences';
    const updated = await request(app).patch(path).set(friend.auth).send({ invite: false });
    expect(updated.body.data).toEqual({ mention: true, comment: true, invite: false, permission_change: true });
    await join(base, owner, friend.email, 'member');
    expect((await request(app).get('/api/v1/notifications').set(friend.auth)).body.data).toEqual([]);
    expect((await request(app).patch(path).set(friend.auth).send({})).status).toBe(400);
  });

  it('keeps a chat transcript, imports only selected messages and reports activity', async () => {
    const { owner, base, pageId } = await setup();
    const page = `/api/v1/pages/${pageId}`;
    const data = { messages: [{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer' }] };

    const preview = await request(app).post(`${page}/import-ai-chat/preview`).set(owner.auth).send({ sourceType: 'chatgpt', data });
    expect(preview.body.data.turns).toEqual([{ role: 'user', text: 'Question', conversation: 0 }, { role: 'assistant', text: 'Answer', conversation: 0 }]);
    expect(preview.body.data.conversations).toEqual([{ title: 'Conversation 1', start: 0, count: 2 }]);

    const imported = await request(app).post(`${page}/import-ai-chat`).set(owner.auth)
      .send({ sourceType: 'chatgpt', data, selectedTurns: [1] });
    expect(imported.status).toBe(201);
    expect(imported.body.data.blocks.map((block: { content: string }) => block.content)).toEqual(['Answer']);
    expect(imported.body.data.importRecord.turnCount).toBe(1);

    const transcript = await request(app)
      .get(`${page}/import-records/${imported.body.data.importRecord.id}/transcript`).set(owner.auth);
    expect(transcript.body.data).toEqual({ turns: [{ role: 'assistant', text: 'Answer' }], truncated: false });
    const records = await request(app).get(`${page}/import-records`).set(owner.auth);
    expect(records.body.data[0]).not.toHaveProperty('turns');

    const activity = await request(app).get(`${base}/activity`).set(owner.auth);
    expect(new Set(activity.body.data.map((item: { type: string }) => item.type)))
      .toEqual(new Set(['page_created', 'page_edited', 'import']));
    const lastEdit = await request(app).get(`${page}/last-edit`).set(owner.auth);
    expect(lastEdit.body.data).toMatchObject({ userId: owner.id, fullName: 'owner' });
  });

  it('imports a Notion style ZIP with nesting and images, and reports what it skipped', async () => {
    const { owner, base } = await setup();
    const id = 'a'.repeat(32);
    const archive = zip({
      [`Guide ${id}.md`]: '# Guide\n\n![diagram](Guide%20' + id + '/pic.png)\n\nText',
      [`Guide ${id}/Child.md`]: 'Child body',
      [`Guide ${id}/pic.png`]: PNG,
      'Loose/Deep.md': 'Deep body',
      'table.csv': 'a,b',
      '../evil.md': 'no'
    });
    const res = await request(app).post(`${base}/import-zip`).set(owner.auth)
      .set('Content-Type', 'application/zip').send(archive);
    expect(res.status).toBe(201);
    expect(res.body.data.pages.map((page: { title: string }) => page.title).sort()).toEqual(['Child', 'Deep', 'Guide', 'Loose']);
    expect(res.body.data.attachments).toBe(1);
    expect(res.body.data.skipped.map((item: { path: string }) => item.path).sort()).toEqual(['../evil.md', 'table.csv']);

    const guide = res.body.data.pages.find((page: { title: string }) => page.title === 'Guide');
    const child = res.body.data.pages.find((page: { title: string }) => page.title === 'Child');
    expect((await request(app).get(`/api/v1/pages/${child.id}`).set(owner.auth)).body.data.parentPageId).toBe(guide.id);
    const blocks = await request(app).get(`/api/v1/pages/${guide.id}/blocks`).set(owner.auth);
    expect(blocks.body.data.map((block: { type: string }) => block.type)).toEqual(['heading_1', 'image', 'paragraph']);
  });

  it('rejects broken archives and guests', async () => {
    const { owner, base } = await setup();
    const guest = await register('guest');
    await join(base, owner, guest.email, 'guest');
    const send = (auth: Record<string, string>, body: Buffer) => request(app).post(`${base}/import-zip`).set(auth)
      .set('Content-Type', 'application/zip').send(body);
    expect((await send(owner.auth, Buffer.from('not a zip'))).status).toBe(400);
    expect((await send(guest.auth, zip({ 'a.md': 'a' }))).status).toBe(403);
  });

  it('keeps database row pages out of the sidebar tree but still openable', async () => {
    const { owner, base, pageId } = await setup();
    const database = await request(app).post(`${base}/databases`).set(owner.auth).send({ name: 'Tasks' });
    expect(database.status).toBe(201);
    const row = await request(app).post(`/api/v1/databases/${database.body.data.id}/rows`).set(owner.auth)
      .send({ properties: { title: 'Row page' } });
    expect(row.status).toBe(201);
    const rowPageId = (row.body.data.row ?? row.body.data).pageId as string;
    const tree = await request(app).get(`${base}/page-tree`).set(owner.auth);
    const titles = JSON.stringify(tree.body.data);
    expect(titles).toContain(pageId);
    expect(titles).not.toContain(rowPageId);
    expect((await request(app).get(`/api/v1/pages/${rowPageId}`).set(owner.auth)).status).toBe(200);
    const activity = await request(app).get(`${base}/activity`).set(owner.auth);
    const created = activity.body.data.filter((item: { type: string }) => item.type === 'page_created');
    expect(created.map((item: { pageId: string }) => item.pageId)).toEqual([pageId]);
  });

  it('builds board cards with previews and editors, and keeps each person\'s spaces private', async () => {
    const { owner, base, pageId } = await setup();
    const { randomUUID } = await import('node:crypto');
    const id = randomUUID(), next = randomUUID();
    await request(app).post(`/api/v1/pages/${pageId}/blocks/batch`).set(owner.auth).send({ batchId: randomUUID(), edits: [
      { kind: 'insert', id, afterBlockId: null, type: 'heading_1', content: 'Heading is not a preview', properties: {} },
      { kind: 'insert', id: next, afterBlockId: id, type: 'paragraph', content: 'First line of the plan', properties: {} }
    ] });
    const database = await request(app).post(`${base}/databases`).set(owner.auth).send({ name: 'Tasks' });
    await request(app).post(`/api/v1/databases/${database.body.data.id}/rows`).set(owner.auth).send({ properties: { title: 'Row' } });

    const board = await request(app).get(`${base}/board`).set(owner.auth);
    expect(board.status).toBe(200);
    expect(board.body.data.cards).toHaveLength(1);
    expect(board.body.data.cards[0]).toMatchObject({
      id: pageId, title: 'Plan', snippet: 'First line of the plan', blockCount: 2,
      lastEditor: { id: owner.id, name: 'owner' }, creator: { id: owner.id }
    });

    const friend = await register('friend');
    await join(base, owner, friend.email, 'member');
    const layout = { sections: [{ id: 'launch', title: 'Launch', color: 'clay', pageIds: [pageId] }] };
    expect((await request(app).put(`${base}/board-layout`).set(owner.auth).send(layout)).status).toBe(200);
    expect((await request(app).get(`${base}/board-layout`).set(owner.auth)).body.data).toEqual(layout);
    expect((await request(app).get(`${base}/board-layout`).set(friend.auth)).body.data).toEqual({ sections: [] });

    const twice = { sections: [layout.sections[0], { id: 'other', title: 'Other', color: 'moss', pageIds: [pageId] }] };
    expect((await request(app).put(`${base}/board-layout`).set(owner.auth).send(twice)).status).toBe(400);
    const outsider = await register('outsider');
    expect((await request(app).get(`${base}/board`).set(outsider.auth)).status).toBe(403);
    expect((await request(app).put(`${base}/board-layout`).set(outsider.auth).send(layout)).status).toBe(403);
  });

  it('saves a 1000 block page and reads it back quickly', async () => {
    const { owner, pageId } = await setup();
    const { randomUUID } = await import('node:crypto');
    const ids = Array.from({ length: 1000 }, () => randomUUID());
    const edits = ids.map((id, i) => ({
      kind: 'insert', id, afterBlockId: i ? ids[i - 1] : null, type: 'paragraph', content: `Line ${i}`, properties: {}
    }));
    const writeStart = performance.now();
    const written = await request(app).post(`/api/v1/pages/${pageId}/blocks/batch`).set(owner.auth)
      .send({ batchId: randomUUID(), edits });
    const writeMs = performance.now() - writeStart;
    expect(written.status).toBeLessThan(300);

    const readStart = performance.now();
    const read = await request(app).get(`/api/v1/pages/${pageId}/blocks`).set(owner.auth);
    const readMs = performance.now() - readStart;
    expect(read.body.data).toHaveLength(1000);
    console.info(`1000 blocks: batch write ${writeMs.toFixed(0)} ms, read ${readMs.toFixed(0)} ms`);
    expect(readMs).toBeLessThan(5000);
  }, 120_000);
});
