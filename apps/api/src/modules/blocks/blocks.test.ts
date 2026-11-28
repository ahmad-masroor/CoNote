import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../../lib/crypto.js';

interface StoredUser {
  _id: Types.ObjectId;
  email: string;
  passwordHash: string;
  fullName: string;
  avatarUrl: string | null;
  color: string;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredWorkspace {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  ownerId: Types.ObjectId;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredMembership {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: 'owner' | 'admin' | 'member' | 'guest';
  createdAt: Date;
  updatedAt: Date;
}

interface StoredPage {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  parentPageId: Types.ObjectId | null;
  title: string;
  icon: string | null;
  coverUrl: string | null;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredBlock {
  _id: string;
  pageId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  type:
    | 'paragraph'
    | 'heading_1'
    | 'heading_2'
    | 'heading_3'
    | 'bullet_list'
    | 'numbered_list'
    | 'checklist'
    | 'code_block'
    | 'quote'
    | 'divider'
    | 'callout';
  content: string;
  properties: Record<string, unknown>;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[],
  workspaces: [] as StoredWorkspace[],
  memberships: [] as StoredMembership[],
  pages: [] as StoredPage[],
  blocks: [] as StoredBlock[],
  bumpVersionBeforeNextUpdate: false
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
}));

vi.mock('../versions/versions.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../versions/versions.service.js')>();
  return {
    ...actual,
    createAutoSnapshotIfDue: vi.fn(async () => null)
  };
});

vi.mock('../users/users.model.js', () => ({
  toUserSummary: (u: StoredUser) => ({
    id: String(u._id),
    email: u.email,
    fullName: u.fullName,
    avatarUrl: u.avatarUrl,
    color: u.color
  }),
  UserModel: {
    findById: (id: string | Types.ObjectId) => ({
      lean: () => ({
        exec: async () => stores.users.find((u) => String(u._id) === String(id)) ?? null
      })
    })
  }
}));

vi.mock('../workspaces/workspaces.model.js', () => ({
  WorkspaceModel: {
    findById: (id: string | Types.ObjectId) => ({
      lean: () => ({
        exec: async () => stores.workspaces.find((w) => String(w._id) === String(id)) ?? null
      })
    })
  },
  WorkspaceMembershipModel: {
    findOne: (filter: { workspaceId: string | Types.ObjectId; userId: string | Types.ObjectId }) => ({
      lean: () => ({
        exec: async () =>
          stores.memberships.find(
            (m) =>
              String(m.workspaceId) === String(filter.workspaceId) &&
              String(m.userId) === String(filter.userId)
          ) ?? null
      })
    })
  }
}));

vi.mock('../pages/pages.model.js', () => ({
  toPageDto: (page: StoredPage) => ({
    id: String(page._id),
    workspaceId: String(page.workspaceId),
    parentPageId: page.parentPageId ? String(page.parentPageId) : null,
    title: page.title,
    icon: page.icon ?? null,
    coverUrl: page.coverUrl ?? null,
    orderIndex: page.orderIndex,
    isDeleted: page.isDeleted,
    deletedAt: page.deletedAt ? page.deletedAt.toISOString() : null,
    createdBy: String(page.createdBy),
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString()
  }),
  PageModel: {
    findById: (id: string | Types.ObjectId) => ({
      lean: () => ({
        exec: async () => stores.pages.find((p) => String(p._id) === String(id)) ?? null
      })
    })
  }
}));

vi.mock('./blocks.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  function matchBlock(filter: Record<string, unknown>, b: StoredBlock): boolean {
    if (filter._id !== undefined && String(b._id) !== String(filter._id)) return false;
    if (filter.pageId !== undefined && String(b.pageId) !== String(filter.pageId)) return false;
    if (filter.workspaceId !== undefined && String(b.workspaceId) !== String(filter.workspaceId)) {
      return false;
    }
    if (filter.isDeleted !== undefined && b.isDeleted !== filter.isDeleted) return false;
    if (filter.version !== undefined && b.version !== filter.version) return false;
    return true;
  }

  return {
    toBlockDto: (b: StoredBlock) => ({
      id: String(b._id),
      pageId: String(b.pageId),
      workspaceId: String(b.workspaceId),
      type: b.type,
      content: b.content ?? '',
      properties: b.properties ?? {},
      orderKey: b.orderKey,
      version: b.version,
      createdBy: String(b.createdBy),
      updatedBy: String(b.updatedBy),
      createdAt: b.createdAt.toISOString(),
      updatedAt: b.updatedAt.toISOString()
    }),
    BlockModel: {
      findById: (id: string) => ({
        lean: () => ({
          exec: async () => stores.blocks.find((b) => String(b._id) === String(id)) ?? null
        })
      }),
      find: (filter: Record<string, unknown>) => {
        const query = {
          sort: () => query,
          lean: () => query,
          exec: async () =>
            stores.blocks
              .filter((b) => matchBlock(filter, b))
              .sort((a, b) =>
                a.orderKey < b.orderKey
                  ? -1
                  : a.orderKey > b.orderKey
                    ? 1
                    : a._id < b._id
                      ? -1
                      : a._id > b._id
                        ? 1
                        : 0
              )
        };
        return query;
      },
      create: async (doc: {
        _id?: string;
        pageId: string;
        workspaceId: string | Types.ObjectId;
        type: StoredBlock['type'];
        content: string;
        properties: Record<string, unknown>;
        orderKey: string;
        version: number;
        isDeleted: boolean;
        deletedAt: Date | null;
        createdBy: string;
        updatedBy: string;
      }) => {
        const id = doc._id ?? randomUUID();
        if (stores.blocks.some((b) => b._id === id)) {
          const err = new Error('Duplicate block id') as Error & { code: number };
          err.code = 11000;
          throw err;
        }
        const now = new Date();
        const stored: StoredBlock = {
          _id: id,
          pageId: new MongooseTypes.ObjectId(doc.pageId),
          workspaceId: new MongooseTypes.ObjectId(String(doc.workspaceId)),
          type: doc.type,
          content: doc.content,
          properties: doc.properties,
          orderKey: doc.orderKey,
          version: doc.version,
          isDeleted: doc.isDeleted,
          deletedAt: doc.deletedAt,
          createdBy: new MongooseTypes.ObjectId(doc.createdBy),
          updatedBy: new MongooseTypes.ObjectId(doc.updatedBy),
          createdAt: now,
          updatedAt: now
        };
        stores.blocks.push(stored);
        return { ...stored, toObject: () => ({ ...stored }) };
      },
      findOneAndUpdate: (
        filter: Record<string, unknown>,
        update: {
          $set?: Partial<{
            type: StoredBlock['type'];
            content: string;
            properties: Record<string, unknown>;
            orderKey: string;
            isDeleted: boolean;
            deletedAt: Date | null;
            updatedBy: string;
          }>;
          $inc?: { version: number };
        }
      ) => ({
        lean: () => ({
          exec: async () => {
            if (stores.bumpVersionBeforeNextUpdate) {
              stores.bumpVersionBeforeNextUpdate = false;
              const target = stores.blocks.find((b) => String(b._id) === String(filter._id));
              if (target) {
                target.version += 1;
              }
            }
            const block = stores.blocks.find((b) => matchBlock(filter, b));
            if (!block) return null;
            if (update.$set) {
              if (update.$set.type !== undefined) block.type = update.$set.type;
              if (update.$set.content !== undefined) block.content = update.$set.content;
              if (update.$set.properties !== undefined) block.properties = update.$set.properties;
              if (update.$set.orderKey !== undefined) block.orderKey = update.$set.orderKey;
              if (update.$set.isDeleted !== undefined) block.isDeleted = update.$set.isDeleted;
              if (update.$set.deletedAt !== undefined) block.deletedAt = update.$set.deletedAt;
              if (update.$set.updatedBy !== undefined) {
                block.updatedBy = new MongooseTypes.ObjectId(update.$set.updatedBy);
              }
            }
            if (update.$inc?.version) {
              block.version += update.$inc.version;
            }
            block.updatedAt = new Date();
            return { ...block };
          }
        })
      }),
      bulkWrite: async (
        ops: Array<{
          updateOne: {
            filter: Record<string, unknown>;
            update: { $set: { orderKey: string } };
          };
        }>
      ) => {
        for (const op of ops) {
          const block = stores.blocks.find((b) => matchBlock(op.updateOne.filter, b));
          if (block) {
            block.orderKey = op.updateOne.update.$set.orderKey;
            block.updatedAt = new Date();
          }
        }
        return { modifiedCount: ops.length };
      }
    }
  };
});

import { createApp } from '../../app.js';

describe('Blocks REST module', () => {
  const app = createApp();
  let memberId: Types.ObjectId;
  let guestId: Types.ObjectId;
  let outsiderId: Types.ObjectId;
  let workspaceId: Types.ObjectId;
  let pageId: Types.ObjectId;
  let memberToken: string;
  let guestToken: string;
  let outsiderToken: string;

  beforeEach(() => {
    stores.users.length = 0;
    stores.workspaces.length = 0;
    stores.memberships.length = 0;
    stores.pages.length = 0;
    stores.blocks.length = 0;
    stores.bumpVersionBeforeNextUpdate = false;

    memberId = new Types.ObjectId();
    guestId = new Types.ObjectId();
    outsiderId = new Types.ObjectId();
    workspaceId = new Types.ObjectId();
    pageId = new Types.ObjectId();
    const now = new Date();

    stores.users.push(
      {
        _id: memberId,
        email: 'member@example.com',
        passwordHash: 'hashed',
        fullName: 'Member Editor',
        avatarUrl: null,
        color: '#2563EB',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: guestId,
        email: 'guest@example.com',
        passwordHash: 'hashed',
        fullName: 'Guest Viewer',
        avatarUrl: null,
        color: '#059669',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: outsiderId,
        email: 'outsider@example.com',
        passwordHash: 'hashed',
        fullName: 'Outsider',
        avatarUrl: null,
        color: '#DC2626',
        createdAt: now,
        updatedAt: now
      }
    );

    stores.workspaces.push({
      _id: workspaceId,
      name: 'Blocks WS',
      slug: 'blocks-ws',
      ownerId: memberId,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    });

    stores.memberships.push(
      {
        _id: new Types.ObjectId(),
        workspaceId,
        userId: memberId,
        role: 'member',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: new Types.ObjectId(),
        workspaceId,
        userId: guestId,
        role: 'guest',
        createdAt: now,
        updatedAt: now
      }
    );

    stores.pages.push({
      _id: pageId,
      workspaceId,
      parentPageId: null,
      title: 'Block Document',
      icon: null,
      coverUrl: null,
      orderIndex: 0,
      isDeleted: false,
      deletedAt: null,
      createdBy: memberId,
      createdAt: now,
      updatedAt: now
    });

    memberToken = signAccessToken({ userId: String(memberId), email: 'member@example.com' });
    guestToken = signAccessToken({ userId: String(guestId), email: 'guest@example.com' });
    outsiderToken = signAccessToken({ userId: String(outsiderId), email: 'outsider@example.com' });
  });

  it('executes requireAuth exactly once on /pages/:id/blocks, /pages/:id, and /blocks/:id routes', async () => {
    const { UserModel } = await import('../users/users.model.js');
    const findByIdSpy = vi.spyOn(UserModel, 'findById');

    findByIdSpy.mockClear();
    const listRes = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(listRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const pageGetRes = await request(app)
      .get(`/api/v1/pages/${String(pageId)}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(pageGetRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const createRes = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Single Auth' });
    expect(createRes.status).toBe(201);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const patchRes = await request(app)
      .patch(`/api/v1/blocks/${createRes.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'Updated' });
    expect(patchRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockRestore();
  });

  it('supports create, fractional ordering (append, prepend, insert-between, rebalance), move, update, and soft delete', async () => {
    const b1 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'heading_1', content: 'Title', properties: { level: 1 } });
    expect(b1.status).toBe(201);
    expect(b1.body.data.version).toBe(1);

    const b3 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Third' });
    expect(b3.status).toBe(201);

    // Insert between b1 and b3
    const b2 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        type: 'checklist',
        content: 'Second',
        properties: { checked: false },
        afterBlockId: b1.body.data.id,
        beforeBlockId: b3.body.data.id
      });
    expect(b2.status).toBe(201);
    expect(b1.body.data.orderKey < b2.body.data.orderKey).toBe(true);
    expect(b2.body.data.orderKey < b3.body.data.orderKey).toBe(true);

    // Prepend before b1 using beforeBlockId
    const b0 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        type: 'callout',
        content: 'Top Note',
        properties: { calloutType: 'info' },
        beforeBlockId: b1.body.data.id
      });
    expect(b0.status).toBe(201);
    expect(b0.body.data.orderKey < b1.body.data.orderKey).toBe(true);

    // Move b3 before b1
    const moved = await request(app)
      .post(`/api/v1/blocks/${b3.body.data.id}/move`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, beforeBlockId: b1.body.data.id });
    expect(moved.status).toBe(200);
    expect(moved.body.data.version).toBe(2);

    const listRes = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.map((b: { id: string }) => b.id)).toEqual([
      b0.body.data.id,
      b3.body.data.id,
      b1.body.data.id,
      b2.body.data.id
    ]);

    // Update b2
    const updated = await request(app)
      .patch(`/api/v1/blocks/${b2.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'Second Updated', properties: { checked: true } });
    expect(updated.status).toBe(200);
    expect(updated.body.data.version).toBe(2);
    expect(updated.body.data.properties.checked).toBe(true);

    // Soft-delete b0 and confirm excluded from GET /blocks
    const deleted = await request(app)
      .delete(`/api/v1/blocks/${b0.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1 });
    expect(deleted.status).toBe(200);
    expect(deleted.body.data).toEqual({ deleted: true, id: b0.body.data.id, version: 2 });

    const listAfterDelete = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(listAfterDelete.body.data).toHaveLength(3);

    // Exhaustion rebalancing: force un-splittable keys ('a', 'a0') then insert between them
    const x1 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Tight 1', orderKey: 'z0' });
    const x2 = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Tight 2', orderKey: 'z00' });
    expect(x1.status).toBe(201);
    expect(x2.status).toBe(201);

    // 'z0' and 'z00' are unsplittable -> service rebalances page and inserts cleanly between them
    const xMid = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        type: 'paragraph',
        content: 'Rebalanced Mid',
        afterBlockId: x1.body.data.id,
        beforeBlockId: x2.body.data.id
      });
    expect(xMid.status).toBe(201);
    const afterRebalance = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`);
    const ids = afterRebalance.body.data.map((b: { id: string }) => b.id);
    expect(ids.indexOf(x1.body.data.id)).toBeLessThan(ids.indexOf(xMid.body.data.id));
    expect(ids.indexOf(xMid.body.data.id)).toBeLessThan(ids.indexOf(x2.body.data.id));
  });

  it('returns 409 VERSION_CONFLICT with currentVersion and currentBlock on stale or racing updates, moves, and deletes', async () => {
    const created = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Initial' });
    const blockId = created.body.data.id as string;

    const v2 = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'V2' });
    expect(v2.status).toBe(200);

    // Stale update
    const stalePatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'Stale' });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(stalePatch.body.error.details.currentVersion).toBe(2);
    expect(stalePatch.body.error.details.currentBlock.content).toBe('V2');

    // Stale move
    const staleMove = await request(app)
      .post(`/api/v1/blocks/${blockId}/move`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, orderKey: 'b0' });
    expect(staleMove.status).toBe(409);
    expect(staleMove.body.error.code).toBe('VERSION_CONFLICT');

    // Stale delete
    const staleDelete = await request(app)
      .delete(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1 });
    expect(staleDelete.status).toBe(409);
    expect(staleDelete.body.error.code).toBe('VERSION_CONFLICT');

    // Race between read and atomic conditional update caught by findOneAndUpdate
    stores.bumpVersionBeforeNextUpdate = true;
    const racingPatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 2, content: 'Lost race' });
    expect(racingPatch.status).toBe(409);
    expect(racingPatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(racingPatch.body.error.details.currentVersion).toBe(3);
  });

  it('enforces RBAC (guest read-only, outsider 403), archived workspace, and deleted page rejections', async () => {
    const created = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Visible to guest' });
    const blockId = created.body.data.id as string;

    // Guest can read, cannot create/update/move/delete
    const guestGet = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${guestToken}`);
    expect(guestGet.status).toBe(200);
    expect(guestGet.body.data).toHaveLength(1);

    const guestPost = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ type: 'paragraph', content: 'Nope' });
    expect(guestPost.status).toBe(403);
    expect(guestPost.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

    const guestPatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ expectedVersion: 1, content: 'Nope' });
    expect(guestPatch.status).toBe(403);

    const guestMove = await request(app)
      .post(`/api/v1/blocks/${blockId}/move`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ expectedVersion: 1, orderKey: 'b0' });
    expect(guestMove.status).toBe(403);

    const guestDelete = await request(app)
      .delete(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ expectedVersion: 1 });
    expect(guestDelete.status).toBe(403);

    // Outsider cannot read or write
    const outsiderGet = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderGet.status).toBe(403);
    expect(outsiderGet.body.error.code).toBe('FORBIDDEN');

    const outsiderPatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ expectedVersion: 1, content: 'Hack' });
    expect(outsiderPatch.status).toBe(403);

    // Deleted page rejects all mutations with 400 PAGE_DELETED
    stores.pages[0].isDeleted = true;
    const deletedPageCreate = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'In trash' });
    expect(deletedPageCreate.status).toBe(400);
    expect(deletedPageCreate.body.error.code).toBe('PAGE_DELETED');

    const deletedPagePatch = await request(app)
      .patch(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'In trash' });
    expect(deletedPagePatch.status).toBe(400);
    expect(deletedPagePatch.body.error.code).toBe('PAGE_DELETED');

    // Archived workspace allows read (when page active) and rejects mutations with 400 WORKSPACE_ARCHIVED
    stores.pages[0].isDeleted = false;
    stores.workspaces[0].isArchived = true;

    const archivedRead = await request(app)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${guestToken}`);
    expect(archivedRead.status).toBe(200);

    const archivedCreate = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'Archived' });
    expect(archivedCreate.status).toBe(400);
    expect(archivedCreate.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const archivedMove = await request(app)
      .post(`/api/v1/blocks/${blockId}/move`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, orderKey: 'b0' });
    expect(archivedMove.status).toBe(400);
    expect(archivedMove.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const archivedDelete = await request(app)
      .delete(`/api/v1/blocks/${blockId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1 });
    expect(archivedDelete.status).toBe(400);
    expect(archivedDelete.body.error.code).toBe('WORKSPACE_ARCHIVED');
  });

  it('validates block payloads, content limits, divider rules, prototype pollution, and rate limits', async () => {
    const badPageId = await request(app)
      .get('/api/v1/pages/not-an-objectid/blocks')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(badPageId.status).toBe(400);
    expect(badPageId.body.error.code).toBe('VALIDATION_ERROR');

    const badBlockId = await request(app)
      .patch('/api/v1/blocks/not-a-uuid')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expectedVersion: 1, content: 'x' });
    expect(badBlockId.status).toBe(400);
    expect(badBlockId.body.error.code).toBe('VALIDATION_ERROR');

    const badDivider = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'divider', content: 'not empty' });
    expect(badDivider.status).toBe(400);
    expect(badDivider.body.error.code).toBe('VALIDATION_ERROR');

    const tooLong = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ type: 'paragraph', content: 'x'.repeat(50001) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe('VALIDATION_ERROR');

    // Raw JSON containing __proto__ key must be rejected
    const protoAttempt = await request(app)
      .post(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .set('Content-Type', 'application/json')
      .send('{"type":"paragraph","content":"ok","properties":{"__proto__":{"polluted":true}}}');
    expect(protoAttempt.status).toBe(400);
    expect(protoAttempt.body.error.code).toBe('VALIDATION_ERROR');

    // Rate limiting check
    const express = (await import('express')).default;
    const { errorHandler } = await import('../../middleware/errorHandler.js');
    const { createPageBlocksRouter } = await import('./blocks.router.js');

    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.use('/api/v1/pages', createPageBlocksRouter({ max: 2 }));
    limitedApp.use(errorHandler);

    for (let i = 0; i < 2; i += 1) {
      const ok = await request(limitedApp)
        .get(`/api/v1/pages/${String(pageId)}/blocks`)
        .set('Authorization', `Bearer ${memberToken}`);
      expect(ok.status).toBe(200);
    }
    const blocked = await request(limitedApp)
      .get(`/api/v1/pages/${String(pageId)}/blocks`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
