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

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[]
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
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
      findOne: (filter: { email?: string }) => ({
        lean: () => ({
          exec: async () => {
            const user = stores.users.find((u) => u.email === filter.email);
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
      }),
      find: (filter: { $or: Array<{ email?: RegExp; fullName?: RegExp }> }) => ({
        limit: (n: number) => ({
          lean: () => ({
            exec: async () => {
              const emailRe = filter.$or[0]?.email;
              const nameRe = filter.$or[1]?.fullName;
              return stores.users
                .filter(
                  (u) =>
                    (emailRe ? emailRe.test(u.email) : false) ||
                    (nameRe ? nameRe.test(u.fullName) : false)
                )
                .slice(0, n)
                .map(stripPassword);
            }
          })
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

  beforeEach(() => {
    stores.users.length = 0;
    aliceId = new Types.ObjectId();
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

  it('enforces exact-email matching to prevent user enumeration while keeping invites working', async () => {
    const partialEmail = await request(app)
      .get('/api/v1/users/search?email=bob')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(partialEmail.status).toBe(200);
    expect(partialEmail.body.data).toEqual([]);

    const partialName = await request(app)
      .get('/api/v1/users/search?q=Bob')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(partialName.status).toBe(200);
    expect(partialName.body.data).toEqual([]);

    const domainProbe = await request(app)
      .get('/api/v1/users/search?q=@example.com')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(domainProbe.status).toBe(200);
    expect(domainProbe.body.data).toEqual([]);

    const exactEmail = await request(app)
      .get('/api/v1/users/search?email=bob.smith@example.com')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(exactEmail.status).toBe(200);
    expect(exactEmail.body.data).toHaveLength(1);
    expect(exactEmail.body.data[0].email).toBe('bob.smith@example.com');
    expect(exactEmail.body.data[0].passwordHash).toBeUndefined();

    const exactCaseInsensitiveQ = await request(app)
      .get('/api/v1/users/search?q=BOB.SMITH@EXAMPLE.COM')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(exactCaseInsensitiveQ.status).toBe(200);
    expect(exactCaseInsensitiveQ.body.data).toHaveLength(1);
    expect(exactCaseInsensitiveQ.body.data[0].email).toBe('bob.smith@example.com');
  });

  it('rate-limits GET /api/v1/users/search per user and returns 429 RATE_LIMIT_EXCEEDED', async () => {
    const express = (await import('express')).default;
    const { errorHandler } = await import('../../middleware/errorHandler.js');
    const { createUsersRouter } = await import('./users.router.js');

    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.use('/api/v1/users', createUsersRouter({ searchMax: 2 }));
    limitedApp.use(errorHandler);

    for (let i = 0; i < 2; i += 1) {
      const res = await request(limitedApp)
        .get('/api/v1/users/search?email=bob.smith@example.com')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(res.status).toBe(200);
    }

    const blocked = await request(limitedApp)
      .get('/api/v1/users/search?email=bob.smith@example.com')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
