import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { verifyAccessToken } from '../lib/crypto.js';
import { SessionModel } from '../modules/auth/session.model.js';
import { UserModel, type UserLean } from '../modules/users/users.model.js';
import { AppError } from './errorHandler.js';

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

    const claims = verifyAccessToken(token);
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

    req.user = {
      id: String(user._id),
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl ?? null,
      color: user.color,
      ...(claims.sessionId ? { sessionId: claims.sessionId } : {})
    };

    next();
  } catch (error) {
    next(error);
  }
}
