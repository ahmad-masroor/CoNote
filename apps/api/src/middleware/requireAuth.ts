import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { verifyAccessTokenWithExpiry } from '../lib/crypto.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { UserModel, type UserLean } from '../modules/users/users.model.js';
import type { AuthenticatedUser } from '../types/express.js';
import { AppError } from './errorHandler.js';

export async function authenticateAccessToken(token: string): Promise<{
  user: AuthenticatedUser;
  expiresAtMs: number | null;
}> {
  const { claims, expiresAtMs } = verifyAccessTokenWithExpiry(token);
  if (!mongoose.Types.ObjectId.isValid(claims.userId)) {
    throw new AppError('Invalid access token', 401, 'UNAUTHORIZED');
  }

  const user = await UserModel.findById(claims.userId).lean<UserLean>().exec();
  if (!user) {
    throw new AppError('Authenticated user no longer exists', 401, 'UNAUTHORIZED');
  }

  if (claims.sessionId !== undefined) {
    if (!mongoose.Types.ObjectId.isValid(claims.sessionId)) {
      throw new AppError('Invalid session claim', 401, 'UNAUTHORIZED');
    }

    const activeSession = await SessionModel.findOne({
      _id: claims.sessionId,
      userId: claims.userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    })
      .lean()
      .exec();

    if (!activeSession) {
      throw new AppError('Session has expired or been revoked', 401, 'SESSION_REVOKED');
    }
  }

  return {
    user: {
      id: String(user._id),
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl ?? null,
      color: user.color,
      ...(claims.sessionId ? { sessionId: claims.sessionId } : {})
    },
    expiresAtMs
  };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const { user } = await authenticateAccessToken(token);
    req.user = user;

    next();
  } catch (error) {
    next(error);
  }
}
