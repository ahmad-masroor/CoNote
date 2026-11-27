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

interface StoredSession {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  familyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredRefreshToken {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenHash: string | null;
  createdAt: Date;
}

const stores = vi.hoisted(() => ({
  users: [] as StoredUser[],
  sessions: [] as StoredSession[],
  refreshTokens: [] as StoredRefreshToken[]
}));

vi.mock('../../db/connection.js', () => ({
  getDatabaseStatus: () => ({ status: 'connected', isConnected: true, readyState: 1 })
}));

vi.mock('../../db/transaction.js', () => ({
  withOptionalTransaction: async <T>(work: (session: null) => Promise<T>): Promise<T> => work(null)
}));

vi.mock('../users/users.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  function stripPassword(user: StoredUser, includePassword: boolean) {
    if (includePassword) {
      return { ...user };
    }
    const { passwordHash: _ignored, ...rest } = user;
    return rest;
  }

  function makeQuery(resolveValue: () => StoredUser | StoredUser[] | null) {
    let includePassword = false;
    const query = {
      select: (fields: string) => {
        if (fields.includes('+passwordHash')) includePassword = true;
        return query;
      },
      lean: () => query,
      limit: () => query,
      exec: async () => {
        const val = resolveValue();
        if (Array.isArray(val)) {
          return val.map((u) => stripPassword(u, includePassword));
        }
        return val ? stripPassword(val, includePassword) : null;
      }
    };
    return query;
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
      findOne: (filter: { email?: string }) =>
        makeQuery(() => stores.users.find((u) => u.email === filter.email) ?? null),
      findById: (id: string | Types.ObjectId) =>
        makeQuery(() => stores.users.find((u) => String(u._id) === String(id)) ?? null),
      create: async (doc: Omit<StoredUser, '_id' | 'createdAt' | 'updatedAt'>) => {
        if (stores.users.some((u) => u.email === doc.email)) {
          const err = new Error('Duplicate key') as Error & { code: number };
          err.code = 11000;
          throw err;
        }
        const now = new Date();
        const stored: StoredUser = {
          _id: new MongooseTypes.ObjectId(),
          ...doc,
          createdAt: now,
          updatedAt: now
        };
        stores.users.push(stored);
        return {
          ...stored,
          toObject: () => ({ ...stored })
        };
      }
    }
  };
});

vi.mock('./session.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  function matchSession(filter: Record<string, unknown>, s: StoredSession): boolean {
    if (filter._id !== undefined && String(s._id) !== String(filter._id)) return false;
    if (filter.userId !== undefined && String(s.userId) !== String(filter.userId)) return false;
    if ('revokedAt' in filter && filter.revokedAt === null && s.revokedAt !== null) return false;
    if (filter.expiresAt && typeof filter.expiresAt === 'object' && '$gt' in filter.expiresAt) {
      const gt = (filter.expiresAt as { $gt: Date }).$gt;
      if (s.expiresAt.getTime() <= gt.getTime()) return false;
    }
    return true;
  }

  return {
    toSessionDto: (session: StoredSession, currentSessionId?: string) => ({
      id: String(session._id),
      userId: String(session.userId),
      userAgent: session.userAgent ?? null,
      ipAddress: session.ipAddress ?? null,
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      createdAt: session.createdAt.toISOString(),
      ...(currentSessionId ? { isCurrent: String(session._id) === currentSessionId } : {})
    }),
    SessionModel: {
      create: async (docs: Array<Omit<StoredSession, '_id' | 'createdAt' | 'updatedAt'>>) => {
        const createdList = docs.map((doc) => {
          const now = new Date();
          const stored: StoredSession = {
            _id: new MongooseTypes.ObjectId(),
            ...doc,
            createdAt: now,
            updatedAt: now
          };
          stores.sessions.push(stored);
          return stored;
        });
        return createdList;
      },
      findById: (id: string | Types.ObjectId) => ({
        lean: () => ({
          exec: async () => stores.sessions.find((s) => String(s._id) === String(id)) ?? null
        })
      }),
      findOne: (filter: Record<string, unknown>) => ({
        lean: () => ({
          exec: async () => stores.sessions.find((s) => matchSession(filter, s)) ?? null
        })
      }),
      find: (filter: Record<string, unknown>) => {
        const query = {
          sort: () => query,
          lean: () => query,
          exec: async () =>
            stores.sessions
              .filter((s) => matchSession(filter, s))
              .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime())
        };
        return query;
      },
      updateOne: (
        filter: Record<string, unknown>,
        update: { $set: Partial<StoredSession> }
      ) => ({
        exec: async () => {
          const record = stores.sessions.find((s) => matchSession(filter, s));
          if (!record) return { modifiedCount: 0 };
          Object.assign(record, update.$set, { updatedAt: new Date() });
          return { modifiedCount: 1 };
        }
      }),
      updateMany: (
        filter: Record<string, unknown>,
        update: { $set: Partial<StoredSession> }
      ) => ({
        exec: async () => {
          let modifiedCount = 0;
          for (const record of stores.sessions) {
            if (matchSession(filter, record)) {
              Object.assign(record, update.$set, { updatedAt: new Date() });
              modifiedCount += 1;
            }
          }
          return { modifiedCount };
        }
      }),
      deleteOne: (filter: { _id: Types.ObjectId }) => ({
        exec: async () => {
          const idx = stores.sessions.findIndex((s) => String(s._id) === String(filter._id));
          if (idx >= 0) stores.sessions.splice(idx, 1);
          return { deletedCount: idx >= 0 ? 1 : 0 };
        }
      })
    }
  };
});

vi.mock('./refreshToken.model.js', async () => {
  const { Types: MongooseTypes } = await import('mongoose');

  return {
    RefreshTokenModel: {
      create: async (
        docOrDocs:
          | {
              sessionId: Types.ObjectId;
              userId: Types.ObjectId;
              tokenHash: string;
              familyId: string;
              expiresAt: Date;
            }
          | Array<{
              sessionId: Types.ObjectId;
              userId: Types.ObjectId;
              tokenHash: string;
              familyId: string;
              expiresAt: Date;
            }>
      ) => {
        const list = Array.isArray(docOrDocs) ? docOrDocs : [docOrDocs];
        const created = list.map((doc) => {
          const stored: StoredRefreshToken = {
            _id: new MongooseTypes.ObjectId(),
            sessionId: doc.sessionId,
            userId: doc.userId,
            tokenHash: doc.tokenHash,
            familyId: doc.familyId,
            expiresAt: doc.expiresAt,
            revokedAt: null,
            replacedByTokenHash: null,
            createdAt: new Date()
          };
          stores.refreshTokens.push(stored);
          return stored;
        });
        return Array.isArray(docOrDocs) ? created : created[0];
      },
      findOne: (filter: { tokenHash: string }) => ({
        exec: async () =>
          stores.refreshTokens.find((t) => t.tokenHash === filter.tokenHash) ?? null
      }),
      findOneAndUpdate: (
        filter: { _id: Types.ObjectId; revokedAt: null },
        update: { $set: { revokedAt: Date; replacedByTokenHash: string } }
      ) => ({
        exec: async () => {
          const record = stores.refreshTokens.find(
            (t) => String(t._id) === String(filter._id) && t.revokedAt === null
          );
          if (!record) return null;
          record.revokedAt = update.$set.revokedAt;
          record.replacedByTokenHash = update.$set.replacedByTokenHash;
          return record;
        }
      }),
      updateMany: (
        filter: {
          familyId?: string;
          sessionId?: string | Types.ObjectId;
          userId?: string | Types.ObjectId;
          revokedAt: null;
        },
        update: { $set: { revokedAt: Date } }
      ) => ({
        exec: async () => {
          let modifiedCount = 0;
          for (const record of stores.refreshTokens) {
            if (filter.familyId !== undefined && record.familyId !== filter.familyId) continue;
            if (filter.sessionId !== undefined && String(record.sessionId) !== String(filter.sessionId)) {
              continue;
            }
            if (filter.userId !== undefined && String(record.userId) !== String(filter.userId)) {
              continue;
            }
            if (record.revokedAt !== null) continue;
            record.revokedAt = update.$set.revokedAt;
            modifiedCount += 1;
          }
          return { acknowledged: true, modifiedCount };
        }
      })
    }
  };
});

import { createApp } from '../../app.js';

describe('Auth & Session Security endpoints', () => {
  const app = createApp();

  beforeEach(() => {
    stores.users.length = 0;
    stores.sessions.length = 0;
    stores.refreshTokens.length = 0;
  });

  it('registers with Argon2id hash, creates persistent session + hashed refresh token, and sets cookie', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('User-Agent', 'CoNote-Vitest/1.0')
      .send({
        email: 'Alice@Example.com',
        password: 'SecurePassword!123',
        fullName: 'Alice Example'
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe('alice@example.com');
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(typeof res.body.data.refreshToken).toBe('string');
    expect(res.headers['set-cookie']?.[0]).toContain('conote_refresh_token=');
    expect(res.headers['set-cookie']?.[0]).toContain('HttpOnly');

    // Stored user password uses Argon2id and never plaintext
    expect(stores.users).toHaveLength(1);
    expect(stores.users[0].passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(stores.users[0].passwordHash).not.toContain('SecurePassword!123');

    // Persistent session created and refresh token stored hashed only
    expect(stores.sessions).toHaveLength(1);
    expect(stores.sessions[0].userAgent).toBe('CoNote-Vitest/1.0');
    expect(stores.refreshTokens).toHaveLength(1);
    expect(stores.refreshTokens[0].tokenHash).not.toBe(res.body.data.refreshToken);
    expect(stores.refreshTokens[0].tokenHash).toHaveLength(64);
  });

  it('rejects duplicate email registration with 409', async () => {
    await request(app).post('/api/v1/auth/register').send({
      email: 'alice@example.com',
      password: 'SecurePassword!123',
      fullName: 'Alice'
    });

    const dup = await request(app).post('/api/v1/auth/register').send({
      email: 'ALICE@example.com',
      password: 'SecurePassword!123',
      fullName: 'Alice Clone'
    });

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('logs in with valid credentials and rejects invalid credentials generically', async () => {
    await request(app).post('/api/v1/auth/register').send({
      email: 'bob@example.com',
      password: 'BobPassword!123',
      fullName: 'Bob Builder'
    });

    const badPass = await request(app).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'WrongPassword!'
    });
    expect(badPass.status).toBe(401);
    expect(badPass.body.error.code).toBe('INVALID_CREDENTIALS');

    const ok = await request(app).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'BobPassword!123'
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.email).toBe('bob@example.com');
    expect(stores.sessions).toHaveLength(2);
  });

  it('rejects missing, expired, or invalid JWT access tokens on protected routes', async () => {
    const unauth = await request(app).get('/api/v1/auth/me');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHORIZED');

    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'carol@example.com',
      password: 'CarolPassword!123',
      fullName: 'Carol Danvers'
    });

    const expiredJwt = signAccessToken(
      {
        userId: reg.body.data.user.id,
        email: reg.body.data.user.email,
        sessionId: String(stores.sessions[0]._id)
      },
      '-5s'
    );

    const expiredRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('UNAUTHORIZED');

    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.data.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('carol@example.com');
  });

  it('rotates refresh tokens, rejects expired tokens, and revokes the session on token reuse', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'dave@example.com',
      password: 'DavePassword!123',
      fullName: 'Dave'
    });

    const token1 = reg.body.data.refreshToken;
    const access1 = reg.body.data.accessToken;

    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 });

    expect(rotated.status).toBe(200);
    const token2 = rotated.body.data.refreshToken;
    const access2 = rotated.body.data.accessToken;
    expect(token2).not.toBe(token1);
    expect(stores.refreshTokens[0].revokedAt).not.toBeNull();

    // Reusing old token1 triggers family AND session revocation
    const reuseAttempt = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 });
    expect(reuseAttempt.status).toBe(401);
    expect(reuseAttempt.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    expect(stores.sessions[0].revokedReason).toBe('token_reuse');

    // Newly issued token2 is also revoked
    const token2Attempt = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token2 });
    expect(token2Attempt.status).toBe(401);
    expect(token2Attempt.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Active access tokens tied to the revoked session are immediately rejected
    const accessAfterReuse = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${access2}`);
    expect(accessAfterReuse.status).toBe(401);
    expect(accessAfterReuse.body.error.code).toBe('SESSION_REVOKED');

    // Fresh login + expired refresh token check
    const login2 = await request(app).post('/api/v1/auth/login').send({
      email: 'dave@example.com',
      password: 'DavePassword!123'
    });
    const latestTokenRecord = stores.refreshTokens[stores.refreshTokens.length - 1];
    latestTokenRecord.expiresAt = new Date(Date.now() - 1000);

    const expiredRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login2.body.data.refreshToken });
    expect(expiredRefresh.status).toBe(401);
    expect(expiredRefresh.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');

    // Keep linter happy about access1
    expect(typeof access1).toBe('string');
  });

  it('supports logout, active session listing, single-session revocation, and logout-all', async () => {
    const dev1 = await request(app)
      .post('/api/v1/auth/register')
      .set('User-Agent', 'Desktop-Chrome')
      .send({
        email: 'eve@example.com',
        password: 'EvePassword!123',
        fullName: 'Eve'
      });

    const dev2 = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mobile-Safari')
      .send({
        email: 'eve@example.com',
        password: 'EvePassword!123'
      });

    const dev3 = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Tablet-Firefox')
      .send({
        email: 'eve@example.com',
        password: 'EvePassword!123'
      });

    // List sessions from dev2
    const sessionsRes = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${dev2.body.data.accessToken}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data).toHaveLength(3);
    expect(sessionsRes.body.data.filter((s: { isCurrent?: boolean }) => s.isCurrent)).toHaveLength(1);

    // Revoke dev1 specifically from dev2
    const dev1Session = sessionsRes.body.data.find(
      (s: { userAgent: string | null }) => s.userAgent === 'Desktop-Chrome'
    );
    const revokeRes = await request(app)
      .delete(`/api/v1/auth/sessions/${dev1Session.id}`)
      .set('Authorization', `Bearer ${dev2.body.data.accessToken}`);
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.revoked).toBe(true);

    const dev1MeAfterRevoke = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${dev1.body.data.accessToken}`);
    expect(dev1MeAfterRevoke.status).toBe(401);
    expect(dev1MeAfterRevoke.body.error.code).toBe('SESSION_REVOKED');

    // Another user cannot revoke Eve's sessions
    const otherUser = await request(app).post('/api/v1/auth/register').send({
      email: 'mallory@example.com',
      password: 'MalloryPassword!123',
      fullName: 'Mallory'
    });
    const dev2Session = sessionsRes.body.data.find(
      (s: { userAgent: string | null }) => s.userAgent === 'Mobile-Safari'
    );
    const crossUserRevoke = await request(app)
      .delete(`/api/v1/auth/sessions/${dev2Session.id}`)
      .set('Authorization', `Bearer ${otherUser.body.data.accessToken}`);
    expect(crossUserRevoke.status).toBe(404);

    // Logout dev2 via refresh token
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refreshToken: dev2.body.data.refreshToken });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);

    const dev2Refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: dev2.body.data.refreshToken });
    expect(dev2Refresh.status).toBe(401);

    // dev3 still works until logout-all
    const dev3MeBeforeAll = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(dev3MeBeforeAll.status).toBe(200);

    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(logoutAllRes.status).toBe(200);
    expect(logoutAllRes.body.data.loggedOut).toBe(true);
    expect(logoutAllRes.body.data.revokedSessions).toBe(1);

    const dev3MeAfterAll = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(dev3MeAfterAll.status).toBe(401);
    expect(dev3MeAfterAll.body.error.code).toBe('SESSION_REVOKED');
  });

  it('rejects expired refresh tokens without issuing or rotating tokens', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'expired@example.com',
      password: 'ExpiredPassword!123',
      fullName: 'Expired User'
    });
    expect(reg.status).toBe(201);

    const tokenBefore = stores.refreshTokens[0];
    tokenBefore.expiresAt = new Date(Date.now() - 60_000);
    const tokenCountBefore = stores.refreshTokens.length;

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: reg.body.data.refreshToken });

    expect(refreshRes.status).toBe(401);
    expect(refreshRes.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
    expect(stores.refreshTokens).toHaveLength(tokenCountBefore);
    expect(tokenBefore.revokedAt).toBeNull();
  });

  it('rejects a valid JWT when the underlying user no longer exists', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'deleted-user@example.com',
      password: 'DeletedPassword!123',
      fullName: 'Deleted User'
    });
    expect(reg.status).toBe(201);

    // Delete the user record while keeping the signed JWT intact.
    stores.users.length = 0;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.data.accessToken}`);

    expect(meRes.status).toBe(401);
    expect(meRes.body.error.code).toBe('UNAUTHORIZED');
    expect(meRes.body.error.message).toContain('no longer exists');
  });

  it('enforces separate strict rate limits on /login and /register and general limits on /logout and /refresh returning 429 RATE_LIMIT_EXCEEDED', async () => {
    const express = (await import('express')).default;
    const { errorHandler } = await import('../../middleware/errorHandler.js');
    const { createAuthRouter } = await import('./auth.router.js');

    const limitedApp = express();
    limitedApp.use(express.json());
    limitedApp.use(
      '/api/v1/auth',
      createAuthRouter({ strictMax: 2, generalMax: 3 })
    );
    limitedApp.use(errorHandler);

    // /login strict bucket allows 2, rejects 3rd with 429 RATE_LIMIT_EXCEEDED
    for (let i = 0; i < 2; i += 1) {
      const res = await request(limitedApp).post('/api/v1/auth/login').send({
        email: 'nobody@example.com',
        password: 'WrongPassword!'
      });
      expect(res.status).toBe(401);
    }

    const loginLimited = await request(limitedApp).post('/api/v1/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword!'
    });
    expect(loginLimited.status).toBe(429);
    expect(loginLimited.body.success).toBe(false);
    expect(loginLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // /register has an independent strict bucket (still allows 2 before 429)
    for (let i = 0; i < 2; i += 1) {
      const res = await request(limitedApp).post('/api/v1/auth/register').send({
        email: 'bad-email',
        password: 'short',
        fullName: ''
      });
      expect(res.status).toBe(400);
    }

    const registerLimited = await request(limitedApp).post('/api/v1/auth/register').send({
      email: 'bad-email',
      password: 'short',
      fullName: ''
    });
    expect(registerLimited.status).toBe(429);
    expect(registerLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    // /logout and /refresh share the general limiter (allows 3 total, rejects 4th with 429)
    for (let i = 0; i < 2; i += 1) {
      const res = await request(limitedApp).post('/api/v1/auth/logout').send({});
      expect(res.status).toBe(200);
    }
    const refreshOk = await request(limitedApp).post('/api/v1/auth/refresh').send({});
    expect(refreshOk.status).toBe(401);

    const logoutLimited = await request(limitedApp).post('/api/v1/auth/logout').send({});
    expect(logoutLimited.status).toBe(429);
    expect(logoutLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    const refreshLimited = await request(limitedApp).post('/api/v1/auth/refresh').send({});
    expect(refreshLimited.status).toBe(429);
    expect(refreshLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
