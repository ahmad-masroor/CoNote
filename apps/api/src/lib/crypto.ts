import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { config } from '../config/index.js';
import { AppError } from '../middleware/errorHandler.js';

const PRESENCE_PALETTE = [
  '#2563EB',
  '#7C3AED',
  '#DB2777',
  '#DC2626',
  '#D97706',
  '#059669',
  '#0891B2',
  '#4F46E5'
] as const;

export interface AccessTokenClaims {
  userId: string;
  email: string;
  sessionId?: string;
}

interface RawAccessTokenPayload extends jwt.JwtPayload {
  email?: unknown;
  tokenType?: unknown;
  sid?: unknown;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1
  });
}

export async function verifyPassword(plainPassword: string, passwordHash: string): Promise<boolean> {
  if (!passwordHash) {
    return false;
  }

  try {
    if (passwordHash.startsWith('$argon2')) {
      return await argon2.verify(passwordHash, plainPassword);
    }
    // Preserve verification for existing bcrypt hashes while all new hashes use Argon2id.
    if (passwordHash.startsWith('$2')) {
      return await bcrypt.compare(plainPassword, passwordHash);
    }
    return false;
  } catch {
    return false;
  }
}

export function generateOpaqueToken(byteLength = 48): string {
  return randomBytes(byteLength).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function hashRefreshToken(token: string): string {
  return createHmac('sha256', config.REFRESH_TOKEN_SECRET).update(token).digest('hex');
}

export function signAccessToken(
  claims: AccessTokenClaims,
  expiresIn: string = config.JWT_EXPIRES_IN
): string {
  const payload: Record<string, string> = {
    email: claims.email,
    tokenType: 'access'
  };
  if (claims.sessionId) {
    payload.sid = claims.sessionId;
  }

  return jwt.sign(payload, config.JWT_SECRET, {
    subject: claims.userId,
    jwtid: randomUUID(),
    expiresIn: expiresIn as SignOptions['expiresIn'],
    algorithm: 'HS256'
  });
}

function verifyRawAccessToken(token: string): {
  claims: AccessTokenClaims;
  expiresAtMs: number | null;
} {
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256']
    }) as RawAccessTokenPayload;

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.tokenType !== 'access' ||
      typeof decoded.sub !== 'string' ||
      decoded.sub.length === 0 ||
      typeof decoded.email !== 'string' ||
      decoded.email.length === 0 ||
      (decoded.sid !== undefined && (typeof decoded.sid !== 'string' || decoded.sid.length === 0))
    ) {
      throw new AppError('Invalid access token', 401, 'UNAUTHORIZED');
    }

    return {
      claims: {
        userId: decoded.sub,
        email: decoded.email,
        ...(typeof decoded.sid === 'string' ? { sessionId: decoded.sid } : {})
      },
      expiresAtMs: typeof decoded.exp === 'number' ? decoded.exp * 1000 : null
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('Invalid or expired access token', 401, 'UNAUTHORIZED');
  }
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  return verifyRawAccessToken(token).claims;
}

export function verifyAccessTokenWithExpiry(token: string): {
  claims: AccessTokenClaims;
  expiresAtMs: number | null;
} {
  return verifyRawAccessToken(token);
}

export function parseDurationToMs(duration: string): number {
  const trimmed = duration.trim().toLowerCase();
  const match = /^(\d+)(ms|s|m|h|d)?$/.exec(trimmed);

  if (!match) {
    throw new Error(`Unsupported duration format: ${duration}`);
  }

  const value = Number(match[1]);
  const unit = match[2] ?? 's';

  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };

  return value * multipliers[unit];
}

export function pickPresenceColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PRESENCE_PALETTE[hash % PRESENCE_PALETTE.length];
}
