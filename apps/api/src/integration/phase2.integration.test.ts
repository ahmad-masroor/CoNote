import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BlockBatchReceiptModel } from '../modules/blocks/blockBatchReceipt.model.js';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import { CommentModel } from '../modules/comments/comments.model.js';
import { NotificationModel } from '../modules/notifications/notifications.model.js';
import { PageModel } from '../modules/pages/pages.model.js';
import { createRealtimeGateway, type RealtimeGateway } from '../modules/realtime/socket.server.js';
import { ShareLinkModel } from '../modules/sharing/sharing.model.js';
import { purgeExpiredTrash } from '../modules/trash/trash.service.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
import {
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase
} from './testDb.js';

function waitForEvent<T = Record<string, unknown>>(
  socket: ClientSocket,
  eventName: string,
  timeoutMs = 3000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, onEvent);
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(eventName, onEvent);
  });
}

function connectSocket(baseUrl: string, token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token }
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.disconnect();
      reject(err);
    });
  });
}

describe('Phase 2 sharing, duplication, and trash integration', () => {
  let app: Application;
  let httpServer: http.Server;
  let gateway: RealtimeGateway;
  let baseUrl: string;
  const openClients: ClientSocket[] = [];

  beforeAll(async () => {
    await connectTestDatabase();
    const { createApp } = await import('../app.js');
    app = createApp();
    httpServer = http.createServer(app);
    gateway = createRealtimeGateway(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const address = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterEach(() => {
    while (openClients.length > 0) {
      const socket = openClients.pop();
      if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
      }
    }
  });

  afterAll(async () => {
    await gateway.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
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

  async function createPage(token: string, workspaceId: string, title: string, parentPageId?: string) {
    const res = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title, ...(parentPageId ? { parentPageId } : {}) });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  async function createBlock(token: string, pageId: string, content: string) {
    const res = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'paragraph', content });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  it('exposes page access, keeps share links read-only, rate-limits token lookups, and duplicates pages', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspace();
    const outsider = await registerUser('p2.outsider@example.com', 'Outsider Four');
    const outsiderWorkspaceRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ name: 'Outsider Workspace' });
    const outsiderWorkspaceId = outsiderWorkspaceRes.body.data.id as string;

    const blockId = await createBlock(owner.token, pageId, 'Shared block content');

    // Share access endpoint is admin/owner only.
    for (const [token, expected] of [
      [member.token, 403],
      [guest.token, 403],
      [outsider.token, 403]
    ] as const) {
      const response = await request(app)
        .get(`/api/v1/pages/${pageId}/access`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(expected);
    }

    const ownerSocket = await connectSocket(baseUrl, owner.token);
    openClients.push(ownerSocket);
    await ownerSocket.emitWithAck('client:join_workspace', { workspaceId });
    const shareEventPromise = waitForEvent<{ workspaceId: string; pageId: string }>(
      ownerSocket,
      'server:share_links_updated'
    );

    const createLink = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permission: 'edit', isPublic: true });
    expect(createLink.status).toBe(201);
    expect((await shareEventPromise).pageId).toBe(pageId);
    const publicToken = createLink.body.data.token as string;

    const access = await request(app)
      .get(`/api/v1/pages/${pageId}/access`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(access.status).toBe(200);
    expect(access.body.data.pageId).toBe(pageId);
    expect(access.body.data.members).toHaveLength(3);
    expect(access.body.data.members.map((m: { role: string }) => m.role).sort()).toEqual([
      'guest',
      'member',
      'owner'
    ]);
    expect(access.body.data.shareLinks).toHaveLength(1);
    expect(access.body.data.shareLinks[0].permission).toBe('edit');

    // Reserved permission values still never grant anonymous/non-member writes.
    const anonymousRead = await request(app).get(`/api/v1/share-links/${publicToken}`);
    expect(anonymousRead.status).toBe(200);
    const anonymousComment = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .send({ content: 'Anonymous write should fail' });
    expect(anonymousComment.status).toBe(401);
    const outsiderComment = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ content: 'Cross-workspace write should fail' });
    expect(outsiderComment.status).toBe(403);

    // Dedicated share-token limiter.
    const express = (await import('express')).default;
    const { errorHandler } = await import('../middleware/errorHandler.js');
    const { createShareLinksRouter } = await import('../modules/sharing/sharing.router.js');
    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.use(
      '/api/v1/share-links',
      createShareLinksRouter({ tokenMax: 2, tokenWindowMs: 60_000 })
    );
    limitedApp.use(errorHandler);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ok = await request(limitedApp).get(`/api/v1/share-links/${publicToken}`);
      expect(ok.status).toBe(200);
    }
    const limited = await request(limitedApp).get(`/api/v1/share-links/${publicToken}`);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // Duplicate page without and with children.
    const childPageId = await createPage(owner.token, workspaceId, 'Handbook Child', pageId);
    await createBlock(owner.token, childPageId, 'Child block content');
    const duplicateOne = await request(app)
      .post(`/api/v1/pages/${pageId}/duplicate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ includeChildren: false });
    expect(duplicateOne.status).toBe(201);
    expect(duplicateOne.body.data.page.title).toBe('Root Page (copy)');
    expect(duplicateOne.body.data.pagesCreated).toBe(1);
    expect(duplicateOne.body.data.blocksCreated).toBe(1);
    const copyOneBlocks = await request(app)
      .get(`/api/v1/pages/${duplicateOne.body.data.page.id}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(copyOneBlocks.body.data).toHaveLength(1);

    const duplicateAll = await request(app)
      .post(`/api/v1/pages/${pageId}/duplicate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ includeChildren: true });
    expect(duplicateAll.status).toBe(201);
    expect(duplicateAll.body.data.pagesCreated).toBe(2);
    expect(duplicateAll.body.data.blocksCreated).toBe(2);
    const tree = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/page-tree`)
      .set('Authorization', `Bearer ${owner.token}`);
    const copiedRootWithChildren = tree.body.data.find(
      (node: { id: string; children: unknown[] }) =>
        node.id === duplicateAll.body.data.page.id && node.children.length === 1
    );
    expect(copiedRootWithChildren).toBeDefined();

    const guestDuplicate = await request(app)
      .post(`/api/v1/pages/${pageId}/duplicate`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ includeChildren: false });
    expect(guestDuplicate.status).toBe(403);
    const outsiderDuplicate = await request(app)
      .post(`/api/v1/pages/${pageId}/duplicate`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ includeChildren: false });
    expect(outsiderDuplicate.status).toBe(403);

    // Depth limit: duplicate a 2-level subtree under a depth-8 page.
    const chain: string[] = [];
    let previous: string | undefined;
    for (let depth = 1; depth <= 8; depth += 1) {
      const id = await createPage(owner.token, workspaceId, `Depth ${depth}`, previous);
      chain.push(id);
      previous = id;
    }
    const duplicateTooDeep = await request(app)
      .post(`/api/v1/pages/${chain[6]}/duplicate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ includeChildren: true, parentPageId: chain[7] });
    expect(duplicateTooDeep.status).toBe(400);
    expect(duplicateTooDeep.body.error.code).toBe('MAX_PAGE_DEPTH_EXCEEDED');

    // Block size limit.
    const hugePageId = await createPage(owner.token, workspaceId, 'Huge Page');
    await BlockModel.insertMany(
      Array.from({ length: 2001 }, (_, index) => ({
        _id: crypto.randomUUID(),
        pageId: hugePageId,
        workspaceId,
        type: 'paragraph',
        content: '',
        properties: {},
        orderKey: `k${index.toString(36).padStart(4, '0')}`,
        version: 1,
        isDeleted: false,
        deletedAt: null,
        createdBy: owner.user.id,
        updatedBy: owner.user.id
      }))
    );
    const duplicateTooLarge = await request(app)
      .post(`/api/v1/pages/${hugePageId}/duplicate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ includeChildren: false });
    expect(duplicateTooLarge.status).toBe(400);
    expect(duplicateTooLarge.body.error.code).toBe('DUPLICATE_LIMIT_EXCEEDED');

    // Duplicate a shared page into another workspace.
    const noAuthDuplicate = await request(app)
      .post(`/api/v1/share-links/${publicToken}/duplicate`)
      .send({ workspaceId: outsiderWorkspaceId });
    expect(noAuthDuplicate.status).toBe(401);

    const sharedDuplicate = await request(app)
      .post(`/api/v1/share-links/${publicToken}/duplicate`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ workspaceId: outsiderWorkspaceId });
    expect(sharedDuplicate.status).toBe(201);
    expect(sharedDuplicate.body.data.page.workspaceId).toBe(outsiderWorkspaceId);
    expect(sharedDuplicate.body.data.blocksCreated).toBe(1);
    const outsiderBlocks = await request(app)
      .get(`/api/v1/pages/${sharedDuplicate.body.data.page.id}/blocks`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderBlocks.body.data).toHaveLength(1);
    expect(outsiderBlocks.body.data[0].content).toBe('Shared block content');

    // Private link requires membership; expired link returns 410 for duplicate.
    const privateLink = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permission: 'view', isPublic: false });
    const privateToken = privateLink.body.data.token as string;
    const outsiderPrivateDuplicate = await request(app)
      .post(`/api/v1/share-links/${privateToken}/duplicate`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ workspaceId: outsiderWorkspaceId });
    expect(outsiderPrivateDuplicate.status).toBe(403);

    const expiringLink = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        permission: 'view',
        isPublic: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString()
      });
    const expiringToken = expiringLink.body.data.token as string;
    await ShareLinkModel.collection.updateOne(
      { token: expiringToken },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } }
    );
    const expiredDuplicate = await request(app)
      .post(`/api/v1/share-links/${expiringToken}/duplicate`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ workspaceId: outsiderWorkspaceId });
    expect(expiredDuplicate.status).toBe(410);
    expect(expiredDuplicate.body.error.code).toBe('SHARE_LINK_EXPIRED');
  });

  it('lists, restores, permanently deletes, and empties trash with permission checks and cascade', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspace();
    const outsider = await registerUser('p2.trash.outsider@example.com', 'Trash Outsider');

    const childId = await createPage(owner.token, workspaceId, 'Trash Child', pageId);
    const blockId = await createBlock(owner.token, pageId, 'Trashable block');
    await createBlock(owner.token, childId, 'Child trashable block');

    const commentRes = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'A comment on trashable block', mentions: [owner.user.id] });
    expect(commentRes.status).toBe(201);
    const versionRes = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Before trash' });
    expect(versionRes.status).toBe(201);
    const shareRes = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permission: 'view', isPublic: true });
    expect(shareRes.status).toBe(201);

    const softDelete = await request(app)
      .delete(`/api/v1/pages/${pageId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(softDelete.status).toBe(200);

    const trashList = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(trashList.status).toBe(200);
    expect(trashList.body.data).toHaveLength(1);
    expect(trashList.body.data[0].id).toBe(pageId);
    expect(trashList.body.data[0].descendantCount).toBe(1);

    const trashSearch = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash?q=does-not-exist`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(trashSearch.status).toBe(200);
    expect(trashSearch.body.data).toHaveLength(0);

    const guestList = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(guestList.status).toBe(200);
    const outsiderList = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderList.status).toBe(403);

    // Member can restore via the existing restore endpoint.
    const memberRestore = await request(app)
      .post(`/api/v1/pages/${pageId}/restore`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(memberRestore.status).toBe(200);
    const afterRestore = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(afterRestore.body.data).toHaveLength(0);

    // Trash again for permanent-delete checks.
    await request(app)
      .delete(`/api/v1/pages/${pageId}`)
      .set('Authorization', `Bearer ${owner.token}`);

    for (const token of [member.token, guest.token, outsider.token]) {
      const forbidden = await request(app)
        .delete(`/api/v1/pages/${pageId}/permanent`)
        .set('Authorization', `Bearer ${token}`);
      expect(forbidden.status).toBe(403);
    }

    const memberSocket = await connectSocket(baseUrl, member.token);
    openClients.push(memberSocket);
    await memberSocket.emitWithAck('client:join_workspace', { workspaceId });
    const trashEventPromise = waitForEvent<{ workspaceId: string }>(
      memberSocket,
      'server:trash_updated'
    );

    const permanent = await request(app)
      .delete(`/api/v1/pages/${pageId}/permanent`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(permanent.status).toBe(200);
    expect(permanent.body.data.deleted).toBe(true);
    expect(permanent.body.data.deletedPages).toBe(2);
    expect((await trashEventPromise).workspaceId).toBe(workspaceId);

    expect(await PageModel.countDocuments({ _id: { $in: [pageId, childId] } }).exec()).toBe(0);
    expect(await BlockModel.countDocuments({ pageId: { $in: [pageId, childId] } }).exec()).toBe(0);
    expect(await CommentModel.countDocuments({ pageId }).exec()).toBe(0);
    expect(await ShareLinkModel.countDocuments({ pageId }).exec()).toBe(0);
    expect(await VersionSnapshotModel.countDocuments({ pageId }).exec()).toBe(0);
    expect(await NotificationModel.countDocuments({ pageId }).exec()).toBe(0);
    expect(await BlockBatchReceiptModel.countDocuments({ pageId }).exec()).toBe(0);

    // Empty trash: member forbidden, owner allowed, idempotent on repeat.
    const first = await createPage(owner.token, workspaceId, 'Trash me one');
    const second = await createPage(owner.token, workspaceId, 'Trash me two');
    await request(app).delete(`/api/v1/pages/${first}`).set('Authorization', `Bearer ${owner.token}`);
    await request(app).delete(`/api/v1/pages/${second}`).set('Authorization', `Bearer ${owner.token}`);

    const memberEmpty = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(memberEmpty.status).toBe(403);

    const ownerEmpty = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(ownerEmpty.status).toBe(200);
    expect(ownerEmpty.body.data.deletedPages).toBe(2);
    expect(ownerEmpty.body.data.hasMore).toBe(false);

    const repeatEmpty = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(repeatEmpty.status).toBe(200);
    expect(repeatEmpty.body.data.deletedPages).toBe(0);
  });

  it('lazily purges expired trash in bounded idempotent batches', async () => {
    const { owner, workspaceId } = await setupWorkspace();
    const workspaceObjectId = new Types.ObjectId(workspaceId);
    const ownerObjectId = new Types.ObjectId(owner.user.id);
    const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);

    await PageModel.collection.insertMany(
      Array.from({ length: 220 }, (_, index) => ({
        _id: new Types.ObjectId(),
        workspaceId: workspaceObjectId,
        parentPageId: null,
        title: `Expired trash ${index}`,
        icon: null,
        coverUrl: null,
        orderIndex: index,
        isDeleted: true,
        deletedAt: oldDate,
        createdBy: ownerObjectId,
        createdAt: oldDate,
        updatedAt: oldDate
      }))
    );

    const firstBatchRun = await purgeExpiredTrash(workspaceId);
    expect(firstBatchRun.deletedPages).toBe(200);
    expect(firstBatchRun.hasMore).toBe(true);

    const secondBatchRun = await purgeExpiredTrash(workspaceId);
    expect(secondBatchRun.deletedPages).toBe(20);
    expect(secondBatchRun.hasMore).toBe(false);

    const idempotentRun = await purgeExpiredTrash(workspaceId);
    expect(idempotentRun.deletedPages).toBe(0);
    expect(idempotentRun.hasMore).toBe(false);

    // GET trash also triggers lazy purge for a single newly expired root.
    const expiredPageId = new Types.ObjectId();
    await PageModel.collection.insertMany([
      {
        _id: expiredPageId,
        workspaceId: workspaceObjectId,
        parentPageId: null,
        title: 'Lazy purge on list',
        icon: null,
        coverUrl: null,
        orderIndex: 999,
        isDeleted: true,
        deletedAt: oldDate,
        createdBy: ownerObjectId,
        createdAt: oldDate,
        updatedAt: oldDate
      }
    ]);
    const trash = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/trash`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(trash.status).toBe(200);
    expect(trash.body.data).toHaveLength(0);
    expect(await PageModel.findById(expiredPageId).lean().exec()).toBeNull();
  });
});
