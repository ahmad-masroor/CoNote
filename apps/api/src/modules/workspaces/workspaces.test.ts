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

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[],
  workspaces: [] as StoredWorkspace[],
  memberships: [] as StoredMembership[],
  failNextMembershipCreate: false,
  failNextTargetPromote: false,
  failNextWorkspaceOwnerUpdate: false,
  failNextActorDemote: false
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
}));

vi.mock('../../db/transaction.js', () => ({
  withOptionalTransaction: async <T>(work: (session: null) => Promise<T>): Promise<T> => work(null)
}));

vi.mock('../notifications/notifications.service.js', () => ({
  createNotification: vi.fn(async () => null)
}));

vi.mock('../users/users.model.js', () => {
  function stripPassword(user: StoredUser) {
    const { passwordHash: _ignored, ...rest } = user;
    return rest;
  }

  return {
    toUserSummary: (user: StoredUser) => ({
      id: String(user._id),
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl ?? null,
      color: user.color
    }),
    UserModel: {
      findById: (id: string | Types.ObjectId) => ({
        lean: () => ({
          exec: async () => {
            const found = stores.users.find((u) => String(u._id) === String(id));
            return found ? stripPassword(found) : null;
          }
        })
      }),
      findOne: (filter: { email?: string }) => ({
        lean: () => ({
          exec: async () => {
            const found = stores.users.find((u) => u.email === filter.email);
            return found ? stripPassword(found) : null;
          }
        })
      }),
      find: (filter: { _id: { $in: Array<Types.ObjectId | string> } }) => ({
        lean: () => ({
          exec: async () => {
            const ids = new Set(filter._id.$in.map(String));
            return stores.users.filter((u) => ids.has(String(u._id))).map(stripPassword);
          }
        })
      })
    }
  };
});

vi.mock('./workspaces.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  function applyWorkspaceFilter(filter: Record<string, unknown>, ws: StoredWorkspace): boolean {
    if (filter._id && typeof filter._id === 'object' && '$in' in filter._id) {
      const ids = new Set(((filter._id as { $in: unknown[] }).$in ?? []).map(String));
      if (!ids.has(String(ws._id))) return false;
    }
    if (filter.isArchived !== undefined && ws.isArchived !== filter.isArchived) {
      return false;
    }
    if (filter.slug !== undefined && ws.slug !== filter.slug) {
      return false;
    }
    return true;
  }

  return {
    toWorkspaceDto: (ws: StoredWorkspace, role?: StoredMembership['role']) => ({
      id: String(ws._id),
      name: ws.name,
      slug: ws.slug,
      ownerId: String(ws.ownerId),
      isArchived: ws.isArchived,
      ...(role ? { role } : {}),
      createdAt: ws.createdAt.toISOString(),
      updatedAt: ws.updatedAt.toISOString()
    }),
    toWorkspaceMemberDto: (
      m: StoredMembership,
      user?: { id: string; email: string; fullName: string; avatarUrl: string | null; color: string }
    ) => ({
      id: String(m._id),
      workspaceId: String(m.workspaceId),
      userId: String(m.userId),
      role: m.role,
      ...(user ? { user } : {}),
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString()
    }),
    WorkspaceModel: {
      findOne: (filter: Record<string, unknown>) => ({
        lean: () => ({
          exec: async () =>
            stores.workspaces.find((w) => applyWorkspaceFilter(filter, w)) ?? null
        })
      }),
      findById: (id: string | Types.ObjectId) => ({
        lean: () => ({
          exec: async () => stores.workspaces.find((w) => String(w._id) === String(id)) ?? null
        })
      }),
      countDocuments: (filter: Record<string, unknown>) => ({
        exec: async () => stores.workspaces.filter((w) => applyWorkspaceFilter(filter, w)).length
      }),
      find: (filter: Record<string, unknown>) => {
        let skipVal = 0;
        let limitVal = 100;
        const query = {
          sort: () => query,
          skip: (n: number) => {
            skipVal = n;
            return query;
          },
          limit: (n: number) => {
            limitVal = n;
            return query;
          },
          lean: () => query,
          exec: async () =>
            stores.workspaces
              .filter((w) => applyWorkspaceFilter(filter, w))
              .slice(skipVal, skipVal + limitVal)
        };
        return query;
      },
      create: async (doc: {
        name: string;
        slug: string;
        ownerId: string | Types.ObjectId;
        isArchived: boolean;
      }) => {
        if (stores.workspaces.some((w) => w.slug === doc.slug)) {
          const err = new Error('Duplicate slug') as Error & { code: number };
          err.code = 11000;
          throw err;
        }
        const now = new Date();
        const stored: StoredWorkspace = {
          _id: new MongooseTypes.ObjectId(),
          name: doc.name,
          slug: doc.slug,
          ownerId: new MongooseTypes.ObjectId(String(doc.ownerId)),
          isArchived: doc.isArchived,
          createdAt: now,
          updatedAt: now
        };
        stores.workspaces.push(stored);
        return { ...stored, toObject: () => ({ ...stored }) };
      },
      findOneAndUpdate: (
        filter: { _id: string | Types.ObjectId; ownerId?: string | Types.ObjectId },
        update: { $set: Partial<Pick<StoredWorkspace, 'name' | 'slug' | 'isArchived' | 'ownerId'>> }
      ) => {
        const execute = async () => {
          if (stores.failNextWorkspaceOwnerUpdate && update.$set.ownerId !== undefined) {
            stores.failNextWorkspaceOwnerUpdate = false;
            throw new Error('Simulated workspace ownerId update failure');
          }
          const ws = stores.workspaces.find(
            (w) =>
              String(w._id) === String(filter._id) &&
              (filter.ownerId === undefined || String(w.ownerId) === String(filter.ownerId))
          );
          if (!ws) return null;
          if (update.$set.name !== undefined) ws.name = update.$set.name;
          if (update.$set.slug !== undefined) ws.slug = update.$set.slug;
          if (update.$set.isArchived !== undefined) ws.isArchived = update.$set.isArchived;
          if (update.$set.ownerId !== undefined) {
            ws.ownerId = new MongooseTypes.ObjectId(String(update.$set.ownerId));
          }
          ws.updatedAt = new Date();
          return ws;
        };
        return {
          lean: () => ({ exec: execute }),
          exec: execute
        };
      },
      findByIdAndUpdate: (
        id: string,
        update: { $set: Partial<Pick<StoredWorkspace, 'name' | 'slug' | 'isArchived' | 'ownerId'>> }
      ) => {
        const execute = async () => {
          const ws = stores.workspaces.find((w) => String(w._id) === String(id));
          if (!ws) return null;
          if (update.$set.name !== undefined) ws.name = update.$set.name;
          if (update.$set.slug !== undefined) ws.slug = update.$set.slug;
          if (update.$set.isArchived !== undefined) ws.isArchived = update.$set.isArchived;
          if (update.$set.ownerId !== undefined) {
            ws.ownerId = new MongooseTypes.ObjectId(String(update.$set.ownerId));
          }
          ws.updatedAt = new Date();
          return ws;
        };
        return {
          lean: () => ({ exec: execute }),
          exec: execute
        };
      },
      deleteOne: (filter: { _id: Types.ObjectId }) => ({
        exec: async () => {
          const idx = stores.workspaces.findIndex((w) => String(w._id) === String(filter._id));
          if (idx >= 0) stores.workspaces.splice(idx, 1);
          return { deletedCount: idx >= 0 ? 1 : 0 };
        }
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
      }),
      countDocuments: (filter: { workspaceId?: string; userId?: string }) => ({
        exec: async () =>
          stores.memberships.filter(
            (m) =>
              (filter.workspaceId ? String(m.workspaceId) === String(filter.workspaceId) : true) &&
              (filter.userId ? String(m.userId) === String(filter.userId) : true)
          ).length
      }),
      find: (filter: { workspaceId?: string; userId?: string }) => {
        let skipVal = 0;
        let limitVal = 100;
        const query = {
          sort: () => query,
          skip: (n: number) => {
            skipVal = n;
            return query;
          },
          limit: (n: number) => {
            limitVal = n;
            return query;
          },
          lean: () => query,
          exec: async () =>
            stores.memberships
              .filter(
                (m) =>
                  (filter.workspaceId
                    ? String(m.workspaceId) === String(filter.workspaceId)
                    : true) &&
                  (filter.userId ? String(m.userId) === String(filter.userId) : true)
              )
              .slice(skipVal, skipVal + limitVal)
        };
        return query;
      },
      create: async (doc: {
        workspaceId: string | Types.ObjectId;
        userId: string | Types.ObjectId;
        role: StoredMembership['role'];
      }) => {
        if (stores.failNextMembershipCreate) {
          stores.failNextMembershipCreate = false;
          throw new Error('Simulated membership write failure');
        }
        const now = new Date();
        const stored: StoredMembership = {
          _id: new MongooseTypes.ObjectId(),
          workspaceId: new MongooseTypes.ObjectId(String(doc.workspaceId)),
          userId: new MongooseTypes.ObjectId(String(doc.userId)),
          role: doc.role,
          createdAt: now,
          updatedAt: now
        };
        stores.memberships.push(stored);
        return { ...stored, toObject: () => ({ ...stored }) };
      },
      findOneAndUpdate: (
        filter: {
          workspaceId: string;
          userId: string;
          role?: StoredMembership['role'];
        },
        update: { $set: { role: StoredMembership['role'] } }
      ) => {
        const execute = async () => {
          if (
            stores.failNextTargetPromote &&
            update.$set.role === 'owner'
          ) {
            stores.failNextTargetPromote = false;
            throw new Error('Simulated target membership promotion failure');
          }
          if (
            stores.failNextActorDemote &&
            filter.role === 'owner' &&
            update.$set.role === 'admin'
          ) {
            stores.failNextActorDemote = false;
            throw new Error('Simulated actor membership demotion failure');
          }
          const m = stores.memberships.find(
            (item) =>
              String(item.workspaceId) === String(filter.workspaceId) &&
              String(item.userId) === String(filter.userId) &&
              (filter.role === undefined || item.role === filter.role)
          );
          if (!m) return null;
          m.role = update.$set.role;
          m.updatedAt = new Date();
          return m;
        };
        return {
          lean: () => ({ exec: execute }),
          exec: execute
        };
      },
      deleteOne: (filter: { _id: Types.ObjectId }) => ({
        exec: async () => {
          const idx = stores.memberships.findIndex((m) => String(m._id) === String(filter._id));
          if (idx >= 0) stores.memberships.splice(idx, 1);
          return { deletedCount: idx >= 0 ? 1 : 0 };
        }
      })
    }
  };
});

import { createApp } from '../../app.js';

describe('Workspaces & RBAC endpoints', () => {
  const app = createApp();
  let ownerId: Types.ObjectId;
  let memberId: Types.ObjectId;
  let outsiderId: Types.ObjectId;
  let ownerToken: string;
  let memberToken: string;
  let outsiderToken: string;

  beforeEach(() => {
    stores.users.length = 0;
    stores.workspaces.length = 0;
    stores.memberships.length = 0;
    stores.failNextMembershipCreate = false;
    stores.failNextTargetPromote = false;
    stores.failNextWorkspaceOwnerUpdate = false;
    stores.failNextActorDemote = false;

    ownerId = new Types.ObjectId();
    memberId = new Types.ObjectId();
    outsiderId = new Types.ObjectId();
    const now = new Date();

    stores.users.push(
      {
        _id: ownerId,
        email: 'owner@example.com',
        passwordHash: 'hashed',
        fullName: 'Workspace Owner',
        avatarUrl: null,
        color: '#2563EB',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: memberId,
        email: 'member@example.com',
        passwordHash: 'hashed',
        fullName: 'Workspace Member',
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

    ownerToken = signAccessToken({ userId: String(ownerId), email: 'owner@example.com' });
    memberToken = signAccessToken({ userId: String(memberId), email: 'member@example.com' });
    outsiderToken = signAccessToken({ userId: String(outsiderId), email: 'outsider@example.com' });
  });

  it('creates workspaces, assigns owner membership, enforces slug uniqueness, and rolls back on failure', async () => {
    const res = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Product Engineering' });

    expect(res.status).toBe(201);
    expect(res.body.data.slug).toBe('product-engineering');
    expect(res.body.data.role).toBe('owner');
    expect(stores.memberships).toHaveLength(1);

    const dupSlug = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Duplicate', slug: 'product-engineering' });

    expect(dupSlug.status).toBe(409);
    expect(dupSlug.body.error.code).toBe('WORKSPACE_SLUG_EXISTS');

    stores.failNextMembershipCreate = true;
    const failedCreate = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Rollback Test', slug: 'rollback-test' });
    expect(failedCreate.status).toBe(500);
    expect(stores.workspaces.some((w) => w.slug === 'rollback-test')).toBe(false);
  });

  it('lists workspaces scoped to membership and supports archiving', async () => {
    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Alpha Team', slug: 'alpha-team' });

    const workspaceId = ws.body.data.id;

    const ownerList = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.data).toHaveLength(1);
    expect(ownerList.body.meta.total).toBe(1);

    const outsiderList = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.data).toHaveLength(0);

    const outsiderGet = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderGet.status).toBe(403);

    const archived = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(archived.status).toBe(200);
    expect(archived.body.data.isArchived).toBe(true);

    const activeOnly = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(activeOnly.body.data).toHaveLength(0);

    const withArchived = await request(app)
      .get('/api/v1/workspaces?includeArchived=true')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(withArchived.body.data).toHaveLength(1);
  });

  it('manages workspace invitations, role updates, ownership transfer, and removal with RBAC', async () => {
    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Design Hub', slug: 'design-hub' });
    const workspaceId = ws.body.data.id;

    // Invite member
    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'member@example.com', role: 'member' });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.data.role).toBe('member');
    expect(inviteRes.body.data.user.email).toBe('member@example.com');

    // Member cannot update workspace settings or invite others
    const memberRename = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'Hacked Name' });
    expect(memberRename.status).toBe(403);

    // Owner promotes member to admin
    const promoteAdmin = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'admin' });
    expect(promoteAdmin.status).toBe(200);
    expect(promoteAdmin.body.data.role).toBe('admin');

    // Admin can rename workspace, but cannot archive it or invite another admin
    const adminRename = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'Design Studio' });
    expect(adminRename.status).toBe(200);
    expect(adminRename.body.data.name).toBe('Design Studio');

    const adminDelete = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(adminDelete.status).toBe(403);

    const adminInviteAdmin = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ email: 'outsider@example.com', role: 'admin' });
    expect(adminInviteAdmin.status).toBe(403);

    // Admin invites outsider as guest
    const adminInviteGuest = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ email: 'outsider@example.com', role: 'guest' });
    expect(adminInviteGuest.status).toBe(201);

    // List members returns all 3
    const membersList = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(membersList.status).toBe(200);
    expect(membersList.body.data).toHaveLength(3);
    expect(membersList.body.meta.total).toBe(3);

    // Cannot remove owner
    const removeOwner = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${String(ownerId)}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(removeOwner.status).toBe(400);
    expect(removeOwner.body.error.code).toBe('CANNOT_REMOVE_OWNER');

    // Guest can remove themselves
    const selfLeave = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${String(outsiderId)}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(selfLeave.status).toBe(200);
    expect(selfLeave.body.data.removed).toBe(true);

    // Owner transfers ownership to member (who becomes owner; old owner becomes admin)
    const transfer = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(transfer.status).toBe(200);
    expect(transfer.body.data.role).toBe('owner');
  });

  it('rate-limits invite-by-email requests including USER_NOT_FOUND errors', async () => {
    const express = (await import('express')).default;
    const { errorHandler } = await import('../../middleware/errorHandler.js');
    const { createWorkspacesRouter } = await import('./workspaces.router.js');

    const now = new Date();
    const workspaceId = new Types.ObjectId();
    stores.workspaces.push({
      _id: workspaceId,
      name: 'Rate Limited Workspace',
      slug: 'rate-limited-workspace',
      ownerId,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    });
    stores.memberships.push({
      _id: new Types.ObjectId(),
      workspaceId,
      userId: ownerId,
      role: 'owner',
      createdAt: now,
      updatedAt: now
    });

    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.use(
      '/api/v1/workspaces',
      createWorkspacesRouter({ inviteMax: 2, inviteWindowMs: 60_000 })
    );
    limitedApp.use(errorHandler);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await request(limitedApp)
        .post(`/api/v1/workspaces/${String(workspaceId)}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ email: `missing${attempt}@example.com`, role: 'member' });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('USER_NOT_FOUND');
    }

    const blocked = await request(limitedApp)
      .post(`/api/v1/workspaces/${String(workspaceId)}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'missing-final@example.com', role: 'member' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('executes requireAuth exactly once on /workspaces and /workspaces/:id routes', async () => {
    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Single Auth Workspace', slug: 'single-auth-ws' });
    const workspaceId = ws.body.data.id as string;

    const { UserModel } = await import('../users/users.model.js');
    const findByIdSpy = vi.spyOn(UserModel, 'findById');

    findByIdSpy.mockClear();
    const listRes = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const getRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockClear();
    const patchRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Renamed Once' });
    expect(patchRes.status).toBe(200);
    expect(findByIdSpy).toHaveBeenCalledTimes(1);

    findByIdSpy.mockRestore();
  });

  it('rejects rename, invite, role change, and member removal in archived workspaces while allowing unarchive', async () => {
    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Archive Guard WS', slug: 'archive-guard-ws' });
    const workspaceId = ws.body.data.id as string;

    const inviteMember = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'member@example.com', role: 'member' });
    expect(inviteMember.status).toBe(201);

    const archiveRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.isArchived).toBe(true);

    // 1. Rename rejected
    const renameRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Should Fail' });
    expect(renameRes.status).toBe(400);
    expect(renameRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    // 2. Invite rejected
    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'outsider@example.com', role: 'guest' });
    expect(inviteRes.status).toBe(400);
    expect(inviteRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    // 3. Role change rejected
    const roleRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'admin' });
    expect(roleRes.status).toBe(400);
    expect(roleRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    // 4. Member removal rejected (both admin kick and self-leave)
    const removeRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(removeRes.status).toBe(400);
    expect(removeRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    const selfLeaveRes = await request(app)
      .delete(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(selfLeaveRes.status).toBe(400);
    expect(selfLeaveRes.body.error.code).toBe('WORKSPACE_ARCHIVED');

    // Owner can still unarchive the workspace
    const unarchiveRes = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isArchived: false });
    expect(unarchiveRes.status).toBe(200);
    expect(unarchiveRes.body.data.isArchived).toBe(false);
  });

  it('prevents split ownership by compensating when any write fails during ownership transfer', async () => {
    const ws = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Transfer Safety WS', slug: 'transfer-safety-ws' });
    const workspaceId = ws.body.data.id as string;

    await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'member@example.com', role: 'admin' });

    const assertOriginalOwnershipIntact = () => {
      const storedWs = stores.workspaces.find((w) => String(w._id) === workspaceId)!;
      const ownerMem = stores.memberships.find(
        (m) => String(m.workspaceId) === workspaceId && String(m.userId) === String(ownerId)
      )!;
      const targetMem = stores.memberships.find(
        (m) => String(m.workspaceId) === workspaceId && String(m.userId) === String(memberId)
      )!;
      expect(String(storedWs.ownerId)).toBe(String(ownerId));
      expect(ownerMem.role).toBe('owner');
      expect(targetMem.role).toBe('admin');
    };

    // Failure at Write 1: promote target membership
    stores.failNextTargetPromote = true;
    const failWrite1 = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(failWrite1.status).toBe(500);
    assertOriginalOwnershipIntact();

    // Failure at Write 2: update workspace.ownerId -> compensates Write 1
    stores.failNextWorkspaceOwnerUpdate = true;
    const failWrite2 = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(failWrite2.status).toBe(500);
    assertOriginalOwnershipIntact();

    // Failure at Write 3: demote previous owner -> compensates Writes 2 and 1
    stores.failNextActorDemote = true;
    const failWrite3 = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(failWrite3.status).toBe(500);
    assertOriginalOwnershipIntact();

    // Subsequent clean transfer succeeds
    const success = await request(app)
      .patch(`/api/v1/workspaces/${workspaceId}/members/${String(memberId)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'owner' });
    expect(success.status).toBe(200);
    expect(success.body.data.role).toBe('owner');
    const storedWs = stores.workspaces.find((w) => String(w._id) === workspaceId)!;
    const oldOwnerMem = stores.memberships.find(
      (m) => String(m.workspaceId) === workspaceId && String(m.userId) === String(ownerId)
    )!;
    expect(String(storedWs.ownerId)).toBe(String(memberId));
    expect(oldOwnerMem.role).toBe('admin');
  });
});
