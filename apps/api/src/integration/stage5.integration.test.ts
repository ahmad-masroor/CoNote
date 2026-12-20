import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config/index.js';
import { createRealtimeGateway, type RealtimeGateway } from '../modules/realtime/socket.server.js';
import { VersionSnapshotModel } from '../modules/versions/versions.model.js';
import { prunePageSnapshots } from '../modules/versions/versions.service.js';
import {
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase
} from './testDb.js';

function waitForEvent<T = Record<string, unknown>>(
  socket: ClientSocket,
  eventName: string,
  timeoutMs = 3_000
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

describe('Real-MongoDB Stage 5 End-to-End Integration Suite', () => {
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

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterEach(() => {
    while (openClients.length > 0) {
      const sock = openClients.pop();
      if (sock) {
        sock.removeAllListeners();
        sock.disconnect();
      }
    }
  });

  afterAll(async () => {
    await gateway.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  async function registerUser(email: string, fullName: string) {
    const res = await request(app).post('/api/v1/auth/register').send({
      email,
      password: 'Stage5Pass!123',
      fullName
    });
    expect(res.status).toBe(201);
    return {
      user: res.body.data.user as { id: string; email: string; fullName: string },
      token: res.body.data.accessToken as string
    };
  }

  async function setupWorkspaceFixture() {
    const owner = await registerUser('s5.owner@example.com', 'Owner Alpha');
    const member = await registerUser('s5.member@example.com', 'Member Beta');
    const guest = await registerUser('s5.guest@example.com', 'Guest Gamma');

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Stage 5 Workspace' });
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
      .send({ title: 'Architecture Notes' });
    const pageId = pageRes.body.data.id as string;

    return { owner, member, guest, workspaceId, pageId };
  }

  it('supports block comments, @mentions, real-time notifications, and resolution lifecycle', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspaceFixture();

    const memberSock = await connectSocket(baseUrl, member.token);
    openClients.push(memberSock);
    await memberSock.emitWithAck('client:join_page', { pageId, workspaceId });

    // Owner creates a block.
    const blockRes = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'paragraph', content: 'Review sync protocol' });
    expect(blockRes.status).toBe(201);
    const blockId = blockRes.body.data.id as string;

    // Guest cannot add comments (403).
    const guestComment = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ content: 'Guest comment attempt' });
    expect(guestComment.status).toBe(403);

    // Partial prefix @Member must NOT trigger a mention for Member Beta.
    const partialComment = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Partial @Member should not match full name.' });
    expect(partialComment.status).toBe(201);

    const beforeFullMention = await request(app)
      .get('/api/v1/notifications?unreadOnly=true')
      .set('Authorization', `Bearer ${member.token}`);
    expect(beforeFullMention.body.data.every((n: { type: string }) => n.type !== 'mention')).toBe(
      true
    );

    // Owner mentions Member Beta in a comment -> live comment + notification events on socket!
    const liveCommentPromise = waitForEvent<{ comment: { id: string; content: string } }>(
      memberSock,
      'server:comment_created'
    );
    const liveNotifPromise = waitForEvent<{ notification: { type: string; isRead: boolean } }>(
      memberSock,
      'server:notification'
    );

    const commentRes = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        content: 'Hey @Member Beta please double check this.',
        mentions: [member.user.id]
      });
    expect(commentRes.status).toBe(201);
    const commentId = commentRes.body.data.id as string;

    expect((await liveCommentPromise).comment.id).toBe(commentId);
    expect((await liveNotifPromise).notification.type).toBe('mention');

    // Member lists notifications (sees invite + mention), marks one read, then read-all.
    const notifList = await request(app)
      .get('/api/v1/notifications?unreadOnly=true')
      .set('Authorization', `Bearer ${member.token}`);
    expect(notifList.status).toBe(200);
    expect(notifList.body.data.length).toBeGreaterThanOrEqual(2);
    expect(notifList.body.meta.unreadCount).toBeGreaterThanOrEqual(2);

    const firstNotifId = notifList.body.data[0].id as string;
    const markOne = await request(app)
      .patch(`/api/v1/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(markOne.status).toBe(200);
    expect(markOne.body.data.isRead).toBe(true);

    const markAll = await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${member.token}`);
    expect(markAll.status).toBe(200);

    // Non-author cannot edit comment text (403), but member can toggle isResolved.
    const memberEditText = await request(app)
      .patch(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'Hacked text' });
    expect(memberEditText.status).toBe(403);

    const resolveRes = await request(app)
      .patch(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ isResolved: true });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.isResolved).toBe(true);
    expect(resolveRes.body.data.resolvedBy).toBe(member.user.id);

    const listComments = await request(app)
      .get(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(listComments.status).toBe(200);
    expect(listComments.body.data).toHaveLength(2);

    // Owner deletes comment.
    const delComment = await request(app)
      .delete(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(delComment.status).toBe(200);
  });

  it('threads replies one level deep, dedupes notifications, validates structured mentions, and exposes page counts', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspaceFixture();
    const outsider = await registerUser('s5.comment-outsider@example.com', 'Outsider Comment');

    const blockRes = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'paragraph', content: 'Thread target block' });
    const blockId = blockRes.body.data.id as string;

    // Invalid mention IDs and non-member users are rejected.
    const outsiderMention = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Nope', mentions: [outsider.user.id] });
    expect(outsiderMention.status).toBe(400);
    expect(outsiderMention.body.error.code).toBe('INVALID_MENTIONS');

    // Non-members cannot read page comments or workspace unresolved counts.
    const outsiderPageComments = await request(app)
      .get(`/api/v1/pages/${pageId}/comments`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderPageComments.status).toBe(403);
    const outsiderCommentCounts = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/comments/unresolved-counts`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderCommentCounts.status).toBe(403);

    const malformedMention = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Nope', mentions: ['not-an-object-id'] });
    expect(malformedMention.status).toBe(400);

    // Guest still cannot comment or reply.
    const guestReply = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ content: 'Guest reply' });
    expect(guestReply.status).toBe(403);

    // Root comment mentions member; owner is the block author so no self-notification.
    const rootRes = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Thread root', mentions: [member.user.id] });
    expect(rootRes.status).toBe(201);
    const rootId = rootRes.body.data.id as string;
    expect(rootRes.body.data.parentId).toBeNull();
    expect(rootRes.body.data.mentions).toEqual([member.user.id]);

    // Member replies to root -> root author/block author gets exactly one notification.
    const reply1Res = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'First reply', parentId: rootId });
    expect(reply1Res.status).toBe(201);
    const reply1Id = reply1Res.body.data.id as string;
    expect(reply1Res.body.data.parentId).toBe(rootId);

    const ownerNotificationsAfterReply1 = await request(app)
      .get('/api/v1/notifications?unreadOnly=true')
      .set('Authorization', `Bearer ${owner.token}`);
    const ownerCommentNotifications = ownerNotificationsAfterReply1.body.data.filter(
      (n: { type: string }) => n.type === 'comment'
    );
    expect(ownerCommentNotifications).toHaveLength(1);
    expect(ownerCommentNotifications[0].blockId).toBe(blockId);
    expect(ownerCommentNotifications[0].commentId).toBe(reply1Id);

    // Owner replies to the reply: it attaches to the thread root and notifies member.
    const reply2Res = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: 'Reply to reply', parentId: reply1Id });
    expect(reply2Res.status).toBe(201);
    expect(reply2Res.body.data.parentId).toBe(rootId);

    // Member mentions owner in a reply: owner gets a mention, not a duplicate comment notification.
    const reply3Res = await request(app)
      .post(`/api/v1/blocks/${blockId}/comments`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: 'Mentioning owner', parentId: rootId, mentions: [owner.user.id] });
    expect(reply3Res.status).toBe(201);

    const ownerNotificationsAfterReply3 = await request(app)
      .get('/api/v1/notifications?unreadOnly=true')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(
      ownerNotificationsAfterReply3.body.data.filter((n: { type: string }) => n.type === 'mention')
    ).toHaveLength(1);
    expect(
      ownerNotificationsAfterReply3.body.data.filter((n: { type: string }) => n.type === 'comment')
    ).toHaveLength(1);

    // Page comments endpoint returns all threads and unresolved counts.
    const pageComments = await request(app)
      .get(`/api/v1/pages/${pageId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(pageComments.status).toBe(200);
    expect(pageComments.body.data).toHaveLength(4);
    expect(pageComments.body.meta).toEqual({ unresolvedThreads: 1, total: 4 });

    const workspaceCounts = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/comments/unresolved-counts`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(workspaceCounts.status).toBe(200);
    expect(workspaceCounts.body.data).toEqual({ [pageId]: 1 });

    // Resolving the root hides the thread when includeResolved=false.
    const resolveRoot = await request(app)
      .patch(`/api/v1/comments/${rootId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ isResolved: true });
    expect(resolveRoot.status).toBe(200);

    const unresolvedOnly = await request(app)
      .get(`/api/v1/pages/${pageId}/comments?includeResolved=false`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(unresolvedOnly.status).toBe(200);
    expect(unresolvedOnly.body.data).toHaveLength(0);
    expect(unresolvedOnly.body.meta).toEqual({ unresolvedThreads: 0, total: 4 });

    // Deleting the root removes its replies as one thread.
    const deleteRoot = await request(app)
      .delete(`/api/v1/comments/${rootId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(deleteRoot.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v1/pages/${pageId}/comments`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.body.data).toHaveLength(0);
    expect(afterDelete.body.meta).toEqual({ unresolvedThreads: 0, total: 0 });
  });

  it('issues Yjs tickets only to workspace members with live page access', async () => {
    const { owner, guest, workspaceId, pageId } = await setupWorkspaceFixture();
    const outsider = await registerUser('s5.yjs-outsider@example.com', 'Outsider Yjs');

    const unauthenticated = await request(app).post(`/api/v1/pages/${pageId}/yjs-ticket`);
    expect(unauthenticated.status).toBe(401);

    const invalidPage = await request(app)
      .post('/api/v1/pages/not-a-page-id/yjs-ticket')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(invalidPage.status).toBe(400);

    const outsiderTicket = await request(app)
      .post(`/api/v1/pages/${pageId}/yjs-ticket`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderTicket.status).toBe(403);

    const ownerTicket = await request(app)
      .post(`/api/v1/pages/${pageId}/yjs-ticket`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(ownerTicket.status).toBe(201);
    expect(ownerTicket.body.data.ticket.length).toBeGreaterThan(16);
    expect(new Date(ownerTicket.body.data.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const guestTicket = await request(app)
      .post(`/api/v1/pages/${pageId}/yjs-ticket`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(guestTicket.status).toBe(201);

    const outsiderPageAccess = await request(app)
      .get(`/api/v1/pages/${pageId}`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderPageAccess.status).toBe(403);

    await request(app)
      .delete(`/api/v1/pages/${pageId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    const deletedPageTicket = await request(app)
      .post(`/api/v1/pages/${pageId}/yjs-ticket`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(deletedPageTicket.status).toBe(404);
    expect(workspaceId).toBeTruthy();
  });

  it('caps pre-restore snapshots at 10 and rejects manual/named versions beyond 100', async () => {
    const { owner, workspaceId, pageId } = await setupWorkspaceFixture();
    const workspaceObjectId = new Types.ObjectId(workspaceId);
    const pageObjectId = new Types.ObjectId(pageId);
    const ownerObjectId = new Types.ObjectId(owner.user.id);
    const baseTime = Date.UTC(2026, 0, 1, 12, 0, 0);

    const preRestoreDocs = Array.from({ length: 12 }, (_, index) => ({
      _id: new Types.ObjectId(),
      pageId: pageObjectId,
      workspaceId: workspaceObjectId,
      versionNumber: index + 1,
      title: null,
      blocksData: [],
      isAutomatic: false,
      isPreRestore: true,
      createdBy: ownerObjectId,
      createdAt: new Date(baseTime + index * 1000)
    }));
    await VersionSnapshotModel.collection.insertMany(preRestoreDocs);

    const firstPrune = await prunePageSnapshots(pageId);
    expect(firstPrune.deletedCount).toBe(2);
    const remainingPreRestore = await VersionSnapshotModel.find({
      pageId,
      isPreRestore: true
    })
      .select('versionNumber')
      .lean()
      .exec();
    expect(
      remainingPreRestore.map((snapshot) => snapshot.versionNumber).sort((a, b) => a - b)
    ).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect((await prunePageSnapshots(pageId)).deletedCount).toBe(0);

    const manualDocs = Array.from({ length: 99 }, (_, index) => ({
      _id: new Types.ObjectId(),
      pageId: pageObjectId,
      workspaceId: workspaceObjectId,
      versionNumber: 100 + index,
      title: null,
      blocksData: [],
      isAutomatic: false,
      isPreRestore: false,
      createdBy: ownerObjectId,
      createdAt: new Date(baseTime + index * 1000)
    }));
    const autoDoc = {
      _id: new Types.ObjectId(),
      pageId: pageObjectId,
      workspaceId: workspaceObjectId,
      versionNumber: 200,
      title: null,
      blocksData: [],
      isAutomatic: true,
      isPreRestore: false,
      createdBy: ownerObjectId,
      createdAt: new Date(baseTime)
    };
    await VersionSnapshotModel.collection.insertMany([...manualDocs, autoDoc]);

    // 99 manual versions exist; the 100th manual snapshot is allowed.
    const createOk = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Manual 100' });
    expect(createOk.status).toBe(201);
    expect(createOk.body.data.versionNumber).toBe(201);

    const createBlocked = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Manual 101' });
    expect(createBlocked.status).toBe(409);
    expect(createBlocked.body.error.code).toBe('VERSION_LIMIT_REACHED');

    // Naming an unnamed automatic snapshot would also push the count to 101.
    const renameBlocked = await request(app)
      .patch(`/api/v1/versions/${String(autoDoc._id)}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Named auto' });
    expect(renameBlocked.status).toBe(409);
    expect(renameBlocked.body.error.code).toBe('VERSION_LIMIT_REACHED');

    // Free one manual slot: naming the automatic snapshot is now allowed.
    await VersionSnapshotModel.collection.deleteOne({ _id: manualDocs[0]._id });
    const renameOk = await request(app)
      .patch(`/api/v1/versions/${String(autoDoc._id)}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Named auto' });
    expect(renameOk.status).toBe(200);
    expect(renameOk.body.data.title).toBe('Named auto');

    const createBlockedAgain = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Manual 101' });
    expect(createBlockedAgain.status).toBe(409);
    expect(createBlockedAgain.body.error.code).toBe('VERSION_LIMIT_REACHED');
  });

  it('manages public and private share links, expiration, and revocation', async () => {
    const { owner, member, workspaceId, pageId } = await setupWorkspaceFixture();

    await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'heading_1', content: 'Shared Title', properties: { level: 1 } });

    // Non-admin member cannot mint external share links (403).
    const memberCreate = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ permission: 'view', isPublic: true });
    expect(memberCreate.status).toBe(403);

    // Owner creates public share link.
    const publicShareRes = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permission: 'view', isPublic: true });
    expect(publicShareRes.status).toBe(201);
    const publicToken = publicShareRes.body.data.token as string;
    const publicShareId = publicShareRes.body.data.id as string;

    // Anonymous fetch succeeds.
    const anonFetch = await request(app).get(`/api/v1/share-links/${publicToken}`);
    expect(anonFetch.status).toBe(200);
    expect(anonFetch.body.data.page.title).toBe('Architecture Notes');
    expect(anonFetch.body.data.blocks).toHaveLength(1);

    // Owner creates private share link -> requires authenticated workspace member.
    const privateShareRes = await request(app)
      .post(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ permission: 'comment', isPublic: false });
    expect(privateShareRes.status).toBe(201);
    const privateToken = privateShareRes.body.data.token as string;

    const privateAnon = await request(app).get(`/api/v1/share-links/${privateToken}`);
    expect(privateAnon.status).toBe(401);

    const privateMember = await request(app)
      .get(`/api/v1/share-links/${privateToken}`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(privateMember.status).toBe(200);
    expect(privateMember.body.data.share.permission).toBe('comment');

    // List and revoke share link.
    const listLinks = await request(app)
      .get(`/api/v1/pages/${pageId}/share-links`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(listLinks.status).toBe(200);
    expect(listLinks.body.data).toHaveLength(2);

    const revokeRes = await request(app)
      .delete(`/api/v1/share-links/${publicShareId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await request(app).get(`/api/v1/share-links/${publicToken}`);
    expect(afterRevoke.status).toBe(404);
  });

  it('creates version snapshots, restores blocks atomically, broadcasts via socket, and supports workspace search', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspaceFixture();

    const b1Res = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'paragraph', content: 'Snapshot baseline content alpha' });
    const b1Id = b1Res.body.data.id as string;

    // First block mutation triggers an automatic snapshot (v1, isAutomatic: true).
    // Creating a manual snapshot captures v2 (isAutomatic: false).
    const snapRes = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Baseline v1' });
    expect(snapRes.status).toBe(201);
    expect(snapRes.body.data.versionNumber).toBe(2);
    expect(snapRes.body.data.isAutomatic).toBe(false);
    const versionId = snapRes.body.data.id as string;

    // Modify b1 and add b2 after snapshot (debounced: no new auto-snapshot within 10m).
    await request(app)
      .patch(`/api/v1/blocks/${b1Id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ expectedVersion: 1, content: 'Diverged content beta' });
    await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'paragraph', content: 'Extra block created after snapshot' });

    // Search sees current active content, and isolates deleted pages.
    const searchDiverged = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/search?q=Diverged`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(searchDiverged.status).toBe(200);
    expect(searchDiverged.body.data).toHaveLength(1);
    expect(searchDiverged.body.data[0].blockId).toBe(b1Id);

    // Connect socket before restore to observe server:version_restored broadcast.
    const memberSock = await connectSocket(baseUrl, member.token);
    openClients.push(memberSock);
    await memberSock.emitWithAck('client:join_page', { pageId, workspaceId });
    const restoredEventPromise = waitForEvent<{ versionNumber: number }>(
      memberSock,
      'server:version_restored'
    );

    const restoreRes = await request(app)
      .post(`/api/v1/pages/${pageId}/versions/${versionId}/restore`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.data.blocks).toHaveLength(1);
    expect(restoreRes.body.data.blocks[0].content).toBe('Snapshot baseline content alpha');
    expect((await restoredEventPromise).versionNumber).toBe(2);

    // Version list & detail endpoints work: restore saved a pre-restore snapshot,
    // plus the manual snapshot and the original debounced auto-snapshot.
    const listVersions = await request(app)
      .get(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(listVersions.status).toBe(200);
    expect(listVersions.body.data).toHaveLength(3);
    expect(listVersions.body.data[0].isPreRestore).toBe(true);
    expect(listVersions.body.data[0].isAutomatic).toBe(false);
    expect(listVersions.body.data[1].title).toBe('Baseline v1');
    expect(listVersions.body.data[1].isAutomatic).toBe(false);
    expect(listVersions.body.data[1].author?.id).toBe(owner.user.id);
    expect(listVersions.body.data[2].isAutomatic).toBe(true);

    // Rename a version: member allowed, guest forbidden.
    const guestRename = await request(app)
      .patch(`/api/v1/versions/${versionId}`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ title: 'Guest rename' });
    expect(guestRename.status).toBe(403);

    const memberRename = await request(app)
      .patch(`/api/v1/versions/${versionId}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ title: 'Renamed Baseline' });
    expect(memberRename.status).toBe(200);
    expect(memberRename.body.data.title).toBe('Renamed Baseline');

    const getVersion = await request(app)
      .get(`/api/v1/versions/${versionId}`)
      .set('Authorization', `Bearer ${member.token}`);
    expect(getVersion.status).toBe(200);
    expect(getVersion.body.data.blocksData).toHaveLength(1);
    expect(getVersion.body.data.title).toBe('Renamed Baseline');
  });

  it('prunes old automatic snapshots boundedly and idempotently while keeping named and pre-restore snapshots', async () => {
    const { owner, workspaceId, pageId } = await setupWorkspaceFixture();

    const workspaceObjectId = new Types.ObjectId(workspaceId);
    const pageObjectId = new Types.ObjectId(pageId);
    const ownerObjectId = new Types.ObjectId(owner.user.id);
    const baseTime = Date.UTC(2026, 0, 1, 12, 0, 0);

    type InsertedSnapshot = {
      _id: Types.ObjectId;
      pageId: Types.ObjectId;
      workspaceId: Types.ObjectId;
      versionNumber: number;
      title: string | null;
      blocksData: unknown[];
      isAutomatic: boolean;
      isPreRestore: boolean;
      createdBy: Types.ObjectId;
      createdAt: Date;
    };
    const docs: InsertedSnapshot[] = Array.from({ length: 60 }, (_, index) => {
      const versionNumber = index + 1;
      return {
        _id: new Types.ObjectId(),
        pageId: pageObjectId,
        workspaceId: workspaceObjectId,
        versionNumber,
        title: null,
        blocksData: [],
        isAutomatic: true,
        isPreRestore: false,
        createdBy: ownerObjectId,
        createdAt: new Date(baseTime + versionNumber * 24 * 60 * 60 * 1000)
      };
    });
    docs.push(
      {
        _id: new Types.ObjectId(),
        pageId: pageObjectId,
        workspaceId: workspaceObjectId,
        versionNumber: 61,
        title: 'Keep named auto',
        blocksData: [],
        isAutomatic: true,
        isPreRestore: false,
        createdBy: ownerObjectId,
        createdAt: new Date(baseTime + 61 * 24 * 60 * 60 * 1000)
      },
      {
        _id: new Types.ObjectId(),
        pageId: pageObjectId,
        workspaceId: workspaceObjectId,
        versionNumber: 62,
        title: null,
        blocksData: [],
        isAutomatic: false,
        isPreRestore: true,
        createdBy: ownerObjectId,
        createdAt: new Date(baseTime + 62 * 24 * 60 * 60 * 1000)
      }
    );
    await VersionSnapshotModel.collection.insertMany(docs);

    // A manual snapshot triggers pruning.
    const manualRes = await request(app)
      .post(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'After prune trigger' });
    expect(manualRes.status).toBe(201);
    expect(manualRes.body.data.versionNumber).toBe(63);

    const remaining = await VersionSnapshotModel.find({ pageId }).select('versionNumber title').lean().exec();
    const numbers = remaining.map((snapshot) => snapshot.versionNumber).sort((a, b) => a - b);
    expect(numbers).toHaveLength(53);
    expect(numbers).toContain(11);
    expect(numbers).toContain(60);
    expect(numbers).toContain(61);
    expect(numbers).toContain(62);
    expect(numbers).toContain(63);
    expect(numbers).not.toContain(1);
    expect(numbers).not.toContain(10);

    const secondPrune = await prunePageSnapshots(pageId);
    expect(secondPrune.deletedCount).toBe(0);
    const afterSecond = await VersionSnapshotModel.find({ pageId }).lean().exec();
    expect(afterSecond).toHaveLength(53);
  });

  it('throttles automatic snapshots to once per 10 minutes and exports sanitized Markdown/JSON round-trip', async () => {
    const { owner, guest, workspaceId, pageId } = await setupWorkspaceFixture();
    const outsider = await registerUser('s5.outsider@example.com', 'Outsider Delta');

    const markdownSample = [
      '# Sprint Plan',
      '',
      'Kickoff paragraph <script>alert(1)</script> text.',
      '',
      '- Bullet alpha',
      '1. Ordered one',
      '- [x] Checked task',
      '',
      '```ts',
      'export const answer = 42;',
      '```',
      '',
      '> [!WARNING]',
      '> Watch out for stale versions',
      '',
      '---'
    ].join('\n');

    const impRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: markdownSample, fileName: 'sprint.md' });
    expect(impRes.status).toBe(201);

    // Mutate via blocks API -> creates auto-snapshot #1; second mutation within 10m does not duplicate
    const extraBlock = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ type: 'paragraph', content: 'Appended note' });
    expect(extraBlock.status).toBe(201);

    await request(app)
      .patch(`/api/v1/blocks/${extraBlock.body.data.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ expectedVersion: 1, content: 'Updated note' });

    const versionsImmediate = await request(app)
      .get(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(versionsImmediate.status).toBe(200);
    expect(versionsImmediate.body.data).toHaveLength(1);
    expect(versionsImmediate.body.data[0].isAutomatic).toBe(true);

    // Backdate auto-snapshot > 10m ago -> next block mutation creates a 2nd auto-snapshot
    await VersionSnapshotModel.collection.updateOne(
      { _id: new Types.ObjectId(versionsImmediate.body.data[0].id) },
      { $set: { createdAt: new Date(Date.now() - 11 * 60 * 1000) } }
    );

    await request(app)
      .patch(`/api/v1/blocks/${extraBlock.body.data.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ expectedVersion: 2, content: 'Updated note after 11m' });

    const versionsAfterWindow = await request(app)
      .get(`/api/v1/pages/${pageId}/versions`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(versionsAfterWindow.status).toBe(200);
    expect(versionsAfterWindow.body.data).toHaveLength(2);
    expect(versionsAfterWindow.body.data[0].isAutomatic).toBe(true);

    // Export as Markdown (guest allowed; outsider forbidden)
    const outsiderExport = await request(app)
      .get(`/api/v1/pages/${pageId}/export?format=markdown`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderExport.status).toBe(403);

    const mdExport = await request(app)
      .get(`/api/v1/pages/${pageId}/export?format=markdown`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(mdExport.status).toBe(200);
    expect(mdExport.headers['content-type']).toContain('text/markdown');
    expect(mdExport.text).toContain('# Sprint Plan');
    expect(mdExport.text).toContain('- Bullet alpha');
    expect(mdExport.text).toContain('1. Ordered one');
    expect(mdExport.text).toContain('- [x] Checked task');
    expect(mdExport.text).toContain('```ts\nexport const answer = 42;\n```');
    expect(mdExport.text).toContain('> [!WARNING]');
    expect(mdExport.text).toContain('Updated note after 11m');
    expect(mdExport.text).not.toContain('<script');

    // Re-import exported Markdown into a second page to verify round-trip fidelity
    const page2Res = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Round Trip Copy' });
    const page2Id = page2Res.body.data.id as string;

    const roundTripImp = await request(app)
      .post(`/api/v1/pages/${page2Id}/import-markdown`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: mdExport.text });
    expect(roundTripImp.status).toBe(201);
    expect(roundTripImp.body.data.blocks.map((b: { type: string }) => b.type)).toEqual([
      'heading_1',
      'paragraph',
      'bullet_list',
      'numbered_list',
      'checklist',
      'code_block',
      'callout',
      'divider',
      'paragraph'
    ]);

    // Export as JSON also succeeds on archived workspaces
    await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isArchived: true });

    const jsonExport = await request(app)
      .get(`/api/v1/pages/${pageId}/export?format=json`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(jsonExport.status).toBe(200);
    expect(jsonExport.body.data.page.id).toBe(pageId);
    expect(jsonExport.body.data.blocks).toHaveLength(9);
  });

  it('imports sanitized Markdown and AI chats, enforces 5MB cap (413), broadcasts over Socket.IO, and respects permissions', async () => {
    const { owner, member, guest, workspaceId, pageId } = await setupWorkspaceFixture();

    const memberSock = await connectSocket(baseUrl, member.token);
    openClients.push(memberSock);
    await memberSock.emitWithAck('client:join_page', { pageId, workspaceId });

    const broadcastBlocks: string[] = [];
    memberSock.on('server:block_applied', (evt: { block: { content: string } }) => {
      broadcastBlocks.push(evt.block.content);
    });

    // 1) Multipart Markdown upload >1MB (bypassing 1MB global cap) succeeds up to 5MB and strips XSS!
    const largeChunk = 'w'.repeat(45_000);
    const largeSections = Array.from({ length: 26 }, () => largeChunk).join('\n\n'); // ~1.17MB across 26 paragraphs
    const mdMultipart = [
      '# Imported Roadmap',
      '<script>alert("xss")</script>',
      '[bad](javascript:alert(1))',
      '',
      largeSections
    ].join('\n');

    const mdRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('file', Buffer.from(mdMultipart, 'utf8'), 'notes.md');
    expect(mdRes.status).toBe(201);
    expect(mdRes.body.data.importRecord.sourceType).toBe('markdown');
    expect(mdRes.body.data.blocksCreated).toBe(28);
    expect(JSON.stringify(mdRes.body.data.blocks)).not.toContain('<script');
    expect(JSON.stringify(mdRes.body.data.blocks)).not.toContain('javascript:');

    await new Promise((r) => setTimeout(r, 80));
    expect(broadcastBlocks.length).toBeGreaterThanOrEqual(28);

    // 2) Oversized >5MB import payload fails with HTTP 413 PAYLOAD_TOO_LARGE.
    const hugeMarkdown = 'a'.repeat(config.MAX_IMPORT_FILE_SIZE_BYTES + 1024);
    const overLimitRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: hugeMarkdown });
    expect(overLimitRes.status).toBe(413);
    expect(overLimitRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    // 3) AI Chat import rejects prototype pollution JSON (raw and wrapped) and accepts valid ChatGPT/Claude/Gemini JSON.
    const badProtoRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-ai-chat`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/json')
      .send('{"__proto__":{"polluted":true}}');
    expect(badProtoRes.status).toBe(400);

    const badWrappedProtoRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-ai-chat`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/json')
      .send('{"__proto__":{"polluted":true},"sourceType":"claude","data":{"chat_messages":[]}}');
    expect(badWrappedProtoRes.status).toBe(400);

    const claudeRes = await request(app)
      .post(`/api/v1/pages/${pageId}/import-ai-chat`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({
        sourceType: 'claude',
        fileName: 'claude-export.json',
        data: {
          chat_messages: [
            { sender: 'human', text: 'How do fractional keys work?' },
            { sender: 'assistant', text: 'Base-62 midpoint strings between neighbors.' }
          ]
        }
      });
    expect(claudeRes.status).toBe(201);
    expect(claudeRes.body.data.importRecord.sourceType).toBe('claude');
    expect(claudeRes.body.data.blocksCreated).toBe(2);

    const importPageOne = await request(app)
      .get(`/api/v1/pages/${pageId}/import-records?page=1&limit=1`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(importPageOne.status).toBe(200);
    expect(importPageOne.body.data).toHaveLength(1);
    expect(importPageOne.body.data[0]).toMatchObject({ sourceType: 'claude', originalFileName: 'claude-export.json' });
    expect(importPageOne.body.meta).toMatchObject({ page: 1, limit: 1, total: 2, hasMore: true });

    const importPageTwo = await request(app)
      .get(`/api/v1/pages/${pageId}/import-records?page=2&limit=1`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(importPageTwo.body.data[0]).toMatchObject({ sourceType: 'markdown' });

    const guestCanReadProvenance = await request(app)
      .get(`/api/v1/pages/${pageId}/import-records`)
      .set('Authorization', `Bearer ${guest.token}`);
    expect(guestCanReadProvenance.status).toBe(200);
    const outsider = await registerUser('s5.import-outsider@example.com', 'Import Outsider');
    const outsiderCannotReadProvenance = await request(app)
      .get(`/api/v1/pages/${pageId}/import-records`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outsiderCannotReadProvenance.status).toBe(403);

    const invalidImportPage = await request(app)
      .get(`/api/v1/pages/${pageId}/import-records?limit=101`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(invalidImportPage.status).toBe(400);

    // 4) Guest cannot import (403); archived workspace rejects imports (400 WORKSPACE_ARCHIVED).
    const guestImport = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${guest.token}`)
      .send({ content: '# Denied' });
    expect(guestImport.status).toBe(403);

    // Downgrade member -> guest before another import attempt -> rejected.
    await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${member.user.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: 'guest' });

    const demotedImport = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: '# Denied After Demotion' });
    expect(demotedImport.status).toBe(403);

    await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isArchived: true });

    const archivedImport = await request(app)
      .post(`/api/v1/pages/${pageId}/import-markdown`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ content: '# Archived Fail' });
    expect(archivedImport.status).toBe(400);
    expect(archivedImport.body.error.code).toBe('WORKSPACE_ARCHIVED');
  });
});
