import type { Application } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config/index.js';
import { EmailCodeModel } from '../modules/auth/emailCode.model.js';
import { UserModel } from '../modules/users/users.model.js';
import { clearTestDatabase, connectTestDatabase, disconnectTestDatabase } from './testDb.js';

const PASSWORD = 'IntegrationPass!123';
const NEW_PASSWORD = 'DifferentPass!456';
const CLIENT = 'http://localhost:3000';
const original = { ...config };

interface SentEmail { to: string; from: string; subject: string; text: string }

describe('Email codes and Google sign-in', () => {
  let app: Application;
  let emails: SentEmail[];
  let emailStatus: number;
  let claims: Record<string, unknown>;
  let tokenRequest: URLSearchParams | null;

  beforeAll(async () => {
    await connectTestDatabase();
    app = (await import('../app.js')).createApp();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    emails = [];
    emailStatus = 200;
    claims = {};
    tokenRequest = null;
    Object.assign(config, {
      RESEND_API_KEY: 'test-key',
      EMAIL_FROM: 'CoNote <login@example.com>',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      API_PUBLIC_URL: 'https://api.example.com'
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url === 'https://api.resend.com/emails') {
        if (emailStatus === 200) emails.push(JSON.parse(String(init.body)));
        return Response.json({ id: 'x' }, { status: emailStatus });
      }
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenRequest = init.body as URLSearchParams;
        return Response.json({ id_token: jwt.sign(claims, 'google-key') });
      }
      throw new Error(`Unexpected request to ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.assign(config, original);
  });

  afterAll(async () => {
    await clearTestDatabase();
    await disconnectTestDatabase();
  });

  const post = (path: string, body: object) => request(app).post(`/api/v1/auth${path}`).send(body);
  const lastCode = () => /^\d{6}/.exec(emails.at(-1)!.text)![0];
  const wrongCode = () => (lastCode() === '000000' ? '111111' : '000000');
  const skipWait = () => EmailCodeModel.updateMany({}, { $set: { lastSentAt: new Date(Date.now() - 61_000) } });

  async function register(email: string, fullName = 'Test Person') {
    await post('/register/code', { email }).expect(202);
    return post('/register', { email, password: PASSWORD, fullName, code: lastCode() });
  }

  /** An account from before email verification was turned on. */
  async function registerUnverified(email: string) {
    const key = config.RESEND_API_KEY;
    config.RESEND_API_KEY = undefined;
    const res = await post('/register', { email, password: PASSWORD, fullName: 'Old Account' }).expect(201);
    config.RESEND_API_KEY = key;
    return res;
  }

  async function startGoogle(returnTo = '/') {
    const res = await request(app).get('/api/v1/auth/google').query({ returnTo }).expect(302);
    const url = new URL(res.headers.location);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
    return { url, cookie, state: url.searchParams.get('state')!, nonce: url.searchParams.get('nonce')! };
  }

  function finishGoogle(cookie: string, query: Record<string, string>) {
    return request(app).get('/api/v1/auth/google/callback').set('Cookie', cookie.split(';')[0]).query(query);
  }

  async function google(overrides: Record<string, unknown> = {}, returnTo = '/') {
    const flow = await startGoogle(returnTo);
    claims = {
      iss: 'https://accounts.google.com', aud: 'client-id', sub: 'google-1', nonce: flow.nonce,
      exp: Math.floor(Date.now() / 1000) + 300, email: 'Person@Gmail.com', email_verified: true,
      name: 'Google Person', ...overrides
    };
    return finishGoogle(flow.cookie, { state: flow.state, code: 'auth-code' });
  }

  const refreshCookie = (res: request.Response) =>
    ((res.headers['set-cookie'] as unknown as string[]) ?? []).find((c) => c.startsWith('conote_refresh_token=') && !c.includes('=;'));

  it('reports what is configured and keeps the old sign-up when nothing is', async () => {
    expect((await request(app).get('/api/v1/auth/options')).body.data).toEqual({ google: true, emailCodes: true });
    Object.assign(config, { RESEND_API_KEY: undefined, GOOGLE_CLIENT_SECRET: undefined });
    expect((await request(app).get('/api/v1/auth/options')).body.data).toEqual({ google: false, emailCodes: false });

    await post('/register', { email: 'plain@example.com', password: PASSWORD, fullName: 'Plain' }).expect(201);
    expect((await UserModel.findOne({ email: 'plain@example.com' }))!.emailVerifiedAt).toBeNull();
    expect((await post('/register/code', { email: 'a@example.com' })).body.error.code).toBe('EMAIL_NOT_CONFIGURED');
    expect((await request(app).get('/api/v1/auth/google')).status).toBe(503);
  });

  it('creates an account only once the emailed code is entered', async () => {
    const details = { email: 'new@example.com', password: PASSWORD, fullName: 'New Person' };
    expect((await post('/register', details)).body.error.code).toBe('CODE_REQUIRED');
    await post('/register/code', { email: 'New@Example.com' }).expect(202);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: 'new@example.com', from: 'CoNote <login@example.com>' });
    expect((await EmailCodeModel.findOne())!.codeHash).not.toContain(lastCode());

    expect((await post('/register', { ...details, code: wrongCode() })).body.error.code).toBe('INVALID_CODE');
    expect(await UserModel.countDocuments()).toBe(0);

    const created = await post('/register', { ...details, code: lastCode() }).expect(201);
    expect(refreshCookie(created)).toBeDefined();
    expect((await UserModel.findOne({ email: details.email }))!.emailVerifiedAt).toBeInstanceOf(Date);
    await post('/login', { email: details.email, password: PASSWORD }).expect(200);
    expect((await post('/register/code', { email: details.email })).body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rejects a code for another address, purpose, or after it expires', async () => {
    await register('member@example.com');
    await post('/register/code', { email: 'one@example.com' }).expect(202);
    const code = lastCode();
    const attempt = (email: string) => post('/register', { email, password: PASSWORD, fullName: 'X', code });
    expect((await attempt('two@example.com')).body.error.code).toBe('INVALID_CODE');
    expect((await post('/password/reset', { email: 'one@example.com', password: PASSWORD, code })).status).toBe(400);
    await EmailCodeModel.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect((await attempt('one@example.com')).body.error.code).toBe('INVALID_CODE');
  });

  it('stops accepting even the right code after five wrong guesses, including parallel ones', async () => {
    await post('/register/code', { email: 'guess@example.com' }).expect(202);
    const details = { email: 'guess@example.com', password: PASSWORD, fullName: 'X' };
    await Promise.all(Array.from({ length: 5 }, () => post('/register', { ...details, code: wrongCode() }).expect(400)));
    await post('/register', { ...details, code: lastCode() }).expect(400);
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('limits how often codes are sent and replaces the old code', async () => {
    const body = { email: 'busy@example.com' };
    const parallel = await Promise.all([1, 2, 3].map(() => post('/register/code', body)));
    expect(parallel.map((r) => r.status).sort()).toEqual([202, 429, 429]);
    expect(emails).toHaveLength(1);
    const first = lastCode();
    await skipWait();
    await post('/register/code', body).expect(202);
    if (first !== lastCode()) {
      await post('/register', { ...body, password: PASSWORD, fullName: 'X', code: first }).expect(400);
    }
    for (let i = 0; i < 3; i += 1) { await skipWait(); await post('/register/code', body).expect(202); }
    await skipWait();
    expect((await post('/register/code', body)).body.error.code).toBe('CODE_LIMIT_REACHED');
    expect(emails).toHaveLength(5);
  });

  it('reports a delivery failure and allows an immediate retry', async () => {
    emailStatus = 403;
    expect((await post('/register/code', { email: 'down@example.com' })).body.error.code).toBe('EMAIL_SEND_FAILED');
    emailStatus = 200;
    await post('/register/code', { email: 'down@example.com' }).expect(202);
  });

  it('resets a password, signs out other devices, and hides whether an account exists', async () => {
    const created = await register('reset@example.com');
    const oldAccess = created.body.data.accessToken as string;
    emails = [];

    const missing = await post('/password/code', { email: 'nobody@example.com' }).expect(202);
    expect(emails).toHaveLength(0);
    const known = await post('/password/code', { email: 'reset@example.com' }).expect(202);
    expect(known.body).toEqual(missing.body);
    await post('/password/code', { email: 'nobody@example.com' }).expect(429);
    await post('/password/code', { email: 'reset@example.com' }).expect(429);

    const reset = { email: 'reset@example.com', password: NEW_PASSWORD };
    await post('/password/reset', { ...reset, code: wrongCode() }).expect(400);
    const done = await post('/password/reset', { ...reset, code: lastCode() }).expect(200);
    expect(done.body.data.passwordHash).toBeUndefined();
    await post('/password/reset', { ...reset, code: lastCode() }).expect(400);

    const me = (token: string) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    await me(oldAccess).expect(401);
    await me(done.body.data.accessToken).expect(200);
    await post('/login', { email: reset.email, password: PASSWORD }).expect(401);
    await post('/login', { email: reset.email, password: NEW_PASSWORD }).expect(200);
  });

  it('signs a new Google user in and returns them to where they started', async () => {
    const res = await google({}, '/invite/abc_-123');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${CLIENT}/#/invite/abc_-123`);
    expect(tokenRequest!.get('redirect_uri')).toBe('https://api.example.com/api/v1/auth/google/callback');
    expect(tokenRequest!.get('code_verifier')!.length).toBeGreaterThanOrEqual(43);

    const session = await request(app).post('/api/v1/auth/refresh').set('Origin', CLIENT)
      .set('Cookie', refreshCookie(res)!.split(';')[0]).expect(200);
    expect(session.body.data.user).toMatchObject({ email: 'person@gmail.com', fullName: 'Google Person' });

    await google({ email: 'renamed@gmail.com' });
    expect(await UserModel.countDocuments()).toBe(1);
    // An account without a password must not accept any password.
    await post('/login', { email: 'person@gmail.com', password: PASSWORD }).expect(401);
  });

  it('keeps the password of a verified account when linking Google', async () => {
    await register('person@gmail.com');
    await google();
    expect(await UserModel.countDocuments()).toBe(1);
    await post('/login', { email: 'person@gmail.com', password: PASSWORD }).expect(200);
    expect((await google({ sub: 'google-2' })).headers.location).toBe(`${CLIENT}/?authError=GOOGLE_ACCOUNT_MISMATCH#/`);
  });

  it('removes access from whoever registered an address they never verified', async () => {
    const squatter = await registerUnverified('person@gmail.com');
    await post('/login', { email: 'person@gmail.com', password: PASSWORD }).expect(200);
    expect(refreshCookie(await google())).toBeDefined();
    await post('/login', { email: 'person@gmail.com', password: PASSWORD }).expect(401);
    await request(app).get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${squatter.body.data.accessToken}`).expect(401);
  });

  it('refuses forged, mismatched, or unverified Google replies', async () => {
    const failure = `${CLIENT}/?authError=GOOGLE_SIGN_IN_FAILED#/`;
    for (const bad of [
      { aud: 'other-app' }, { nonce: 'other' }, { iss: 'https://evil.example' }, { exp: 1 }, { email: undefined }
    ]) {
      expect((await google(bad)).headers.location).toBe(failure);
    }
    expect((await google({ email_verified: false })).headers.location).toContain('GOOGLE_EMAIL_UNVERIFIED');

    const flow = await startGoogle();
    expect((await finishGoogle(flow.cookie, { state: 'wrong', code: 'c' })).headers.location).toBe(failure);
    expect((await finishGoogle('x=1', { state: flow.state, code: 'c' })).headers.location).toBe(failure);
    const cancelled = await finishGoogle(flow.cookie, { state: flow.state, error: 'access_denied' });
    expect(cancelled.headers.location).toContain('GOOGLE_CANCELLED');
    expect(refreshCookie(cancelled)).toBeUndefined();
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('never returns to another site', async () => {
    for (const target of ['https://evil.example', '//evil.example/@x', '/a?b=c']) {
      const res = await google({}, target);
      expect(new URL(res.headers.location).origin).toBe(CLIENT);
      expect(new URL(res.headers.location).hash).toBe('#/');
    }
  });
});
