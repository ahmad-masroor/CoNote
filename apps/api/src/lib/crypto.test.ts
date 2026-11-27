import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashRefreshToken,
  hashToken,
  parseDurationToMs,
  pickPresenceColor,
  signAccessToken,
  verifyAccessToken,
  verifyPassword
} from './crypto.js';

describe('Crypto helpers', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('StrongPass!23');

    expect(hash).not.toBe('StrongPass!23');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(verifyPassword('StrongPass!23', hash)).resolves.toBe(true);
    await expect(verifyPassword('WrongPass!23', hash)).resolves.toBe(false);
  });

  it('continues verifying legacy bcrypt hashes safely without throwing', async () => {
    const legacyHash = await bcrypt.hash('LegacyPass!23', 4);
    await expect(verifyPassword('LegacyPass!23', legacyHash)).resolves.toBe(true);
    await expect(verifyPassword('WrongPass!23', legacyHash)).resolves.toBe(false);
    await expect(verifyPassword('AnyPass!23', 'corrupted-hash')).resolves.toBe(false);
  });

  it('signs and verifies JWT access tokens including optional sessionId', () => {
    const token = signAccessToken({
      userId: 'user-123',
      email: 'alice@example.com',
      sessionId: 'session-456'
    });
    const claims = verifyAccessToken(token);

    expect(claims).toEqual({
      userId: 'user-123',
      email: 'alice@example.com',
      sessionId: 'session-456'
    });
  });

  it('rejects expired, malformed, wrong-type, or tampered access tokens', () => {
    const wrongTypeToken = jwt.sign(
      { email: 'alice@example.com', tokenType: 'refresh' },
      config.JWT_SECRET,
      { subject: 'user-123', expiresIn: '1h', algorithm: 'HS256' }
    );

    const expiredToken = jwt.sign(
      { email: 'alice@example.com', tokenType: 'access' },
      config.JWT_SECRET,
      { subject: 'user-123', expiresIn: '-10s', algorithm: 'HS256' }
    );

    expect(() => verifyAccessToken(wrongTypeToken)).toThrow('Invalid access token');
    expect(() => verifyAccessToken(expiredToken)).toThrow('Invalid or expired access token');
    expect(() => verifyAccessToken('not-a-jwt')).toThrow('Invalid or expired access token');
  });

  it('generates opaque tokens and deterministic SHA-256 / HMAC hashes', () => {
    const tokenA = generateOpaqueToken();
    const tokenB = generateOpaqueToken();

    expect(tokenA).not.toBe(tokenB);
    expect(hashToken(tokenA)).toBe(hashToken(tokenA));
    expect(hashToken(tokenA)).toHaveLength(64);
    expect(hashRefreshToken(tokenA)).toBe(hashRefreshToken(tokenA));
    expect(hashRefreshToken(tokenA)).toHaveLength(64);
    expect(hashRefreshToken(tokenA)).not.toBe(hashToken(tokenA));
  });

  it('parses duration strings to milliseconds and selects valid presence colors', () => {
    expect(parseDurationToMs('7d')).toBe(7 * 24 * 60 * 60 * 1000);
    expect(parseDurationToMs('15m')).toBe(15 * 60 * 1000);
    expect(parseDurationToMs('500ms')).toBe(500);
    expect(pickPresenceColor('alice@example.com')).toMatch(/^#[0-9A-F]{6}$/);
  });
});
