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

interface StoredPreferences {
  userId: string;
  workspaceId: string;
  collapsedPageIds: string[];
  favoritePageIds: string[];
  recentPageIds: string[];
}

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[],
  memberships: [] as Array<{ userId: string; workspaceId: string }>,
  preferences: [] as StoredPreferences[]
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
}));

vi.mock('../permissions/permissions.service.js', () => ({
  assertWorkspaceAccess: async (workspaceId: string, userId: string) => {
    if (!stores.memberships.some(item => item.userId === userId && item.workspaceId === workspaceId)) {
      const { AppError } = await import('../../middleware/errorHandler.js');
      throw new AppError('You do not have access to this workspace', 403, 'FORBIDDEN');
    }
    return { workspace: {}, membership: {} };
  }
}));

vi.mock('./userWorkspacePreferences.model.js', () => ({
  toSidebarPreferences: (value?: Partial<StoredPreferences> | null) => ({
    initialized: Boolean(value),
    collapsedPageIds: value?.collapsedPageIds ?? [],
    favoritePageIds: value?.favoritePageIds ?? [],
    recentPageIds: value?.recentPageIds ?? []
  }),
  UserWorkspacePreferencesModel: {
    findOne: (filter: { userId: string; workspaceId: string }) => ({
      lean: () => ({ exec: async () => stores.preferences.find(item => item.userId === filter.userId && item.workspaceId === filter.workspaceId) ?? null })
    }),
    findOneAndUpdate: (filter: { userId: string; workspaceId: string }, update: { $set: Partial<StoredPreferences> }) => ({
      lean: () => ({ exec: async () => {
        let item = stores.preferences.find(value => value.userId === filter.userId && value.workspaceId === filter.workspaceId);
        if (!item) {
          item = { userId: filter.userId, workspaceId: filter.workspaceId, collapsedPageIds: [], favoritePageIds: [], recentPageIds: [] };
          stores.preferences.push(item);
        }
        Object.assign(item, update.$set);
        return item;
      } })
    })
  }
}));

vi.mock('./users.model.js', () => {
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
    toPublicUser: (user: StoredUser) => ({
      id: String(user._id),
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl ?? null,
      color: user.color,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString()
    }),
    UserModel: {
      findById: (id: string | Types.ObjectId) => ({
        lean: () => ({
          exec: async () => {
            const user = stores.users.find((u) => String(u._id) === String(id));
            return user ? stripPassword(user) : null;
          }
        })
      }),
      findByIdAndUpdate: (
        id: string,
        update: { $set: Partial<Pick<StoredUser, 'fullName' | 'avatarUrl' | 'color'>> }
      ) => ({
        lean: () => ({
          exec: async () => {
            const user = stores.users.find((u) => String(u._id) === String(id));
            if (!user) return null;
            if (update.$set.fullName !== undefined) user.fullName = update.$set.fullName;
            if (update.$set.avatarUrl !== undefined) user.avatarUrl = update.$set.avatarUrl;
            if (update.$set.color !== undefined) user.color = update.$set.color;
            user.updatedAt = new Date();
            return stripPassword(user);
          }
        })
      })
    }
  };
});

import { createApp } from '../../app.js';

describe('Users endpoints', () => {
  const app = createApp();
  let aliceId: Types.ObjectId;
  let aliceToken: string;
  let workspaceId: Types.ObjectId;
  let bobToken: string;

  beforeEach(() => {
    stores.users.length = 0;
    stores.memberships.length = 0;
    stores.preferences.length = 0;
    aliceId = new Types.ObjectId();
    workspaceId = new Types.ObjectId();
    stores.memberships.push({ userId: String(aliceId), workspaceId: String(workspaceId) });
    const bobId = new Types.ObjectId();
    const now = new Date();

    stores.users.push(
      {
        _id: aliceId,
        email: 'alice@example.com',
        passwordHash: 'hashed',
        fullName: 'Alice Initial',
        avatarUrl: null,
        color: '#2563EB',
        createdAt: now,
        updatedAt: now
      },
      {
        _id: bobId,
        email: 'bob.smith@example.com',
        passwordHash: 'hashed',
        fullName: 'Bob Smith',
        avatarUrl: null,
        color: '#059669',
        createdAt: now,
        updatedAt: now
      }
    );

    aliceToken = signAccessToken({ userId: String(aliceId), email: 'alice@example.com' });
    bobToken = signAccessToken({ userId: String(bobId), email: 'bob.smith@example.com' });
  });

  it('returns the current user profile via GET /api/v1/users/me', async () => {
    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe('alice@example.com');
    expect(res.body.data.passwordHash).toBeUndefined();
  });

  it('updates profile fields via PATCH /api/v1/users/me and validates input', async () => {
    const bad = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ color: 'not-a-hex' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const unsafeAvatar = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ avatarUrl: 'javascript:alert(1)' });
    expect(unsafeAvatar.status).toBe(400);
    expect(unsafeAvatar.body.error.code).toBe('VALIDATION_ERROR');

    const res = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        fullName: 'Alice Updated',
        avatarUrl: 'https://example.com/avatar.png',
        color: '#7C3AED'
      });

    expect(res.status).toBe(200);
    expect(res.body.data.fullName).toBe('Alice Updated');
    expect(res.body.data.avatarUrl).toBe('https://example.com/avatar.png');
    expect(res.body.data.color).toBe('#7C3AED');
  });

  it('reads empty workspace preferences and persists normalized, partial updates per user and workspace', async () => {
    const path = `/api/v1/users/${String(workspaceId)}/sidebar-preferences`;
    const initial = await request(app).get(path).set('Authorization', `Bearer ${aliceToken}`);
    expect(initial.status).toBe(200);
    expect(initial.body.data).toEqual({ initialized: false, collapsedPageIds: [], favoritePageIds: [], recentPageIds: [] });

    const ids = Array.from({ length: 10 }, () => new Types.ObjectId().toString());
    const saved = await request(app).patch(path).set('Authorization', `Bearer ${aliceToken}`).send({
      favoritePageIds: [ids[0], ids[0], ids[1]],
      recentPageIds: ids
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data.favoritePageIds).toEqual(ids.slice(0, 2));
    expect(saved.body.data.recentPageIds).toEqual(ids.slice(0, 8));

    const partial = await request(app).patch(path).set('Authorization', `Bearer ${aliceToken}`).send({ collapsedPageIds: [ids[2]] });
    expect(partial.status).toBe(200);
    expect(partial.body.data.collapsedPageIds).toEqual([ids[2]]);
    expect(partial.body.data.favoritePageIds).toEqual(ids.slice(0, 2));

    const otherWorkspace = String(new Types.ObjectId());
    stores.memberships.push({ userId: String(aliceId), workspaceId: otherWorkspace });
    const isolated = await request(app).get(`/api/v1/users/${otherWorkspace}/sidebar-preferences`).set('Authorization', `Bearer ${aliceToken}`);
    expect(isolated.status).toBe(200);
    expect(isolated.body.data).toEqual({ initialized: false, collapsedPageIds: [], favoritePageIds: [], recentPageIds: [] });
  });

  it('requires workspace membership and validates sidebar preference payloads', async () => {
    const path = `/api/v1/users/${String(workspaceId)}/sidebar-preferences`;
    expect((await request(app).get(path)).status).toBe(401);

    const forbidden = await request(app).get(path).set('Authorization', `Bearer ${bobToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const malformed = await request(app).patch(path).set('Authorization', `Bearer ${aliceToken}`).send({ favoritePageIds: ['not-an-id'] });
    expect(malformed.status).toBe(400);
    const unknown = await request(app).patch(path).set('Authorization', `Bearer ${aliceToken}`).send({ recentPageIds: [], userId: String(aliceId) });
    expect(unknown.status).toBe(400);
    const empty = await request(app).patch(path).set('Authorization', `Bearer ${aliceToken}`).send({});
    expect(empty.status).toBe(400);
  });
});
