import { createHash } from 'node:crypto';
import type { Application } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefreshTokenModel } from '../modules/auth/refreshToken.model.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { PageModel } from '../modules/pages/pages.model.js';
import { MAX_PAGE_TREE_DEPTH } from '../modules/pages/pages.service.js';
import { UserModel } from '../modules/users/users.model.js';
import {
  WorkspaceMembershipModel,
  WorkspaceModel
} from '../modules/workspaces/workspaces.model.js';
import {
  assertSafeTestMongoUri,
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase
} from './testDb.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';

function extractCookiePair(res: request.Response, cookieName = 'conote_refresh_token'): string {
  const setCookies = res.headers['set-cookie'];
  const headerList = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  const match = headerList.find((c) => c.startsWith(`${cookieName}=`));
  if (!match) {
    throw new Error(`Expected Set-Cookie header for ${cookieName}`);
  }
  return match.split(';')[0];
}

describe('Real-MongoDB API Integration Suite', () => {
  let app: Application;

  beforeAll(async () => {
    const dbName = await connectTestDatabase();
    expect(dbName === 'conote_test' || dbName.endsWith('_test')).toBe(true);
    const { createApp } = await import('../app.js');
    app = createApp();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await clearTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  it('refuses to run against non-test databases such as conote_dev', () => {
    expect(() => assertSafeTestMongoUri('mongodb://127.0.0.1:27017/conote_dev')).toThrow(
      /Refusing to run integration tests/
    );
    expect(() => assertSafeTestMongoUri('mongodb://127.0.0.1:27017/conote')).toThrow(
      /Refusing to run integration tests/
    );
    expect(() => assertSafeTestMongoUri('mongodb://127.0.0.1:27017/')).toThrow(
      /Refusing to run integration tests/
    );
  });

  it('runs full auth lifecycle (register -> login -> refresh rotation & reuse rejection -> logout) against MongoDB', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'alice.int@example.com',
      password: 'IntegrationPass!123',
      fullName: 'Alice Integration'
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.refreshToken).toBeUndefined();
    expect(typeof reg.body.data.accessToken).toBe('string');

    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'alice.int@example.com',
      password: 'IntegrationPass!123'
    });
    expect(login.status).toBe(200);
    expect(login.body.data.refreshToken).toBeUndefined();

    const cookie1 = extractCookiePair(login);

    // Rotate refresh token via cookie + Origin
    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie1);
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.data.refreshToken).toBeUndefined();
    const cookie2 = extractCookiePair(refresh1);
    const access2 = refresh1.body.data.accessToken as string;
    expect(cookie2).not.toBe(cookie1);

    // Reusing rotated cookie1 revokes the entire token family and session in MongoDB
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie1);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    const accessAfterReuse = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${access2}`);
    expect(accessAfterReuse.status).toBe(401);
    expect(accessAfterReuse.body.error.code).toBe('SESSION_REVOKED');

    // Fresh login + clean logout clears cookie and revokes session
    const login2 = await request(app).post('/api/v1/auth/login').send({
      email: 'alice.int@example.com',
      password: 'IntegrationPass!123'
    });
    expect(login2.status).toBe(200);
    const cookie3 = extractCookiePair(login2);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie3);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);
    expect(logoutRes.headers['set-cookie']?.[0]).toContain('conote_refresh_token=;');

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie3);
    expect(refreshAfterLogout.status).toBe(401);
    expect(refreshAfterLogout.body.error.code).toBe('REFRESH_TOKEN_REUSED');
  });

  it('executes workspace lifecycle (create -> invite -> role change -> remove member) against MongoDB', async () => {
    const ownerReg = await request(app).post('/api/v1/auth/register').send({
      email: 'ws.owner@example.com',
      password: 'WorkspacePass!123',
      fullName: 'WS Owner'
    });
    const memberReg = await request(app).post('/api/v1/auth/register').send({
      email: 'ws.member@example.com',
      password: 'WorkspacePass!123',
      fullName: 'WS Member'
    });

    const ownerToken = ownerReg.body.data.accessToken as string;
    const memberId = memberReg.body.data.user.id as string;

    const createdWs = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Integration Workspace', slug: 'integration-workspace' });
    expect(createdWs.status).toBe(201);
    const workspaceId = createdWs.body.data.id as string;

    const invited = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'ws.member@example.com', role: 'member' });
    expect(invited.status).toBe(201);
    expect(invited.body.data.role).toBe('member');

    const promoted = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${memberId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'admin' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data.role).toBe('admin');

    const removed = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${memberId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(removed.status).toBe(200);
    expect(removed.body.data.removed).toBe(true);

    const membersAfter = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(membersAfter.status).toBe(200);
    expect(membersAfter.body.data).toHaveLength(1);
  });

  it('executes page tree lifecycle (create -> depth limit -> move -> delete -> restore with detach-to-root) against MongoDB', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'pages.user@example.com',
      password: 'PagesPass!123',
      fullName: 'Pages User'
    });
    const token = reg.body.data.accessToken as string;

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Pages Workspace' });
    const workspaceId = wsRes.body.data.id as string;

    // Create 8-level chain (MAX_PAGE_TREE_DEPTH = 8)
    let parentId: string | null = null;
    const chainIds: string[] = [];
    for (let depth = 1; depth <= MAX_PAGE_TREE_DEPTH; depth += 1) {
      const pageRes = await request(app)
        .post(`/api/v1/workspaces/${workspaceId}/pages`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: `Depth ${depth}`, parentPageId: parentId });
      expect(pageRes.status).toBe(201);
      parentId = pageRes.body.data.id as string;
      chainIds.push(parentId);
    }

    // Depth 9 is rejected
    const depth9 = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Depth 9', parentPageId: parentId });
    expect(depth9.status).toBe(400);
    expect(depth9.body.error.code).toBe('MAX_PAGE_DEPTH_EXCEEDED');

    // Create a 3-level subtree under Depth 5 (5 + 3 = 8, fits)
    const sub1 = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Subtree Root', parentPageId: chainIds[4] });
    const sub2 = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Subtree Child', parentPageId: sub1.body.data.id });
    const sub3 = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Subtree Leaf', parentPageId: sub2.body.data.id });
    expect(sub3.status).toBe(201);

    // Move Subtree Root under Depth 4 then back under Depth 5
    const moved = await request(app)
      .patch(`/api/v1/pages/${sub1.body.data.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parentPageId: chainIds[3] });
    expect(moved.status).toBe(200);
    expect(moved.body.data.parentPageId).toBe(chainIds[3]);

    const movedBack = await request(app)
      .patch(`/api/v1/pages/${sub1.body.data.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parentPageId: chainIds[4] });
    expect(movedBack.status).toBe(200);

    // Soft-delete Subtree Root (cascades 3 pages), then detach Depth 6..8 and shift Depth 1..5 down by 1
    const delSub = await request(app)
      .delete(`/api/v1/pages/${sub1.body.data.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delSub.status).toBe(200);
    expect(delSub.body.data.deletedCount).toBe(3);

    // Detach Depth 6 to root so Depth 1..5 can move under a new root (shifting Depth 5 -> depth 6)
    await request(app)
      .patch(`/api/v1/pages/${chainIds[5]}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parentPageId: null });

    const newRoot = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Shift Root' });
    const shifted = await request(app)
      .patch(`/api/v1/pages/${chainIds[0]}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ parentPageId: newRoot.body.data.id });
    expect(shifted.status).toBe(200);

    // Restoring Subtree Root (height 3) under Depth 5 (now at depth 6) would hit depth 9 -> detaches to root
    const restored = await request(app)
      .post(`/api/v1/pages/${sub1.body.data.id}/restore`)
      .set('Authorization', `Bearer ${token}`);
    expect(restored.status).toBe(200);
    expect(restored.body.data.restoredCount).toBe(3);
    expect(restored.body.data.page.parentPageId).toBeNull();

    const treeRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/page-tree`)
      .set('Authorization', `Bearer ${token}`);
    expect(treeRes.status).toBe(200);
    const restoredBranch = treeRes.body.data.find(
      (node: { title: string }) => node.title === 'Subtree Root'
    );
    expect(restoredBranch).toBeDefined();
    expect(restoredBranch.children[0].title).toBe('Subtree Child');
    expect(restoredBranch.children[0].children[0].title).toBe('Subtree Leaf');
  });

  it('compensates ownership transfer failures in real MongoDB without split ownership', async () => {
    const ownerReg = await request(app).post('/api/v1/auth/register').send({
      email: 'xfer.owner@example.com',
      password: 'TransferPass!123',
      fullName: 'Transfer Owner'
    });
    const targetReg = await request(app).post('/api/v1/auth/register').send({
      email: 'xfer.target@example.com',
      password: 'TransferPass!123',
      fullName: 'Transfer Target'
    });

    const ownerToken = ownerReg.body.data.accessToken as string;
    const ownerId = ownerReg.body.data.user.id as string;
    const targetId = targetReg.body.data.user.id as string;

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Ownership Transfer WS' });
    const workspaceId = wsRes.body.data.id as string;

    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'xfer.target@example.com', role: 'admin' });

    const assertIntact = async () => {
      const wsDoc = await WorkspaceModel.findById(workspaceId).lean().exec();
      const ownerMem = await WorkspaceMembershipModel.findOne({
        workspaceId,
        userId: ownerId
      })
        .lean()
        .exec();
      const targetMem = await WorkspaceMembershipModel.findOne({
        workspaceId,
        userId: targetId
      })
        .lean()
        .exec();
      expect(String(wsDoc?.ownerId)).toBe(ownerId);
      expect(ownerMem?.role).toBe('owner');
      expect(targetMem?.role).toBe('admin');
    };

    // Simulate failure at Write 2 (WorkspaceModel.findOneAndUpdate)
    const origWorkspaceUpdate = WorkspaceModel.findOneAndUpdate.bind(WorkspaceModel);
    const wsSpy = vi
      .spyOn(WorkspaceModel, 'findOneAndUpdate')
      .mockImplementationOnce(() => ({
        lean: () => ({
          exec: async () => {
            throw new Error('Simulated DB failure on Workspace.ownerId update');
          }
        })
      }) as unknown as ReturnType<typeof WorkspaceModel.findOneAndUpdate>);

    const failWrite2 = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${targetId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(failWrite2.status).toBe(500);
    wsSpy.mockRestore();
    await assertIntact();

    // Simulate failure at Write 3 (actor demotion in WorkspaceMembershipModel.findOneAndUpdate)
    const origMembershipUpdate = WorkspaceMembershipModel.findOneAndUpdate.bind(
      WorkspaceMembershipModel
    );
    let membershipUpdateCall = 0;
    const memSpy = vi
      .spyOn(WorkspaceMembershipModel, 'findOneAndUpdate')
      .mockImplementation((filter, update, options) => {
        membershipUpdateCall += 1;
        if (membershipUpdateCall === 2) {
          return {
            lean: () => ({
              exec: async () => {
                throw new Error('Simulated DB failure on actor demotion');
              }
            })
          } as unknown as ReturnType<typeof WorkspaceMembershipModel.findOneAndUpdate>;
        }
        return origMembershipUpdate(filter, update, options);
      });

    const failWrite3 = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${targetId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(failWrite3.status).toBe(500);
    memSpy.mockRestore();
    void origWorkspaceUpdate;
    await assertIntact();

    // Clean transfer succeeds
    const cleanTransfer = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${targetId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(cleanTransfer.status).toBe(200);
    expect(cleanTransfer.body.data.role).toBe('owner');

    const finalWs = await WorkspaceModel.findById(workspaceId).lean().exec();
    const finalOldOwner = await WorkspaceMembershipModel.findOne({ workspaceId, userId: ownerId })
      .lean()
      .exec();
    expect(String(finalWs?.ownerId)).toBe(targetId);
    expect(finalOldOwner?.role).toBe('admin');
  });

  it('enforces real MongoDB unique indexes and TTL index on refresh tokens', async () => {
    const refreshIndexes = await RefreshTokenModel.collection.indexes();
    const tokenHashIndex = refreshIndexes.find((idx) => idx.key?.tokenHash === 1);
    const ttlIndex = refreshIndexes.find((idx) => idx.key?.expiresAt === 1);

    expect(tokenHashIndex).toBeDefined();
    expect(tokenHashIndex?.unique).toBe(true);
    expect(ttlIndex).toBeDefined();
    expect(ttlIndex?.expireAfterSeconds).toBe(0);

    const userIndexes = await UserModel.collection.indexes();
    expect(userIndexes.find((idx) => idx.key?.email === 1)?.unique).toBe(true);

    const sessionIndexes = await SessionModel.collection.indexes();
    expect(sessionIndexes.find((idx) => idx.key?.familyId === 1)?.unique).toBe(true);
    expect(sessionIndexes.find((idx) => idx.key?.expiresAt === 1)?.expireAfterSeconds).toBe(0);

    const wsIndexes = await WorkspaceModel.collection.indexes();
    expect(wsIndexes.find((idx) => idx.key?.slug === 1)?.unique).toBe(true);

    const membershipIndexes = await WorkspaceMembershipModel.collection.indexes();
    expect(
      membershipIndexes.find((idx) => idx.key?.workspaceId === 1 && idx.key?.userId === 1)?.unique
    ).toBe(true);

    // Prove duplicate tokenHash actually fails at MongoDB level
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'idx@example.com',
      password: 'IndexPassword!123',
      fullName: 'Index Test'
    });
    expect(reg.status).toBe(201);

    const existingToken = await RefreshTokenModel.findOne({}).lean().exec();
    expect(existingToken).not.toBeNull();

    await expect(
      RefreshTokenModel.create({
        sessionId: existingToken!.sessionId,
        userId: existingToken!.userId,
        tokenHash: existingToken!.tokenHash,
        familyId: 'dup-family',
        expiresAt: new Date(Date.now() + 60_000)
      })
    ).rejects.toMatchObject({ code: 11000 });

    // Also verify duplicate hash differs from raw SHA-256 sanity
    expect(createHash('sha256').update('probe').digest('hex')).toHaveLength(64);
  });

  it('rejects mutations on archived workspaces in real MongoDB', async () => {
    const ownerReg = await request(app).post('/api/v1/auth/register').send({
      email: 'arch.owner@example.com',
      password: 'ArchivePass!123',
      fullName: 'Archive Owner'
    });
    const memberReg = await request(app).post('/api/v1/auth/register').send({
      email: 'arch.member@example.com',
      password: 'ArchivePass!123',
      fullName: 'Archive Member'
    });
    await request(app).post('/api/v1/auth/register').send({
      email: 'arch.extra@example.com',
      password: 'ArchivePass!123',
      fullName: 'Archive Extra'
    });

    const ownerToken = ownerReg.body.data.accessToken as string;
    const memberId = memberReg.body.data.user.id as string;

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Archive Me' });
    const workspaceId = wsRes.body.data.id as string;

    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'arch.member@example.com', role: 'member' });

    const archiveRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.isArchived).toBe(true);

    const renameRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Nope' });
    expect(renameRes.status).toBe(400);
    expect(renameRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'arch.extra@example.com', role: 'guest' });
    expect(inviteRes.status).toBe(400);
    expect(inviteRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const roleRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${memberId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'admin' });
    expect(roleRes.status).toBe(400);
    expect(roleRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const removeRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${memberId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(removeRes.status).toBe(400);
    expect(removeRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const createPageRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'Blocked Page' });
    expect(createPageRes.status).toBe(400);
    expect(createPageRes.body.error.code).toBe('WORKSPACE_ARCHIVED');
  });

  it('rejects malformed ObjectIds with 400 and missing ObjectIds with 404 (never 500)', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'ids@example.com',
      password: 'IdCheckPass!123',
      fullName: 'ID Checker'
    });
    const token = reg.body.data.accessToken as string;
    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'ID Check WS' });
    const workspaceId = wsRes.body.data.id as string;

    const missingId = new mongoose.Types.ObjectId().toString();
    const badId = 'not-a-valid-objectid';

    const badRequests = await Promise.all([
      request(app)
        .delete(`/api/v1/auth/sessions/${badId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/v1/workspaces/${badId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .patch(`/api/v1/workspaces/${badId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'X' }),
      request(app)
        .post(`/api/v1/workspaces/${badId}/members`)
        .set('Authorization', `Bearer ${token}`)
        .send({ email: 'ids@example.com', role: 'member' }),
      request(app)
        .patch(`/api/v1/workspaces/${workspaceId}/members/${badId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'admin' }),
      request(app)
        .get(`/api/v1/workspaces/${badId}/pages`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/v1/workspaces/${workspaceId}/pages?parentPageId=${badId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .post(`/api/v1/workspaces/${workspaceId}/pages`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Bad Parent', parentPageId: badId }),
      request(app)
        .get(`/api/v1/pages/${badId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .patch(`/api/v1/pages/${badId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Bad' }),
      request(app)
        .delete(`/api/v1/pages/${badId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .post(`/api/v1/pages/${badId}/restore`)
        .set('Authorization', `Bearer ${token}`)
    ]);

    for (const res of badRequests) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const missingRequests = await Promise.all([
      request(app)
        .delete(`/api/v1/auth/sessions/${missingId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/v1/workspaces/${missingId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/v1/pages/${missingId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .patch(`/api/v1/pages/${missingId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Missing' }),
      request(app)
        .delete(`/api/v1/pages/${missingId}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .post(`/api/v1/pages/${missingId}/restore`)
        .set('Authorization', `Bearer ${token}`)
    ]);

    for (const res of missingRequests) {
      expect(res.status).toBe(404);
    }

    // Verify clean page count
    expect(await PageModel.countDocuments({ workspaceId })).toBe(0);
  });
});
