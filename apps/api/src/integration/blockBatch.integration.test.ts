import { randomUUID } from 'node:crypto';
import type { Block, Page, PageBlockBatch, PageBlockEdit } from '@conote/contracts';
import type { Application } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockBatchReceiptModel } from '../modules/blocks/blockBatchReceipt.model.js';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import { PageModel } from '../modules/pages/pages.model.js';
import {
  getRealtimeBroadcaster,
  resetRealtimeBroadcaster,
  setRealtimeBroadcaster,
  type RealtimeBroadcaster
} from '../modules/realtime/realtime.broadcaster.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';

describe('Page block batches', () => {
  let app: Application;
  let atomicEdits: boolean;
  const emitBlockApplied = vi.fn<RealtimeBroadcaster['emitBlockApplied']>();

  beforeAll(async () => {
    await connectTestDatabase();
    const { createApp } = await import('../app.js');
    app = createApp();
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    atomicEdits = typeof hello.setName === 'string' || hello.msg === 'isdbgrid';
    await BlockBatchReceiptModel.init();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    await BlockBatchReceiptModel.deleteMany({}).exec();
    emitBlockApplied.mockClear();
    setRealtimeBroadcaster({ ...getRealtimeBroadcaster(), emitBlockApplied });
  });

  afterEach(resetRealtimeBroadcaster);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) await BlockBatchReceiptModel.deleteMany({}).exec();
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  async function register(email: string) {
    const response = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'BlocksPass!123',
      fullName: 'Batch Tester'
    }).expect(201);
    return { email, token: response.body.data.accessToken as string, userId: response.body.data.user.id as string };
  }

  async function setupPage(email = 'batch.owner@example.com') {
    const owner = await register(email);
    const workspace = await request(app).post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.token}`).send({ name: 'Batch Workspace' }).expect(201);
    const workspaceId = workspace.body.data.id as string;
    const page = await request(app).post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.token}`).send({ title: 'Original Page' }).expect(201);
    return { ...owner, workspaceId, page: page.body.data as Page };
  }

  function seedBlock(note: Awaited<ReturnType<typeof setupPage>>, content: string, orderKey: string) {
    return BlockModel.create({
      pageId: note.page.id, workspaceId: note.workspaceId, content, orderKey,
      type: 'paragraph', createdBy: note.userId, updatedBy: note.userId
    });
  }

  function insert(content: string, afterBlockId: string | null = null): Extract<PageBlockEdit, { kind: 'insert' }> {
    return { kind: 'insert', id: randomUUID(), afterBlockId, type: 'paragraph', content, properties: {} };
  }

  function submit(pageId: string, token: string, batch: PageBlockBatch) {
    return request(app).post(`/api/v1/pages/${pageId}/blocks/batch`)
      .set('Authorization', `Bearer ${token}`).send(batch);
  }

  function atomicTest(name: string, run: () => Promise<void>) {
    it(name, async ({ skip }) => {
      if (!atomicEdits) return skip();
      await run();
    });
  }

  it('reports actual transaction support and rejects standalone batches without writes', async () => {
    const note = await setupPage();
    const path = `/api/v1/pages/${note.page.id}/blocks/capabilities`;
    const capability = await request(app).get(path).set('Authorization', `Bearer ${note.token}`).expect(200);
    expect(capability.body.data).toEqual({ atomicEdits });

    if (!atomicEdits) {
      const before = await PageModel.findById(note.page.id).lean().exec();
      const denied = await submit(note.page.id, note.token, { batchId: randomUUID(), edits: [insert('No write')] }).expect(503);
      expect(denied.body.error.code).toBe('ATOMIC_EDITS_UNAVAILABLE');
      expect(await PageModel.findById(note.page.id).lean().exec()).toEqual(before);
      expect(await BlockModel.countDocuments().exec()).toBe(0);
      expect(await BlockBatchReceiptModel.countDocuments().exec()).toBe(0);
      expect(await VersionSnapshotModel.countDocuments().exec()).toBe(0);
      expect(emitBlockApplied).not.toHaveBeenCalled();
    }
  });

  atomicTest('persists structured blocks and rejects unsafe links in a batch',async()=>{
    const note=await setupPage();
    const types:Block['type'][]=['toggle','table','image','file','bookmark','embed','equation','columns','page_link','toc','database_view'];
    let previous:string|null=null;
    const edits=types.map(type=>{
      const edit={...insert('text',previous),type,properties:{
        inlineMarks:[{from:0,to:4,strike:true as const,link:'https://example.com'}],
        grid:[['test']],children:['child'],columns:[['left'],['right']]
      }};
      previous=edit.id;
      return edit;
    });
    await submit(note.page.id,note.token,{batchId:randomUUID(),edits}).expect(200);
    const blocks=await BlockModel.find({pageId:note.page.id}).sort({orderKey:1}).lean();
    expect(blocks.map(b=>b.type)).toEqual(types);
    expect(blocks[1].properties).toEqual(edits[1].properties);
    const unsafe={...insert('unsafe'),properties:{url:'javascript:alert(1)'}};
    await submit(note.page.id,note.token,{batchId:randomUUID(),edits:[unsafe]}).expect(400);
  });

  atomicTest('saves ordered rich edits and serves concurrent retries from one durable receipt', async () => {
    const note = await setupPage();
    const original = await seedBlock(note, 'Original content', '0');
    const body = await seedBlock(note, 'Body', 'a0');
    const end = insert('End', body._id);
    const start = { ...insert('Start'), properties: { metadata: { b: 2, a: 1 } } };
    const properties = { inlineMarks: [{ from: 0, to: 6, bold: true, font: 'serif' }] } as const;
    const batch: PageBlockBatch = {
      batchId: randomUUID(),
      edits: [end, start, {
        kind: 'update', id: body._id, expectedVersion: 1, afterBlockId: start.id,
        content: 'Styled body', type: 'quote', properties: { inlineMarks: [...properties.inlineMarks] }
      }]
    };

    const [saved, replay] = await Promise.all([submit(note.page.id, note.token, batch), submit(note.page.id, note.token, batch)]);
    expect(saved.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(saved.body.data).toEqual({ changes: [
      { id: end.id, version: 1, deleted: false },
      { id: start.id, version: 1, deleted: false },
      { id: body._id, version: 2, deleted: false }
    ] });
    expect(replay.body).toEqual(saved.body);
    const reordered = await submit(note.page.id, note.token, {
      ...batch, edits: [end, { ...start, properties: { metadata: { a: 1, b: 2 } } }, batch.edits[2]]
    }).expect(200);
    expect(reordered.body).toEqual(saved.body);
    const reuse = await submit(note.page.id, note.token, { ...batch, edits: [{ ...end, content: 'Different' }] }).expect(409);
    expect(reuse.body.error.code).toBe('BATCH_ID_REUSED');
    expect(await BlockBatchReceiptModel.countDocuments({ pageId: note.page.id }).exec()).toBe(1);
    expect((await PageModel.findById(note.page.id).lean().exec())?.blockEditRevision).toBe(1);

    const page = await request(app).get(`/api/v1/pages/${note.page.id}`)
      .set('Authorization', `Bearer ${note.token}`).expect(200);
    expect(page.body.data).toEqual(note.page);
    const listed = await request(app).get(`/api/v1/pages/${note.page.id}/blocks`)
      .set('Authorization', `Bearer ${note.token}`).expect(200);
    const blocks = listed.body.data as Block[];
    expect(blocks.map(block => block.id)).toEqual([start.id, body._id, original._id, end.id]);
    expect(blocks[1]).toMatchObject({ content: 'Styled body', type: 'quote', properties, version: 2 });
    expect(blocks[2]).toMatchObject({ content: 'Original content', version: 1 });
    expect(blocks[2].orderKey).not.toBe(original.orderKey);
    expect(emitBlockApplied.mock.calls.map(([event]) => event.block)).toEqual([blocks[3], blocks[0], blocks[1], blocks[2]]);
    const snapshots = await VersionSnapshotModel.find({ pageId: note.page.id, isAutomatic: true }).lean().exec();
    expect(snapshots.map(snapshot => snapshot.blocksData)).toEqual([blocks]);
  });

  atomicTest('serializes different batches inserting at the same anchor', async () => {
    const note = await setupPage();
    const anchor = await seedBlock(note, 'Anchor', 'a0');
    const edits = [insert('First writer', anchor._id), insert('Second writer', anchor._id)];
    await Promise.all(edits.map(edit => submit(note.page.id, note.token, { batchId: randomUUID(), edits: [edit] }).expect(200)));
    const blocks = await BlockModel.find({ pageId: note.page.id }).sort({ orderKey: 1 }).lean().exec();
    expect(blocks).toHaveLength(3);
    expect(blocks[0]._id).toBe(anchor._id);
    expect(blocks.slice(1).map(block => block._id)).toEqual(expect.arrayContaining(edits.map(edit => edit.id)));
    expect(new Set(blocks.map(block => block.orderKey)).size).toBe(3);
  });

  atomicTest('restores the same UUID only from a matching tombstone by the deleting actor', async () => {
    const note = await setupPage();
    const member = await register('batch.member@example.com');
    await request(app).post(`/api/v1/workspaces/${note.workspaceId}/members`)
      .set('Authorization', `Bearer ${note.token}`).send({ email: member.email, role: 'member' }).expect(201);
    const original = await seedBlock(note, 'Before delete', 'a0');

    const deleted = await submit(note.page.id, note.token, {
      batchId: randomUUID(), edits: [{ kind: 'delete', id: original._id, expectedVersion: 1 }]
    }).expect(200);
    expect(deleted.body.data.changes).toEqual([{ id: original._id, version: 2, deleted: true }]);
    const tombstone = await BlockModel.findById(original._id).lean().exec();
    expect(tombstone).toMatchObject({ isDeleted: true, deletedAt: expect.any(Date), version: 2 });

    const edit = { ...insert('Restored text'), kind: 'restore', id: original._id, expectedVersion: 2 } as const;
    const foreignActor = await submit(note.page.id, member.token, { batchId: randomUUID(), edits: [edit] }).expect(409);
    expect(foreignActor.body.error.code).toBe('VERSION_CONFLICT');
    const stale = await submit(note.page.id, note.token, {
      batchId: randomUUID(), edits: [{ ...edit, expectedVersion: 1 }]
    }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect(await BlockModel.findById(original._id).lean().exec()).toEqual(tombstone);

    const restored = await submit(note.page.id, note.token, { batchId: randomUUID(), edits: [edit] }).expect(200);
    expect(restored.body.data.changes).toEqual([{ id: original._id, version: 3, deleted: false }]);
    expect(await BlockModel.findById(original._id).lean().exec()).toMatchObject({
      content: 'Restored text', createdAt: original.createdAt, isDeleted: false, deletedAt: null
    });
    expect(emitBlockApplied.mock.calls.map(([event]) => event.opType)).toEqual(['delete', 'insert']);
  });

  atomicTest('rolls back an insert, update, and rebalance on a late stale version', async () => {
    const note = await setupPage();
    await seedBlock(note, 'First', '0');
    const body = await seedBlock(note, 'Unchanged body', 'a0');
    const last = await seedBlock(note, 'Still present', 'a1');
    const originalBlocks = await BlockModel.find({ pageId: note.page.id }).sort({ _id: 1 }).lean().exec();
    const originalPage = await PageModel.findById(note.page.id).lean().exec();
    const batch: PageBlockBatch = { batchId: randomUUID(), edits: [
      insert('Must not persist'),
      { kind: 'update', id: body._id, expectedVersion: 1, type: 'quote', content: 'Must not change', properties: {} },
      { kind: 'delete', id: last._id, expectedVersion: 2 }
    ] };

    const rejected = await submit(note.page.id, note.token, batch).expect(409);
    expect(rejected.body.error.code).toBe('VERSION_CONFLICT');
    expect(await BlockModel.find({ pageId: note.page.id }).sort({ _id: 1 }).lean().exec()).toEqual(originalBlocks);
    expect(await PageModel.findById(note.page.id).lean().exec()).toEqual(originalPage);
    expect(await BlockBatchReceiptModel.countDocuments().exec()).toBe(0);
    expect(await VersionSnapshotModel.countDocuments().exec()).toBe(0);
    expect(emitBlockApplied).not.toHaveBeenCalled();
  });

  atomicTest('rejects foreign targets, anchors, and late duplicate insert IDs without leaking content', async () => {
    const note = await setupPage();
    const other = await setupPage('batch.other@example.com');
    const foreign = await seedBlock(other, 'Private foreign content', 'a0');
    const unrelated = await BlockModel.findById(foreign._id).lean().exec();
    const early = insert('Must not persist');
    const invalid: PageBlockEdit[] = [
      { kind: 'delete', id: foreign._id, expectedVersion: 1 },
      insert('Foreign anchor', foreign._id),
      { ...insert('Duplicate insert ID'), id: foreign._id }
    ];
    for (const edit of invalid) {
      const rejected = await submit(note.page.id, note.token, { batchId: randomUUID(), edits: [early, edit] }).expect(409);
      expect(rejected.body.error.code).toBe('VERSION_CONFLICT');
      expect(rejected.text).not.toContain(foreign.content);
    }
    expect(await BlockModel.countDocuments({ pageId: note.page.id }).exec()).toBe(0);
    expect(await BlockModel.findById(foreign._id).lean().exec()).toEqual(unrelated);
    expect(await BlockBatchReceiptModel.countDocuments().exec()).toBe(0);
    expect(emitBlockApplied).not.toHaveBeenCalled();
  });

  it('allows viewers to check capabilities but requires edit access to an active page and workspace', async () => {
    const note = await setupPage();
    const guest = await register('batch.guest@example.com');
    const path = `/api/v1/pages/${note.page.id}/blocks/capabilities`;
    const batch = { batchId: randomUUID(), edits: [insert('Forbidden edit')] };
    await request(app).get(path).expect(401);
    await request(app).get(path).set('Authorization', `Bearer ${guest.token}`).expect(403);
    await submit(note.page.id, guest.token, batch).expect(403);

    await request(app).post(`/api/v1/workspaces/${note.workspaceId}/members`)
      .set('Authorization', `Bearer ${note.token}`).send({ email: guest.email, role: 'guest' }).expect(201);
    await request(app).get(path).set('Authorization', `Bearer ${guest.token}`).expect(200);
    await submit(note.page.id, guest.token, batch).expect(403);

    await request(app).delete(`/api/v1/pages/${note.page.id}`).set('Authorization', `Bearer ${note.token}`).expect(200);
    const deleted = await submit(note.page.id, note.token, batch).expect(400);
    expect(deleted.body.error.code).toBe('PAGE_DELETED');
    await request(app).post(`/api/v1/pages/${note.page.id}/restore`).set('Authorization', `Bearer ${note.token}`).expect(200);
    await request(app).delete(`/api/v1/workspaces/${note.workspaceId}`).set('Authorization', `Bearer ${note.token}`).expect(200);
    const archived = await submit(note.page.id, note.token, batch).expect(400);
    expect(archived.body.error.code).toBe('WORKSPACE_ARCHIVED');
    expect(await BlockModel.countDocuments().exec()).toBe(0);
    expect(await BlockBatchReceiptModel.countDocuments().exec()).toBe(0);
  });

  it('rejects forbidden raw property keys, oversized properties, and out-of-range marks', async () => {
    const note = await setupPage();
    const properties = [
      JSON.parse('{"nested":[{"__proto__":{}}]}'),
      { metadata: '\u00e9'.repeat(8192) },
      { inlineMarks: [{ from: 0, to: 100, bold: true }] }
    ];
    for (const props of properties) {
      const response = await submit(note.page.id, note.token, {
        batchId: randomUUID(), edits: [{ ...insert('Text'), properties: props }]
      }).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details[0].field).toMatch(/^edits\.0\.properties/);
    }
    expect(await BlockModel.countDocuments().exec()).toBe(0);
  });
});
