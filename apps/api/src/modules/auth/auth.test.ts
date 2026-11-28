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

import express from 'express';
import cookieParser from 'cookie-parser';
import { createApp } from '../../app.js';
import { errorHandler } from '../../middleware/errorHandler.js';
import { createAuthRouter } from './auth.router.js';

const TRUSTED_ORIGIN = 'http://localhost:3000';

function createIsolatedAuthApp(options?: { strictMax?: number; generalMax?: number }) {
  const isolated = express();
  isolated.use(express.json());
  isolated.use(cookieParser());
  isolated.use(
    '/api/v1/auth',
    createAuthRouter({
      strictMax: options?.strictMax ?? 50,
      generalMax: options?.generalMax ?? 100
    })
  );
  isolated.use(errorHandler);
  return isolated;
}

function extractCookiePair(res: request.Response, cookieName = 'conote_refresh_token'): string {
  const setCookies = res.headers['set-cookie'];
  const headerList = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  const match = headerList.find((c) => c.startsWith(`${cookieName}=`));
  if (!match) {
    throw new Error(`Expected Set-Cookie header for ${cookieName}`);
  }
  return match.split(';')[0];
}

function extractCookieRawValue(res: request.Response, cookieName = 'conote_refresh_token'): string {
  const pair = extractCookiePair(res, cookieName);
  return decodeURIComponent(pair.slice(`${cookieName}=`.length));
}

describe('Auth & Session Security endpoints', () => {
  const app = createApp();

  beforeEach(() => {
    stores.users.length = 0;
    stores.sessions.length = 0;
    stores.refreshTokens.length = 0;
  });

  it('registers with Argon2id hash, creates persistent session + hashed refresh token, sets HttpOnly cookie, and omits refreshToken from JSON body', async () => {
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
    expect(res.body.data.refreshToken).toBeUndefined();

    const setCookieHeader = res.headers['set-cookie']?.[0] ?? '';
    expect(setCookieHeader).toContain('conote_refresh_token=');
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('Path=/api/v1/auth');
    expect(setCookieHeader).toContain('SameSite=Lax');
    expect(setCookieHeader).not.toContain('Secure');

    const rawRefresh = extractCookieRawValue(res);
    expect(rawRefresh.length).toBeGreaterThan(20);

    // Stored user password uses Argon2id and never plaintext
    expect(stores.users).toHaveLength(1);
    expect(stores.users[0].passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(stores.users[0].passwordHash).not.toContain('SecurePassword!123');

    // Persistent session created and refresh token stored hashed only
    expect(stores.sessions).toHaveLength(1);
    expect(stores.sessions[0].userAgent).toBe('CoNote-Vitest/1.0');
    expect(stores.refreshTokens).toHaveLength(1);
    expect(stores.refreshTokens[0].tokenHash).not.toBe(rawRefresh);
    expect(stores.refreshTokens[0].tokenHash).toHaveLength(64);
  });

  it('rejects duplicate email registration with 409', async () => {
    const isolatedApp = createIsolatedAuthApp();
    await request(isolatedApp).post('/api/v1/auth/register').send({
      email: 'alice@example.com',
      password: 'SecurePassword!123',
      fullName: 'Alice'
    });

    const dup = await request(isolatedApp).post('/api/v1/auth/register').send({
      email: 'ALICE@example.com',
      password: 'SecurePassword!123',
      fullName: 'Alice Clone'
    });

    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('logs in with valid credentials and rejects invalid credentials generically', async () => {
    const isolatedApp = createIsolatedAuthApp();
    await request(isolatedApp).post('/api/v1/auth/register').send({
      email: 'bob@example.com',
      password: 'BobPassword!123',
      fullName: 'Bob Builder'
    });

    const badPass = await request(isolatedApp).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'WrongPassword!'
    });
    expect(badPass.status).toBe(401);
    expect(badPass.body.error.code).toBe('INVALID_CREDENTIALS');

    const ok = await request(isolatedApp).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'BobPassword!123'
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.email).toBe('bob@example.com');
    expect(ok.body.data.refreshToken).toBeUndefined();
    expect(ok.headers['set-cookie']?.[0]).toContain('conote_refresh_token=');
    expect(stores.sessions).toHaveLength(2);
  });

  it('rejects missing, expired, or invalid JWT access tokens on protected routes', async () => {
    const isolatedApp = createIsolatedAuthApp();
    const unauth = await request(isolatedApp).get('/api/v1/auth/me');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHORIZED');

    const reg = await request(isolatedApp).post('/api/v1/auth/register').send({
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

    const expiredRes = await request(isolatedApp)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('UNAUTHORIZED');

    const me = await request(isolatedApp)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.data.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('carol@example.com');
  });

  it('rotates refresh tokens via cookie, rejects expired tokens, and revokes the session on token reuse', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'dave@example.com',
      password: 'DavePassword!123',
      fullName: 'Dave'
    });

    const cookie1 = extractCookiePair(reg);
    const access1 = reg.body.data.accessToken;

    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie1);

    expect(rotated.status).toBe(200);
    expect(rotated.body.data.refreshToken).toBeUndefined();
    const cookie2 = extractCookiePair(rotated);
    const access2 = rotated.body.data.accessToken;
    expect(cookie2).not.toBe(cookie1);
    expect(stores.refreshTokens[0].revokedAt).not.toBeNull();

    // Reusing old cookie1 triggers family AND session revocation
    const reuseAttempt = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie1);
    expect(reuseAttempt.status).toBe(401);
    expect(reuseAttempt.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    expect(stores.sessions[0].revokedReason).toBe('token_reuse');

    // Newly issued cookie2 is also revoked
    const token2Attempt = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', cookie2);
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
    const login2Cookie = extractCookiePair(login2);
    const latestTokenRecord = stores.refreshTokens[stores.refreshTokens.length - 1];
    latestTokenRecord.expiresAt = new Date(Date.now() - 1000);

    const expiredRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', login2Cookie);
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

    // Logout dev2 via refresh cookie (clears cookie with matching attributes)
    const dev2Cookie = extractCookiePair(dev2);
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', dev2Cookie);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);
    const clearedCookie = logoutRes.headers['set-cookie']?.[0] ?? '';
    expect(clearedCookie).toContain('conote_refresh_token=;');
    expect(clearedCookie).toContain('Path=/api/v1/auth');
    expect(clearedCookie).toContain('HttpOnly');
    expect(clearedCookie).toContain('SameSite=Lax');

    const dev2Refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', dev2Cookie);
    expect(dev2Refresh.status).toBe(401);

    // dev3 still works until logout-all
    const dev3MeBeforeAll = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(dev3MeBeforeAll.status).toBe(200);

    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(logoutAllRes.status).toBe(200);
    expect(logoutAllRes.body.data.loggedOut).toBe(true);
    expect(logoutAllRes.body.data.revokedSessions).toBe(1);
    expect(logoutAllRes.headers['set-cookie']?.[0]).toContain('conote_refresh_token=;');

    const dev3MeAfterAll = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${dev3.body.data.accessToken}`);
    expect(dev3MeAfterAll.status).toBe(401);
    expect(dev3MeAfterAll.body.error.code).toBe('SESSION_REVOKED');
  });

  it('rejects expired refresh tokens without issuing or rotating tokens', async () => {
    const isolatedApp = createIsolatedAuthApp();
    const reg = await request(isolatedApp).post('/api/v1/auth/register').send({
      email: 'expired@example.com',
      password: 'ExpiredPassword!123',
      fullName: 'Expired User'
    });
    expect(reg.status).toBe(201);

    const regCookie = extractCookiePair(reg);
    const tokenBefore = stores.refreshTokens[0];
    tokenBefore.expiresAt = new Date(Date.now() - 60_000);
    const tokenCountBefore = stores.refreshTokens.length;

    const refreshRes = await request(isolatedApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', regCookie);

    expect(refreshRes.status).toBe(401);
    expect(refreshRes.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
    expect(stores.refreshTokens).toHaveLength(tokenCountBefore);
    expect(tokenBefore.revokedAt).toBeNull();
  });

  it('rejects refresh and logout with 401 when only a body refreshToken is sent without cookie', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'cookieonly@example.com',
      password: 'CookieOnlyPassword!123',
      fullName: 'Cookie Only'
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.refreshToken).toBeUndefined();

    const rawRefreshToken = extractCookieRawValue(reg);

    const bodyOnlyRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .send({ refreshToken: rawRefreshToken });
    expect(bodyOnlyRefresh.status).toBe(401);
    expect(bodyOnlyRefresh.body.error.code).toBe('REFRESH_TOKEN_REQUIRED');

    const bodyOnlyLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TRUSTED_ORIGIN)
      .send({ refreshToken: rawRefreshToken });
    expect(bodyOnlyLogout.status).toBe(401);
    expect(bodyOnlyLogout.body.error.code).toBe('REFRESH_TOKEN_REQUIRED');
  });

  it('enforces Origin/Referer CSRF protection on /refresh, /logout, and /logout-all', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'csrf@example.com',
      password: 'CsrfPassword!123',
      fullName: 'CSRF Guard'
    });
    const cookie = extractCookiePair(reg);
    const accessToken = reg.body.data.accessToken as string;

    // Missing Origin and Referer -> 403
    const missingRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie);
    expect(missingRefresh.status).toBe(403);
    expect(missingRefresh.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

    const missingLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie);
    expect(missingLogout.status).toBe(403);
    expect(missingLogout.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

    const missingLogoutAll = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(missingLogoutAll.status).toBe(403);
    expect(missingLogoutAll.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

    // Disallowed Origin -> 403 (even if Referer looks valid)
    const badOriginRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Referer', `${TRUSTED_ORIGIN}/app`)
      .set('Cookie', cookie);
    expect(badOriginRefresh.status).toBe(403);
    expect(badOriginRefresh.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

    // Disallowed Referer when Origin absent -> 403
    const badRefererLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Referer', 'https://evil.example/attack.html')
      .set('Cookie', cookie);
    expect(badRefererLogout.status).toBe(403);
    expect(badRefererLogout.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

    // Allowed Referer fallback when Origin absent -> 200
    const refererRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Referer', `${TRUSTED_ORIGIN}/workspace`)
      .set('Cookie', cookie);
    expect(refererRefresh.status).toBe(200);
    expect(refererRefresh.body.data.refreshToken).toBeUndefined();
    const rotatedCookie = extractCookiePair(refererRefresh);

    // Allowed Origin -> 200
    const okLogout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', rotatedCookie);
    expect(okLogout.status).toBe(200);
    expect(okLogout.body.data.loggedOut).toBe(true);
  });

  it('sets Secure cookie attribute when production/COOKIE_SECURE is enabled', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'prod_jwt_secret_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d');
    vi.stubEnv('REFRESH_TOKEN_SECRET', 'prod_refresh_secret_1f2e3d4c5b6a79887766554433221100');
    vi.stubEnv('BCRYPT_ROUNDS', '12');
    vi.resetModules();

    const { createApp: createProdApp } = await import('../../app.js');
    const prodApp = createProdApp();

    try {
      const reg = await request(prodApp).post('/api/v1/auth/register').send({
        email: 'prod-cookie@example.com',
        password: 'ProdPassword!123',
        fullName: 'Prod Cookie'
      });

      expect(reg.status).toBe(201);
      const setCookie = reg.headers['set-cookie']?.[0] ?? '';
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Path=/api/v1/auth');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('rejects a valid JWT when the underlying user no longer exists', async () => {
    const isolatedApp = createIsolatedAuthApp();
    const reg = await request(isolatedApp).post('/api/v1/auth/register').send({
      email: 'deleted-user@example.com',
      password: 'DeletedPassword!123',
      fullName: 'Deleted User'
    });
    expect(reg.status).toBe(201);

    // Delete the user record while keeping the signed JWT intact.
    stores.users.length = 0;

    const meRes = await request(isolatedApp)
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
      const res = await request(limitedApp)
        .post('/api/v1/auth/logout')
        .set('Origin', TRUSTED_ORIGIN);
      expect(res.status).toBe(401);
    }
    const refreshOk = await request(limitedApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN);
    expect(refreshOk.status).toBe(401);

    const logoutLimited = await request(limitedApp)
      .post('/api/v1/auth/logout')
      .set('Origin', TRUSTED_ORIGIN);
    expect(logoutLimited.status).toBe(429);
    expect(logoutLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    const refreshLimited = await request(limitedApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN);
    expect(refreshLimited.status).toBe(429);
    expect(refreshLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
