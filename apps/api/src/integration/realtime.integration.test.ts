import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config/index.js';
import { signAccessToken } from '../lib/crypto.js';
import { BlockModel } from '../modules/blocks/blocks.model.js';
import { createRealtimeGateway, type RealtimeGateway } from '../modules/realtime/socket.server.js';
import { UserModel } from '../modules/users/users.model.js';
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

function connectSocket(baseUrl: string, token?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      ...(token !== undefined ? { auth: { token } } : {})
    });

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (err: Error) => {
      cleanup();
      socket.disconnect();
      reject(err);
    };
    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onError);
  });
}

describe('Real-MongoDB Realtime Socket.IO Integration Suite', () => {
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
      const client = openClients.pop();
      if (client) {
        client.removeAllListeners();
        client.disconnect();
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
      password: 'RealtimePass!123',
      fullName
    });
    expect(res.status).toBe(201);
    return {
      user: res.body.data.user as { id: string; email: string; fullName: string; color: string },
      accessToken: res.body.data.accessToken as string
    };
  }

  async function setupCollaborationFixture() {
    const owner = await registerUser('rt.owner@example.com', 'Owner One');
    const editor = await registerUser('rt.editor@example.com', 'Editor Two');
    const outsider = await registerUser('rt.outsider@example.com', 'Outsider Three');

    const wsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Realtime Workspace' });
    expect(wsRes.status).toBe(201);
    const workspaceId = wsRes.body.data.id as string;

    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: editor.user.email, role: 'member' });
    expect(inviteRes.status).toBe(201);

    const pageRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'Collab Doc' });
    expect(pageRes.status).toBe(201);
    const pageId = pageRes.body.data.id as string;

    return { owner, editor, outsider, workspaceId, pageId };
  }

  it('rejects unauthenticated, invalid, and deleted-user handshakes', async () => {
    await expect(connectSocket(baseUrl)).rejects.toThrow('Unauthorized');
    await expect(connectSocket(baseUrl, 'not-a-valid-jwt')).rejects.toThrow('Unauthorized');

    const deleted = await registerUser('deleted.rt@example.com', 'Deleted User');
    await UserModel.deleteOne({ _id: deleted.user.id }).exec();

    await expect(connectSocket(baseUrl, deleted.accessToken)).rejects.toThrow('Unauthorized');
  });

  it('denies blind room joins for non-members with FORBIDDEN_* errors', async () => {
    const { outsider, workspaceId, pageId } = await setupCollaborationFixture();
    const outsiderSock = await connectSocket(baseUrl, outsider.accessToken);
    openClients.push(outsiderSock);

    const pageErrPromise = waitForEvent<{ code: string }>(outsiderSock, 'server:error');
    const pageAck = await outsiderSock.emitWithAck('client:join_page', { pageId, workspaceId });
    const pageErr = await pageErrPromise;
    expect(pageErr.code).toBe('FORBIDDEN_PAGE_ACCESS');
    expect(pageAck.ok).toBe(false);

    const wsErrPromise = waitForEvent<{ code: string }>(outsiderSock, 'server:error');
    const wsAck = await outsiderSock.emitWithAck('client:join_workspace', { workspaceId });
    const wsErr = await wsErrPromise;
    expect(wsErr.code).toBe('FORBIDDEN_WORKSPACE_ACCESS');
    expect(wsAck.ok).toBe(false);
  });

  it('syncs presence on join/leave, broadcasts block ops, handles conflicts, and deduplicates opIds', async () => {
    const { owner, editor, workspaceId, pageId } = await setupCollaborationFixture();

    const ownerSock = await connectSocket(baseUrl, owner.accessToken);
    const editorSock = await connectSocket(baseUrl, editor.accessToken);
    openClients.push(ownerSock, editorSock);

    const joinedOwnerPromise = waitForEvent<{ pageId: string; users: unknown[] }>(
      ownerSock,
      'server:page_joined'
    );
    const syncOwnerPromise = waitForEvent<{ pageId: string; users: unknown[] }>(
      ownerSock,
      'server:presence_sync'
    );
    const ownerJoinAck = await ownerSock.emitWithAck('client:join_page', { pageId, workspaceId });
    expect(ownerJoinAck.ok).toBe(true);
    expect((await joinedOwnerPromise).users).toHaveLength(1);
    expect((await syncOwnerPromise).users).toHaveLength(1);

    const userJoinedOnOwner = waitForEvent<{ pageId: string; user: { userId: string } }>(
      ownerSock,
      'server:user_joined'
    );
    const editorJoinAck = await editorSock.emitWithAck('client:join_page', { pageId, workspaceId });
    expect(editorJoinAck.ok).toBe(true);
    expect(editorJoinAck.users).toHaveLength(2);
    expect((await userJoinedOnOwner).user.userId).toBe(editor.user.id);

    // Block insert from owner reaches editor and persists in MongoDB.
    const blockId = randomUUID();
    const insertOpId = randomUUID();
    const appliedOnEditor = waitForEvent<{
      opId: string;
      appliedVersion: number;
      block: { id: string; content: string; version: number };
    }>(editorSock, 'server:block_applied');

    const insertAck = await ownerSock.emitWithAck('client:block_op', {
      opId: insertOpId,
      type: 'insert',
      pageId,
      workspaceId,
      blockId,
      expectedVersion: 0,
      payload: {
        type: 'paragraph',
        content: 'Initial realtime block',
        orderKey: 'a0'
      },
      timestamp: new Date().toISOString()
    });
    expect(insertAck.ok).toBe(true);
    const editorReceived = await appliedOnEditor;
    expect(editorReceived.block.id).toBe(blockId);
    expect(editorReceived.appliedVersion).toBe(1);

    const stored = await BlockModel.findById(blockId).lean().exec();
    expect(stored?.content).toBe('Initial realtime block');
    expect(stored?.version).toBe(1);

    // Editor updates block once -> version 2, then sends duplicate opId -> still version 2.
    const updateOpId = randomUUID();
    const firstUpdateAck = await editorSock.emitWithAck('client:block_op', {
      opId: updateOpId,
      type: 'update',
      pageId,
      workspaceId,
      blockId,
      expectedVersion: 1,
      payload: { content: 'Updated once' },
      timestamp: new Date().toISOString()
    });
    expect(firstUpdateAck.ok).toBe(true);
    expect(firstUpdateAck.appliedVersion).toBe(2);

    const dupUpdateAck = await editorSock.emitWithAck('client:block_op', {
      opId: updateOpId,
      type: 'update',
      pageId,
      workspaceId,
      blockId,
      expectedVersion: 1,
      payload: { content: 'Updated once' },
      timestamp: new Date().toISOString()
    });
    expect(dupUpdateAck.ok).toBe(true);
    expect(dupUpdateAck.appliedVersion).toBe(2);

    // Owner sends stale expectedVersion: 1 -> server:block_rejected with VERSION_CONFLICT.
    const rejectedPromise = waitForEvent<{
      reason: string;
      currentVersion: number;
      currentBlock: { version: number; content: string };
    }>(ownerSock, 'server:block_rejected');
    const conflictAck = await ownerSock.emitWithAck('client:block_op', {
      opId: randomUUID(),
      type: 'update',
      pageId,
      workspaceId,
      blockId,
      expectedVersion: 1,
      payload: { content: 'Stale write' },
      timestamp: new Date().toISOString()
    });
    expect(conflictAck.ok).toBe(false);
    const rejected = await rejectedPromise;
    expect(rejected.reason).toBe('VERSION_CONFLICT');
    expect(rejected.currentVersion).toBe(2);
    expect(rejected.currentBlock.content).toBe('Updated once');

    // Disconnect cleanup emits server:user_left to remaining participant.
    const userLeftPromise = waitForEvent<{ pageId: string; userId: string }>(
      ownerSock,
      'server:user_left'
    );
    editorSock.disconnect();
    const leftEvent = await userLeftPromise;
    expect(leftEvent.userId).toBe(editor.user.id);
  });

  it('throttles rapid client:cursor_move events and broadcasts REST block/page mutations', async () => {
    const { owner, editor, workspaceId, pageId } = await setupCollaborationFixture();
    const ownerSock = await connectSocket(baseUrl, owner.accessToken);
    const editorSock = await connectSocket(baseUrl, editor.accessToken);
    openClients.push(ownerSock, editorSock);

    await ownerSock.emitWithAck('client:join_page', { pageId, workspaceId });
    await editorSock.emitWithAck('client:join_page', { pageId, workspaceId });
    await editorSock.emitWithAck('client:join_workspace', { workspaceId });

    let cursorEventsReceived = 0;
    editorSock.on('server:cursor_moved', () => {
      cursorEventsReceived += 1;
    });

    const cursorBlockId = randomUUID();
    for (let i = 0; i < 5; i += 1) {
      ownerSock.emit('client:cursor_move', {
        pageId,
        blockId: cursorBlockId,
        cursorOffset: i
      });
    }

    await new Promise((r) => setTimeout(r, 80));
    expect(cursorEventsReceived).toBe(1);

    // REST block create reaches socket client in page room.
    const restAppliedPromise = waitForEvent<{
      actorId: string;
      opType?: string;
      block: { content: string };
    }>(editorSock, 'server:block_applied');

    const createBlockRes = await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ type: 'paragraph', content: 'Created via REST' });
    expect(createBlockRes.status).toBe(201);

    const restApplied = await restAppliedPromise;
    expect(restApplied.block.content).toBe('Created via REST');
    expect(restApplied.opType).toBe('insert');

    // REST page create reaches socket client in workspace room.
    const pageCreatedPromise = waitForEvent<{ workspaceId: string; page: { title: string } }>(
      editorSock,
      'server:page_created'
    );
    const createPageRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'REST Broadcast Page' });
    expect(createPageRes.status).toBe(201);
    const pageCreated = await pageCreatedPromise;
    expect(pageCreated.page.title).toBe('REST Broadcast Page');
  });

  it('evicts rooms live on demotion/removal/archive/page-delete and disconnects on logout-all', async () => {
    const { owner, editor, workspaceId, pageId } = await setupCollaborationFixture();
    const editorSock = await connectSocket(baseUrl, editor.accessToken);
    openClients.push(editorSock);

    await editorSock.emitWithAck('client:join_workspace', { workspaceId });
    await editorSock.emitWithAck('client:join_page', { pageId, workspaceId });

    // 1) Demote member -> guest emits ROLE_REVOKED and evicts from rooms.
    const demoteRevoked = waitForEvent<{ reason: string; workspaceId: string }>(
      editorSock,
      'server:permission_revoked'
    );
    const demoteRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ role: 'guest' });
    expect(demoteRes.status).toBe(200);
    expect((await demoteRevoked).reason).toBe('ROLE_REVOKED');

    // Subsequent block op must be rejected because socket was evicted from the page room.
    const afterEvictAck = await editorSock.emitWithAck('client:block_op', {
      opId: randomUUID(),
      type: 'insert',
      pageId,
      workspaceId,
      blockId: randomUUID(),
      expectedVersion: 0,
      payload: { type: 'paragraph', content: 'Should fail' },
      timestamp: new Date().toISOString()
    });
    expect(afterEvictAck.ok).toBe(false);
    expect(afterEvictAck.reason).toBe('PERMISSION_DENIED');

    // Re-join as guest, then remove member -> REMOVED_FROM_WORKSPACE + eviction.
    await editorSock.emitWithAck('client:join_page', { pageId, workspaceId });
    const removedRevoked = waitForEvent<{ reason: string }>(editorSock, 'server:permission_revoked');
    const removeRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${editor.user.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(removeRes.status).toBe(200);
    expect((await removedRevoked).reason).toBe('REMOVED_FROM_WORKSPACE');

    // Owner joins page & workspace, then deletes the page -> page room eviction.
    const ownerSock = await connectSocket(baseUrl, owner.accessToken);
    openClients.push(ownerSock);
    await ownerSock.emitWithAck('client:join_workspace', { workspaceId });
    await ownerSock.emitWithAck('client:join_page', { pageId, workspaceId });

    const pageRevoked = waitForEvent<{ pageId?: string; reason: string }>(
      ownerSock,
      'server:permission_revoked'
    );
    const delPageRes = await request(app)
      .delete(`/api/v1/pages/${pageId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(delPageRes.status).toBe(200);
    const pageRevokedPayload = await pageRevoked;
    expect(pageRevokedPayload.pageId).toBe(pageId);
    expect(pageRevokedPayload.reason).toBe('PAGE_DELETED');

    // Owner archives workspace -> workspace room eviction.
    const wsRevoked = waitForEvent<{ workspaceId?: string; reason: string }>(
      ownerSock,
      'server:permission_revoked'
    );
    const archiveRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ isArchived: true });
    expect(archiveRes.status).toBe(200);
    const wsRevokedPayload = await wsRevoked;
    expect(wsRevokedPayload.workspaceId).toBe(workspaceId);
    expect(wsRevokedPayload.reason).toBe('WORKSPACE_ARCHIVED');

    // logout-all immediately disconnects owner's socket.
    const sessionErrPromise = waitForEvent<{ code: string }>(ownerSock, 'server:error');
    const disconnectPromise = new Promise<string>((resolve) => {
      ownerSock.once('disconnect', (reason) => resolve(reason));
    });
    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Origin', config.CLIENT_ORIGIN.split(',')[0].trim())
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(logoutAllRes.status).toBe(200);
    expect((await sessionErrPromise).code).toBe('SESSION_REVOKED');
    await disconnectPromise;
  });

  it('disconnects sockets when access token expires and allows live renewal via client:reauth', async () => {
    const owner = await registerUser('exp.owner@example.com', 'Expiry Owner');

    // Token expiring in 2s should connect cleanly (>1s margin), then be rejected once exp passes.
    const shortLivedToken = signAccessToken(
      { userId: owner.user.id, email: owner.user.email },
      '2s'
    );

    const expiringSock = await connectSocket(baseUrl, shortLivedToken);
    openClients.push(expiringSock);
    const expiredErrPromise = waitForEvent<{ code: string }>(expiringSock, 'server:error', 4_000);
    const disconnectPromise = new Promise<void>((resolve) => {
      expiringSock.once('disconnect', () => resolve());
    });
    const expiredErr = await expiredErrPromise;
    expect(expiredErr.code).toBe('TOKEN_EXPIRED');
    await disconnectPromise;

    // Socket connecting with 2s token can renew seamlessly with client:reauth.
    const renewToken = signAccessToken(
      { userId: owner.user.id, email: owner.user.email },
      '2s'
    );
    const renewedSock = await connectSocket(baseUrl, renewToken);
    openClients.push(renewedSock);

    const reauthAck = await renewedSock.emitWithAck('client:reauth', { token: owner.accessToken });
    expect(reauthAck.ok).toBe(true);

    // Wait beyond original 2s expiry and confirm socket stayed connected.
    await new Promise((r) => setTimeout(r, 2_100));
    expect(renewedSock.connected).toBe(true);
  });

  it('blocks guest writes, rejects ops on unjoined pages, and silences events/ops after workspace removal', async () => {
    const { owner, workspaceId, pageId } = await setupCollaborationFixture();
    const guest = await registerUser('rt.guest@example.com', 'Guest User');
    const unjoinedMember = await registerUser('rt.unjoined@example.com', 'Unjoined Member');

    const inviteGuestRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: guest.user.email, role: 'guest' });
    expect(inviteGuestRes.status).toBe(201);

    const inviteMemberRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ email: unjoinedMember.user.email, role: 'member' });
    expect(inviteMemberRes.status).toBe(201);

    // (1) Guest/read-only socket joins page cleanly, but block ops must be rejected with PERMISSION_DENIED.
    const guestSock = await connectSocket(baseUrl, guest.accessToken);
    openClients.push(guestSock);
    const guestJoin = await guestSock.emitWithAck('client:join_page', { pageId, workspaceId });
    expect(guestJoin.ok).toBe(true);

    const guestRejectedPromise = waitForEvent<{ reason: string }>(
      guestSock,
      'server:block_rejected'
    );
    const guestBlockId = randomUUID();
    const guestOpAck = await guestSock.emitWithAck('client:block_op', {
      opId: randomUUID(),
      type: 'insert',
      pageId,
      workspaceId,
      blockId: guestBlockId,
      expectedVersion: 0,
      payload: { type: 'paragraph', content: 'Guest should not edit' },
      timestamp: new Date().toISOString()
    });
    expect(guestOpAck.ok).toBe(false);
    expect((await guestRejectedPromise).reason).toBe('PERMISSION_DENIED');
    expect(await BlockModel.findById(guestBlockId).lean().exec()).toBeNull();

    // (2) Connected member who has NOT joined the page cannot apply block ops to it.
    const unjoinedSock = await connectSocket(baseUrl, unjoinedMember.accessToken);
    openClients.push(unjoinedSock);
    const unjoinedRejectedPromise = waitForEvent<{ reason: string }>(
      unjoinedSock,
      'server:block_rejected'
    );
    const unjoinedAck = await unjoinedSock.emitWithAck('client:block_op', {
      opId: randomUUID(),
      type: 'insert',
      pageId,
      workspaceId,
      blockId: randomUUID(),
      expectedVersion: 0,
      payload: { type: 'paragraph', content: 'Must join first' },
      timestamp: new Date().toISOString()
    });
    expect(unjoinedAck.ok).toBe(false);
    expect((await unjoinedRejectedPromise).reason).toBe('PERMISSION_DENIED');

    // (3) After mid-session workspace removal, removed member receives NO further block/page events and cannot send ops.
    await unjoinedSock.emitWithAck('client:join_workspace', { workspaceId });
    await unjoinedSock.emitWithAck('client:join_page', { pageId, workspaceId });

    let receivedPostRemovalEvents = 0;
    unjoinedSock.on('server:block_applied', () => {
      receivedPostRemovalEvents += 1;
    });
    unjoinedSock.on('server:page_created', () => {
      receivedPostRemovalEvents += 1;
    });

    const removedRevoked = waitForEvent<{ reason: string }>(
      unjoinedSock,
      'server:permission_revoked'
    );
    const removeRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${unjoinedMember.user.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(removeRes.status).toBe(200);
    expect((await removedRevoked).reason).toBe('REMOVED_FROM_WORKSPACE');

    // Subsequent REST block & page creations must not reach the removed socket.
    await request(app)
      .post(`/api/v1/pages/${pageId}/blocks`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ type: 'paragraph', content: 'After removal' });
    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/pages`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ title: 'After Removal Page' });

    await new Promise((r) => setTimeout(r, 80));
    expect(receivedPostRemovalEvents).toBe(0);

    // Subsequent block op from removed socket must be rejected.
    const postRemovalAck = await unjoinedSock.emitWithAck('client:block_op', {
      opId: randomUUID(),
      type: 'insert',
      pageId,
      workspaceId,
      blockId: randomUUID(),
      expectedVersion: 0,
      payload: { type: 'paragraph', content: 'Blocked after removal' },
      timestamp: new Date().toISOString()
    });
    expect(postRemovalAck.ok).toBe(false);
    expect(postRemovalAck.reason).toBe('PERMISSION_DENIED');
  });
});
