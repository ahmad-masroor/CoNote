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
  pages: [] as StoredPage[]
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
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
    if (filter._id && typeof filter._id === 'object' && '$in' in filter._id) {
      const ids = new Set(((filter._id as { $in: unknown[] }).$in ?? []).map(String));
      if (!ids.has(String(page._id))) return false;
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
      findById: (id: string | Types.ObjectId) => ({
        lean: () => ({
          exec: async () => stores.pages.find((p) => String(p._id) === String(id)) ?? null
        })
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
    const selfParent = await request(app)
      .patch(`/api/v1/pages/${createdIds[0]}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: createdIds[0] });
    expect(selfParent.status).toBe(400);
    expect(selfParent.body.error.code).toBe('INVALID_PAGE_HIERARCHY');

    // Moving root under its own descendant rejected (cycle)
    const cycleAttempt = await request(app)
      .patch(`/api/v1/pages/${createdIds[0]}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ parentPageId: createdIds[2] });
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
});
