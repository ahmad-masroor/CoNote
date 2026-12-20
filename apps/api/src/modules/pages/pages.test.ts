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

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[],
  workspaces: [] as StoredWorkspace[],
  memberships: [] as StoredMembership[],
  pages: [] as StoredPage[],
  transactionsSupported: true
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
}));

// Pages here have no database rows; the real models would wait for a connection.
vi.mock('../databases/databases.model.js', () => {
  const none = { distinct: () => ({ exec: async () => [] }) };
  return { DatabaseModel: { find: () => none }, DatabaseRowModel: { find: () => none, exists: async () => null } };
});

vi.mock('../../db/transaction.js', () => ({
  withOptionalTransaction: async (work: (session: { inTransaction: () => boolean } | null) => Promise<unknown>) =>
    work(stores.transactionsSupported ? { inTransaction: () => true } : null)
}));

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
    updateOne: () => ({ exec: async () => ({ matchedCount: 1 }) }),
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

vi.mock('./pages.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  function matchPage(filter: Record<string, unknown>, page: StoredPage): boolean {
    if (filter.workspaceId !== undefined && String(page.workspaceId) !== String(filter.workspaceId)) {
      return false;
    }
    if (filter.isDeleted !== undefined && page.isDeleted !== filter.isDeleted) {
      return false;
    }
    if ('parentPageId' in filter) {
      const targetParent = filter.parentPageId;
      if (targetParent === null) {
        if (page.parentPageId !== null) return false;
      } else if (String(page.parentPageId) !== String(targetParent)) {
        return false;
      }
    }
    if (filter._id && typeof filter._id === 'object' && '$nin' in filter._id) {
      const ids = new Set(((filter._id as { $nin: unknown[] }).$nin ?? []).map(String));
      if (ids.has(String(page._id))) return false;
    } else if (filter._id && typeof filter._id === 'object' && '$in' in filter._id) {
      const ids = new Set(((filter._id as { $in: unknown[] }).$in ?? []).map(String));
      if (!ids.has(String(page._id))) return false;
    } else if (filter._id !== undefined && String(page._id) !== String(filter._id)) {
      return false;
    }
    return true;
  }

  function sortPages(items: StoredPage[], sortSpec: Record<string, 1 | -1>) {
    return [...items].sort((a, b) => {
      if (sortSpec.orderIndex) {
        const diff = (a.orderIndex - b.orderIndex) * sortSpec.orderIndex;
        if (diff !== 0) return diff;
      }
      if (sortSpec.createdAt) {
        return (a.createdAt.getTime() - b.createdAt.getTime()) * sortSpec.createdAt;
      }
      return 0;
    });
  }

  return {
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
      findById: (id: string | Types.ObjectId) => {
        const query = {
          session: () => query,
          lean: () => ({
            exec: async () => stores.pages.find((p) => String(p._id) === String(id)) ?? null
          }),
          exec: async () => stores.pages.find((p) => String(p._id) === String(id)) ?? null
        };
        return query;
      },
      updateOne: (
        filter: Record<string, unknown>,
        update: { $set: { parentPageId: string | null; orderIndex: number } }
      ) => ({
        exec: async () => {
          const page = stores.pages.find((item) => matchPage(filter, item));
          if (!page) return { matchedCount: 0 };
          page.parentPageId = update.$set.parentPageId
            ? new MongooseTypes.ObjectId(update.$set.parentPageId)
            : null;
          page.orderIndex = update.$set.orderIndex;
          page.updatedAt = new Date();
          return { matchedCount: 1 };
        }
      }),
      findOne: (filter: Record<string, unknown>) => {
        let sortSpec: Record<string, 1 | -1> = {};
        const query = {
          sort: (spec: Record<string, 1 | -1>) => {
            sortSpec = spec;
            return query;
          },
          lean: () => query,
          exec: async () => {
            const matched = sortPages(
              stores.pages.filter((p) => matchPage(filter, p)),
              sortSpec
            );
            return matched[0] ?? null;
          }
        };
        return query;
      },
      countDocuments: (filter: Record<string, unknown>) => ({
        exec: async () => stores.pages.filter((p) => matchPage(filter, p)).length
      }),
      find: (filter: Record<string, unknown>) => {
        let sortSpec: Record<string, 1 | -1> = {};
        let skipVal = 0;
        let limitVal = 1000;
        const query = {
          session: () => query,
          sort: (spec: Record<string, 1 | -1>) => {
            sortSpec = spec;
            return query;
          },
          skip: (n: number) => {
            skipVal = n;
            return query;
          },
          limit: (n: number) => {
            limitVal = n;
            return query;
          },
          lean: () => query,
          exec: async () => {
            const matched = sortPages(
              stores.pages.filter((p) => matchPage(filter, p)),
              sortSpec
            );
            return matched.slice(skipVal, skipVal + limitVal);
          }
        };
        return query;
      },
      create: async (doc: {
        workspaceId: string;
        parentPageId: string | null;
        title: string;
        icon: string | null;
        coverUrl: string | null;
        orderIndex: number;
        isDeleted: boolean;
        deletedAt: Date | null;
        createdBy: string;
      }) => {
        const now = new Date();
        const stored: StoredPage = {
          _id: new MongooseTypes.ObjectId(),
          workspaceId: new MongooseTypes.ObjectId(doc.workspaceId),
          parentPageId: doc.parentPageId ? new MongooseTypes.ObjectId(doc.parentPageId) : null,
          title: doc.title,
          icon: doc.icon,
          coverUrl: doc.coverUrl,
          orderIndex: doc.orderIndex,
          isDeleted: doc.isDeleted,
          deletedAt: doc.deletedAt,
          createdBy: new MongooseTypes.ObjectId(doc.createdBy),
          createdAt: now,
          updatedAt: now
        };
        stores.pages.push(stored);
        return { ...stored, toObject: () => ({ ...stored }) };
      },
      findByIdAndUpdate: (
        id: string,
        update: {
          $set: Partial<{
            title: string;
            icon: string | null;
            coverUrl: string | null;
            parentPageId: string | null;
            orderIndex: number;
            isDeleted: boolean;
            deletedAt: Date | null;
          }>;
        }
      ) => {
        const execute = async () => {
          const page = stores.pages.find((p) => String(p._id) === String(id));
          if (!page) return null;
          if (update.$set.title !== undefined) page.title = update.$set.title;
          if (update.$set.icon !== undefined) page.icon = update.$set.icon;
          if (update.$set.coverUrl !== undefined) page.coverUrl = update.$set.coverUrl;
          if (update.$set.parentPageId !== undefined) {
            page.parentPageId = update.$set.parentPageId
              ? new MongooseTypes.ObjectId(update.$set.parentPageId)
              : null;
          }
          if (update.$set.orderIndex !== undefined) page.orderIndex = update.$set.orderIndex;
          if (update.$set.isDeleted !== undefined) page.isDeleted = update.$set.isDeleted;
          if (update.$set.deletedAt !== undefined) page.deletedAt = update.$set.deletedAt;
          page.updatedAt = new Date();
          return page;
        };
        return {
          lean: () => ({ exec: execute }),
          exec: execute
        };
      },
      updateMany: (
        filter: Record<string, unknown>,
        update: { $set: Partial<{ isDeleted: boolean; deletedAt: Date | null }> }
      ) => ({
        exec: async () => {
          let modified = 0;
          for (const page of stores.pages) {
            if (matchPage(filter, page)) {
              if (update.$set.isDeleted !== undefined) page.isDeleted = update.$set.isDeleted;
              if (update.$set.deletedAt !== undefined) page.deletedAt = update.$set.deletedAt;
              page.updatedAt = new Date();
              modified += 1;
            }
          }
          return { modifiedCount: modified };
        }
      })
    }
  };
});

import { createApp } from '../../app.js';

describe('Hierarchical Pages endpoints', () => {
  const app = createApp();
  let memberId: Types.ObjectId;
  let guestId: Types.ObjectId;
  let outsiderId: Types.ObjectId;
  let workspaceId: Types.ObjectId;
  let otherWorkspaceId: Types.ObjectId;
  let memberToken: string;
  let guestToken: string;
  let outsiderToken: string;

  beforeEach(() => {
    stores.transactionsSupported = true;
    stores.users.length = 0;
    stores.workspaces.length = 0;
    stores.memberships.length = 0;
    stores.pages.length = 0;

    memberId = new Types.ObjectId();
    guestId = new Types.ObjectId();
    outsiderId = new Types.ObjectId();
    workspaceId = new Types.ObjectId();
    otherWorkspaceId = new Types.ObjectId();
    const now = new Date();

    stores.users.push(
      {
        _id: memberId,
        email: 'member@example.com',
        passwordHash: 'hashed',
        fullName: 'Member User',
        avatarUrl: null,
        color: '#2563EB',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: guestId,
        email: 'guest@example.com',
        passwordHash: 'hashed',
        fullName: 'Guest User',
        avatarUrl: null,
        color: '#059669',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: outsiderId,
        email: 'outsider@example.com',
        passwordHash: 'hashed',
        fullName: 'Outsider User',
        avatarUrl: null,
        color: '#DC2626',
        createdAt: now,
        updatedAt: now
      }
    );

    stores.workspaces.push(
      {
        _id: workspaceId,
        name: 'Docs Workspace',
        slug: 'docs-workspace',
        ownerId: memberId,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      },
      {
        _id: otherWorkspaceId,
        name: 'Other Workspace',
        slug: 'other-workspace',
        ownerId: outsiderId,
        isArchived: false,
        createdAt: now,
        updatedAt: now
      }
    );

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
      },
      {
        _id: new Types.ObjectId(),
        workspaceId: otherWorkspaceId,
        userId: outsiderId,
        role: 'owner',
        createdAt: now,
        updatedAt: now
      }
    );

    memberToken = signAccessToken({ userId: String(memberId), email: 'member@example.com' });
    guestToken = signAccessToken({ userId: String(guestId), email: 'guest@example.com' });
    outsiderToken = signAccessToken({ userId: String(outsiderId), email: 'outsider@example.com' });
  });

  it('creates root and nested pages, builds page-tree, and enforces RBAC and tenant isolation', async () => {
    const guestCreate = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ title: 'Unauthorized Create' });
    expect(guestCreate.status).toBe(403);

    const unsafeCover = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Unsafe Cover', coverUrl: 'javascript:alert(1)' });
    expect(unsafeCover.status).toBe(400);
    expect(unsafeCover.body.error.code).toBe('VALIDATION_ERROR');

    const root1 = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Engineering Handbook', icon: '📘' });
    expect(root1.status).toBe(201);
    expect(root1.body.data.orderIndex).toBe(0);

    const root2 = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Meeting Notes' });
    expect(root2.status).toBe(201);
    expect(root2.body.data.orderIndex).toBe(1);

    const child = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Backend Guidelines', parentPageId: root1.body.data.id });
    expect(child.status).toBe(201);
    expect(child.body.data.parentPageId).toBe(root1.body.data.id);

    // Cross-workspace parent must fail
    const foreignPage = await request(app)
      .post(`/api/v1/workspaces/${String(otherWorkspaceId)}/pages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ title: 'Foreign Page' });

    const crossParent = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Cross Tenant', parentPageId: foreignPage.body.data.id });
    expect(crossParent.status).toBe(404);

    // Guest can view page-tree and flat pages, outsider cannot
    const treeRes = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${guestToken}`);
    expect(treeRes.status).toBe(200);
    expect(treeRes.body.data).toHaveLength(2);
    expect(treeRes.body.data[0].title).toBe('Engineering Handbook');
    expect(treeRes.body.data[0].children).toHaveLength(1);
    expect(treeRes.body.data[0].children[0].title).toBe('Backend Guidelines');

    const flatRes = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(flatRes.status).toBe(200);
    expect(flatRes.body.data).toHaveLength(3);
    expect(flatRes.body.meta.total).toBe(3);

    const outsiderTree = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderTree.status).toBe(403);
  });

  it('reorders sibling pages and moves them between parents with compact indexes', async () => {
    const create = async (title: string, parentPageId?: string) => {
      const response = await request(app)
        .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ title, ...(parentPageId ? { parentPageId } : {}) });
      expect(response.status).toBe(201);
      return response.body.data as { id: string; orderIndex: number; parentPageId: string | null };
    };
    const first = await create('First');
    const second = await create('Second');
    const third = await create('Third');
    const parent = await create('Parent');
    const child = await create('Child', parent.id);

    const reordered = await request(app)
      .post(`/api/v1/pages/${third.id}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: null, orderIndex: 0 });
    expect(reordered.status).toBe(200);
    const moved = await request(app)
      .post(`/api/v1/pages/${third.id}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: parent.id, orderIndex: 0 });
    expect(moved.status).toBe(200);
    expect(moved.body.data.parentPageId).toBe(parent.id);

    const tree = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(tree.body.data.map((page: { id: string }) => page.id)).toEqual([
      first.id,
      second.id,
      parent.id
    ]);
    expect(tree.body.data.map((page: { orderIndex: number }) => page.orderIndex)).toEqual([0, 1, 2]);
    expect(tree.body.data[2].children.map((page: { id: string }) => page.id)).toEqual([
      third.id,
      child.id
    ]);
    expect(tree.body.data[2].children.map((page: { orderIndex: number }) => page.orderIndex)).toEqual([0, 1]);

    const cycle = await request(app)
      .post(`/api/v1/pages/${parent.id}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: child.id, orderIndex: 0 });
    expect(cycle.status).toBe(400);
    expect(cycle.body.error.code).toBe('PAGE_CYCLE_DETECTED');
  });

  it('rejects reorder without transaction support and preserves every sibling order', async () => {
    stores.transactionsSupported = false;
    const first = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'First' });
    const second = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Second' });

    const unsupported = await request(app)
      .post(`/api/v1/pages/${second.body.data.id}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: null, orderIndex: 0 });
    expect(unsupported.status).toBe(503);
    expect(unsupported.body.error.code).toBe('TRANSACTIONS_REQUIRED');

    const guest = await request(app)
      .post(`/api/v1/pages/${second.body.data.id}/reorder`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ parentPageId: null, orderIndex: 0 });
    expect(guest.status).toBe(403);

    const tree = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(tree.body.data.map((page: { id: string }) => page.id)).toEqual([
      first.body.data.id,
      second.body.data.id
    ]);
    expect(tree.body.data.map((page: { orderIndex: number }) => page.orderIndex)).toEqual([0, 1]);

    const malformed = await request(app)
      .post(`/api/v1/pages/${second.body.data.id}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: 'not-an-object-id', orderIndex: 0 });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('prevents self-parenting, cycles, and exceeding max nesting depth of 8', async () => {
    let parentId: string | null = null;
    const createdIds: string[] = [];

    for (let level = 1; level <= 8; level += 1) {
      const res = await request(app)
        .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ title: `Level ${level}`, parentPageId: parentId });
      expect(res.status).toBe(201);
      parentId = res.body.data.id as string;
      createdIds.push(parentId);
    }

    // Level 9 must be rejected
    const tooDeep = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Level 9', parentPageId: parentId });
    expect(tooDeep.status).toBe(400);
    expect(tooDeep.body.error.code).toBe('MAX_PAGE_DEPTH_EXCEEDED');

    // Self-parenting rejected
    const unsafeHierarchyPatch = await request(app)
      .patch(`/api/v1/pages/${createdIds[0]}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: createdIds[0] });
    expect(unsafeHierarchyPatch.status).toBe(400);
    expect(unsafeHierarchyPatch.body.error.code).toBe('VALIDATION_ERROR');

    const selfParent = await request(app)
      .post(`/api/v1/pages/${createdIds[0]}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: createdIds[0], orderIndex: 0 });
    expect(selfParent.status).toBe(400);
    expect(selfParent.body.error.code).toBe('PAGE_CYCLE_DETECTED');

    // Moving root under its own descendant rejected (cycle)
    const cycleAttempt = await request(app)
      .post(`/api/v1/pages/${createdIds[0]}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: createdIds[2], orderIndex: 0 });
    expect(cycleAttempt.status).toBe(400);
    expect(cycleAttempt.body.error.code).toBe('PAGE_CYCLE_DETECTED');
  });

  it('cascades soft-delete to descendants and restores batch or detaches orphaned child', async () => {
    const root = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Root' });
    const child = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Child', parentPageId: root.body.data.id });
    const grandChild = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Grandchild', parentPageId: child.body.data.id });

    // Soft delete root cascades to child and grandchild
    const delRes = await request(app)
      .delete(`/api/v1/pages/${root.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deletedCount).toBe(3);

    const hiddenGet = await request(app)
      .get(`/api/v1/pages/${grandChild.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(hiddenGet.status).toBe(404);

    const trashGet = await request(app)
      .get(`/api/v1/pages/${grandChild.body.data.id}?includeDeleted=true`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(trashGet.status).toBe(200);
    expect(trashGet.body.data.isDeleted).toBe(true);

    // Restoring only child while root stays deleted detaches child to root level
    const restoreChild = await request(app)
      .post(`/api/v1/pages/${child.body.data.id}/restore`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(restoreChild.status).toBe(200);
    expect(restoreChild.body.data.restoredCount).toBe(2);
    expect(restoreChild.body.data.page.parentPageId).toBeNull();

    const treeAfterPartialRestore = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(treeAfterPartialRestore.body.data).toHaveLength(1);
    expect(treeAfterPartialRestore.body.data[0].title).toBe('Child');
    expect(treeAfterPartialRestore.body.data[0].children[0].title).toBe('Grandchild');
  });

  it('executes requireAuth exactly once on /workspaces/:wId/pages and /page-tree routes', async () => {
    const { UserModel } = await import('../users/users.model.js');
    const findByIdSpy = vi.spyOn(UserModel, 'findById');

    findByIdSpy.mockClear();
    const pagesRes = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(pagesRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const treeRes = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(treeRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const createRes = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Single Auth Page' });
    expect(createRes.status).toBe(201);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockRestore();
  });

  it('validates parentDepth + subtreeHeight on restore and detaches multi-level subtrees that would exceed MAX_PAGE_TREE_DEPTH', async () => {
    // Build chain L1 -> L2 -> L3 -> L4 -> L5 -> L6 (depth 6)
    let parentId: string | null = null;
    const chainIds: string[] = [];
    for (let level = 1; level <= 6; level += 1) {
      const res = await request(app)
        .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ title: `L${level}`, parentPageId: parentId });
      expect(res.status).toBe(201);
      parentId = res.body.data.id as string;
      chainIds.push(parentId);
    }

    // Build 3-level subtree S1 -> S2 -> S3 (height 3) under L5 (depth 5 + 3 = 8, valid)
    const s1 = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'S1', parentPageId: chainIds[4] });
    expect(s1.status).toBe(201);
    const s2 = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'S2', parentPageId: s1.body.data.id });
    expect(s2.status).toBe(201);
    const s3 = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'S3', parentPageId: s2.body.data.id });
    expect(s3.status).toBe(201);

    // Soft delete S1 (cascades S1 -> S2 -> S3)
    const delSubtree = await request(app)
      .delete(`/api/v1/pages/${s1.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delSubtree.status).toBe(200);
    expect(delSubtree.body.data.deletedCount).toBe(3);

    // While L5 is at depth 5, restoring S1 keeps it under L5 (5 + 3 = 8 <= 8)
    const restoreFits = await request(app)
      .post(`/api/v1/pages/${s1.body.data.id}/restore`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(restoreFits.status).toBe(200);
    expect(restoreFits.body.data.restoredCount).toBe(3);
    expect(restoreFits.body.data.page.parentPageId).toBe(chainIds[4]);

    // Soft delete S1 again, then move S1's parent L5 deeper? Let's instead attach a 3-level
    // subtree under L6 after creating it at root, OR delete S1 while under L6?
    // Move S1 under L4? Wait: create a new 3-level subtree under L5, delete it, then move L5 under another root so L5 reaches depth 6!
    const delSubtreeAgain = await request(app)
      .delete(`/api/v1/pages/${s1.body.data.id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delSubtreeAgain.status).toBe(200);

    // Move L1 under a new root X so L5 shifts from depth 5 to depth 6 (L6 was deleted? No, L6 is child of L5, wait: L6 is at depth 6, so moving L1 under X makes L1=2..L5=6..L6=7 <= 8!).
    const extraRoot = await request(app)
      .post(`/api/v1/workspaces/${String(workspaceId)}/pages`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ title: 'Extra Root' });
    expect(extraRoot.status).toBe(201);

    const shiftL1 = await request(app)
      .post(`/api/v1/pages/${chainIds[0]}/reorder`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: extraRoot.body.data.id, orderIndex: 0 });
    expect(shiftL1.status).toBe(200);

    // Now L5 is at depth 6; restoring S1 (height 3) under L5 would reach depth 9 > 8,
    // so S1 is detached to root while keeping S1 -> S2 -> S3 intact.
    const restoreDetached = await request(app)
      .post(`/api/v1/pages/${s1.body.data.id}/restore`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(restoreDetached.status).toBe(200);
    expect(restoreDetached.body.data.restoredCount).toBe(3);
    expect(restoreDetached.body.data.page.parentPageId).toBeNull();

    const tree = await request(app)
      .get(`/api/v1/workspaces/${String(workspaceId)}/page-tree`)
      .set('Authorization', `Bearer ${memberToken}`);
    const restoredRoot = tree.body.data.find((n: { title: string }) => n.title === 'S1');
    expect(restoredRoot).toBeDefined();
    expect(restoredRoot.children[0].title).toBe('S2');
    expect(restoredRoot.children[0].children[0].title).toBe('S3');
  });
});
